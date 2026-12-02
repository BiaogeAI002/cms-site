#!/usr/bin/env python3
"""契约覆盖检查（M0）。

检查项：
1. `contracts/openapi.yaml` 通过 OpenAPI 规范校验；
2. 源契约与 `contracts/openapi.lock.json` 一致（锁文件无未同步修改）；
3. 每个操作具备唯一 operationId、唯一 `x-trace-id`、已声明的权限与标签；
4. 管理端写操作声明 CSRF 头，管理端操作声明会话认证，公开操作不要求认证；
5. 成功响应有 schema，错误统一返回 `components/responses/Error`；
6. 静态 schema 约束：资源/更新请求 revision、逐端点业务错误码、URL 协议白名单、
   发布与回滚幂等键；
7. FastAPI 运行时暴露的 path/method 必须已被契约覆盖（防止实现脱离契约）。

这不是零漂移检查：M0 不比较字段级 schema、状态码或前端生成类型。前端出现后（M2）
再增加由锁文件生成 TypeScript 类型并 `git diff --exit-code` 的零漂移门禁。
"""

from __future__ import annotations

import os
import re
import sys
from typing import Any

from contract_lib import (
    HTTP_METHODS,
    LOCK_PATH,
    PERMISSIONS,
    ROOT,
    Operation,
    canonical_lock,
    iter_operations,
    load_contract,
    render_lock,
)

CSRF_REF = "#/components/parameters/CsrfToken"
ERROR_REF = "#/components/responses/Error"
TRACE_ID_PATTERN = re.compile(r"^API-\d{3,}$")
REVISION_RESOURCES = frozenset(
    {"Site", "Navigation", "Channel", "Tag", "Media", "PageSummary", "ArticleSummary"}
)
REVISION_UPDATE_REQUESTS = frozenset(
    {
        "SiteUpdateRequest",
        "ChannelUpdateRequest",
        "ChannelMoveRequest",
        "TagUpdateRequest",
        "MediaUpdateRequest",
        "PageUpdateRequest",
        "ArticleUpdateRequest",
        "PageBlocksUpdateRequest",
    }
)
ERROR_RESPONSE_NAMES = {
    "401": "Unauthorized",
    "403": "Forbidden",
    "404": "NotFound",
    "409": "Conflict",
    "412": "PreconditionFailed",
    "413": "PayloadTooLarge",
    "415": "UnsupportedMediaType",
    "422": "ValidationError",
    "429": "RateLimited",
}


def _param_refs(operation: dict[str, Any]) -> set[str]:
    params = operation.get("parameters", [])
    if not isinstance(params, list):
        return set()
    return {str(param["$ref"]) for param in params if isinstance(param, dict) and "$ref" in param}


def _check_operation(
    operation: Operation,
    declared_tags: set[str],
    seen_operation_ids: set[str],
    seen_trace_ids: set[str],
) -> list[str]:
    errors: list[str] = []
    where = f"{operation.method.upper()} {operation.path}"

    if not operation.operation_id:
        errors.append(f"{where}: 缺少 operationId")
    elif operation.operation_id in seen_operation_ids:
        errors.append(f"{where}: operationId 重复 {operation.operation_id}")
    else:
        seen_operation_ids.add(operation.operation_id)

    if TRACE_ID_PATTERN.fullmatch(operation.trace_id) is None:
        errors.append(
            f"{where}: x-trace-id 必须形如 API-001（至少 3 位数字），实际为 {operation.trace_id!r}"
        )
    elif operation.trace_id in seen_trace_ids:
        errors.append(f"{where}: x-trace-id 重复 {operation.trace_id}")
    else:
        seen_trace_ids.add(operation.trace_id)

    if operation.permission not in PERMISSIONS:
        errors.append(f"{where}: 未声明的权限 {operation.permission!r}")

    tags = operation.raw.get("tags", [])
    if not isinstance(tags, list) or not tags:
        errors.append(f"{where}: 至少声明一个 tag")
    else:
        unknown = [tag for tag in tags if tag not in declared_tags]
        if unknown:
            errors.append(f"{where}: 未在顶层 tags 声明的标签 {unknown}")

    responses = operation.raw.get("responses")
    if not isinstance(responses, dict) or not responses:
        errors.append(f"{where}: 缺少 responses")
        return errors

    success_codes = [code for code in responses if str(code).startswith("2")]
    if not success_codes:
        errors.append(f"{where}: 缺少 2xx 成功响应")
    for code in success_codes:
        response = responses[code]
        if not isinstance(response, dict):
            errors.append(f"{where}: {code} 响应格式错误")
            continue
        if str(code) == "204":
            continue
        content = response.get("content")
        if not isinstance(content, dict) or not content:
            errors.append(f"{where}: {code} 缺少响应 body 定义")
            continue
        for media_type, media in content.items():
            if not isinstance(media, dict) or "schema" not in media:
                errors.append(f"{where}: {code} {media_type} 缺少 schema")
        if "description" not in response:
            errors.append(f"{where}: {code} 缺少 description")

    default_response = responses.get("default")
    if not isinstance(default_response, dict) or default_response.get("$ref") != ERROR_REF:
        errors.append(f"{where}: 必须通过 default 引用统一错误响应 {ERROR_REF}")

    if operation.permission == "public":
        if operation.raw.get("security") != []:
            errors.append(f"{where}: 公开操作必须显式声明 security: []")
    else:
        security = operation.raw.get("security", [])
        has_session = (
            any(
                isinstance(requirement, dict) and "sessionCookie" in requirement
                for requirement in security
            )
            if isinstance(security, list)
            else False
        )
        if not has_session:
            errors.append(f"{where}: 需要登录的操作必须声明 sessionCookie 认证")

    is_management_mutation = (
        operation.method in {"post", "put", "patch", "delete"}
        and operation.path.startswith("/api/v1")
        and operation.operation_id != "login"
    )
    if is_management_mutation and CSRF_REF not in _param_refs(operation.raw):
        errors.append(f"{where}: 管理端写操作必须声明 X-CSRF-Token 头")

    errors.extend(_check_explicit_error_responses(operation, responses))
    return errors


def _expected_error_codes(operation: Operation) -> set[str]:
    """按端点能力推导必须显式声明的业务错误码。"""
    operation_id = operation.operation_id
    path = operation.path
    method = operation.method
    raw = operation.raw

    if operation_id == "login":
        return {"401", "422", "429"}
    if operation.permission == "public":
        if path in {"/public/v1/pages/{slug}", "/public/v1/articles/{slug}"}:
            return {"404"}
        if path == "/public/v1/articles":
            return {"422"}
        return set()
    if operation_id == "getCurrentUser":
        return {"401"}
    codes = {"401", "403"}
    if operation_id == "logout":
        return codes
    if "{" in path:
        codes.add("404")
    if method in {"post", "put", "patch"} and "requestBody" in raw:
        codes.add("422")
    if any(
        token in operation_id
        for token in (
            "update",
            "move",
            "withdraw",
            "submit",
            "approve",
            "reject",
            "unpublish",
            "rollback",
            "retry",
            "create",
        )
    ):
        codes.add("409")
    if operation_id == "createRelease":
        codes |= {"409", "422"}
    if operation_id == "uploadMedia":
        codes |= {"413", "415", "422"}
    if operation_id == "rollbackRelease":
        codes |= {"404", "409", "412", "422"}
    if operation_id == "retryRelease":
        codes |= {"404", "409", "422"}
    if operation_id == "getBlockSchema":
        codes |= {"404", "422"}
    if operation_id == "deleteTag":
        codes.discard("409")
    if operation_id in {"deleteChannel", "deletePage", "deleteArticle", "deleteMedia"}:
        codes.add("409")
    if operation_id in {"createPagePreview", "createArticlePreview"}:
        codes.discard("422")
    return codes


def _check_explicit_error_responses(operation: Operation, responses: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    where = f"{operation.method.upper()} {operation.path}"
    expected = _expected_error_codes(operation)
    for code in sorted(expected, key=int):
        response = responses.get(code)
        if not isinstance(response, dict):
            errors.append(f"{where}: 缺少显式 {code} 业务错误响应")
            continue
        ref = response.get("$ref")
        if not isinstance(ref, str) or not ref.startswith("#/components/responses/"):
            errors.append(f"{where}: {code} 响应必须引用 components.responses")
    for code, response in responses.items():
        if str(code).startswith("2") or code == "default":
            continue
        if not isinstance(response, dict) or not isinstance(response.get("$ref"), str):
            errors.append(f"{where}: {code} 错误响应必须使用可复用响应组件")
    return errors


def _check_schema_contract(spec: dict[str, Any], operations: list[Operation]) -> list[str]:
    errors: list[str] = []
    components = spec.get("components")
    if not isinstance(components, dict):
        return ["契约缺少 components"]
    schemas = components.get("schemas")
    responses = components.get("responses")
    if not isinstance(schemas, dict):
        return ["契约缺少 components.schemas"]
    if not isinstance(responses, dict):
        return ["契约缺少 components.responses"]

    for name in sorted(REVISION_RESOURCES):
        schema = schemas.get(name)
        if not isinstance(schema, dict):
            errors.append(f"schema {name} 不存在")
            continue
        properties = schema.get("properties")
        required = schema.get("required")
        if not isinstance(properties, dict) or "revision" not in properties:
            errors.append(f"schema {name} 必须暴露 revision 字段")
        if not isinstance(required, list) or "revision" not in required:
            errors.append(f"schema {name} 必须将 revision 标为 required")
    for name in sorted(REVISION_UPDATE_REQUESTS):
        schema = schemas.get(name)
        if not isinstance(schema, dict):
            errors.append(f"schema {name} 不存在")
            continue
        required = schema.get("required")
        properties = schema.get("properties")
        if not isinstance(properties, dict) or "revision" not in properties:
            errors.append(f"更新请求 {name} 必须包含 revision 字段")
        if not isinstance(required, list) or "revision" not in required:
            errors.append(f"更新请求 {name} 必须将 revision 标为 required")

    nav_item = schemas.get("NavItem")
    nav_url = nav_item.get("properties", {}).get("url") if isinstance(nav_item, dict) else None
    pattern = nav_url.get("pattern") if isinstance(nav_url, dict) else None
    if not isinstance(pattern, str) or "https://" not in pattern:
        errors.append("NavItem.url 必须声明只允许站内相对路径或 https:// 的 pattern")
    else:
        try:
            re.compile(pattern)
        except re.error as exc:
            errors.append(f"NavItem.url pattern 不是合法正则: {exc}")

    release_op = next((op for op in operations if op.operation_id == "createRelease"), None)
    if release_op is None:
        errors.append("契约缺少 createRelease 操作")
    else:
        parameters = release_op.raw.get("parameters", [])
        idempotency = next(
            (
                parameter
                for parameter in parameters
                if isinstance(parameter, dict) and parameter.get("name") == "Idempotency-Key"
            ),
            None,
        )
        if not isinstance(idempotency, dict) or idempotency.get("required") is not True:
            errors.append("createRelease 的 Idempotency-Key 必须为 required: true")
    return errors


def _runtime_schema_paths() -> dict[str, set[str]]:
    """导入 FastAPI 应用，返回运行时 OpenAPI 暴露的 path → methods。"""
    backend = ROOT / "backend"
    if str(backend) not in sys.path:
        sys.path.insert(0, str(backend))
    # 契约检查只需要应用路由，不读取开发者本地生产配置或触发非生产告警。
    os.environ.setdefault("CMS_ENV", "test")
    from app.main import app as fastapi_app

    schema = fastapi_app.openapi()
    result: dict[str, set[str]] = {}
    paths = schema.get("paths", {})
    if isinstance(paths, dict):
        for path, item in paths.items():
            if isinstance(item, dict):
                result[str(path)] = {str(method) for method in item if method in HTTP_METHODS}
    return result


def _check_runtime_against_contract(spec: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    contract_paths = spec.get("paths", {})
    if not isinstance(contract_paths, dict):
        return ["契约 paths 格式错误"]
    runtime = _runtime_schema_paths()
    for path, methods in runtime.items():
        contract_item = contract_paths.get(path)
        if not isinstance(contract_item, dict):
            errors.append(f"运行时路径 {path} 未在契约中定义")
            continue
        missing = [method for method in methods if method not in contract_item]
        if missing:
            errors.append(f"运行时路径 {path} 的方法 {missing} 未在契约中定义")
    print(f"运行时契约覆盖检查：运行时 {sum(len(v) for v in runtime.values())} 个操作均已登记。")
    return errors


def main() -> int:
    spec, digest = load_contract()
    errors: list[str] = []

    expected_lock = render_lock(canonical_lock(spec, digest))
    if not LOCK_PATH.is_file():
        errors.append(f"缺少 {LOCK_PATH.relative_to(ROOT)}；请执行 make openapi 生成后提交")
    elif LOCK_PATH.read_text(encoding="utf-8") != expected_lock:
        errors.append(
            f"{LOCK_PATH.relative_to(ROOT)} 与源契约不一致；请执行 make openapi 并提交锁文件"
        )

    declared_tags = {
        str(tag["name"]) for tag in spec.get("tags", []) if isinstance(tag, dict) and "name" in tag
    }
    seen_operation_ids: set[str] = set()
    seen_trace_ids: set[str] = set()
    operations = list(iter_operations(spec))
    for operation in operations:
        errors.extend(
            _check_operation(operation, declared_tags, seen_operation_ids, seen_trace_ids)
        )

    errors.extend(_check_schema_contract(spec, operations))
    errors.extend(_check_runtime_against_contract(spec))

    if errors:
        print(f"契约覆盖检查失败，共 {len(errors)} 项：", file=sys.stderr)
        for index, message in enumerate(errors, start=1):
            print(f"  {index}. {message}", file=sys.stderr)
        return 1

    print(f"契约覆盖检查通过：{len(operations)} 个操作，锁文件已同步（sha256={digest[:12]}…）。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
