#!/usr/bin/env python3
"""契约覆盖检查（M0）。

检查项：
1. `contracts/openapi.yaml` 通过 OpenAPI 规范校验；
2. 源契约与 `contracts/openapi.lock.json` 一致（锁文件无未同步修改）；
3. 每个操作具备唯一 operationId、唯一 `x-trace-id`、已声明的权限与标签；
4. 管理端写操作声明 CSRF 头，管理端操作声明会话认证，公开操作不要求认证；
5. 成功响应有 schema，错误统一返回 `components/responses/Error`；
6. FastAPI 运行时暴露的 path/method 必须已被契约覆盖（防止实现脱离契约）。

这不是零漂移检查：M0 不比较字段级 schema、状态码或前端生成类型。前端出现后（M2）
再增加由锁文件生成 TypeScript 类型并 `git diff --exit-code` 的零漂移门禁。
"""

from __future__ import annotations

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

    if not operation.trace_id.startswith("API-") or len(operation.trace_id) != 7:
        errors.append(f"{where}: x-trace-id 必须形如 API-001，实际为 {operation.trace_id!r}")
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

    return errors


def _runtime_schema_paths() -> dict[str, set[str]]:
    """导入 FastAPI 应用，返回运行时 OpenAPI 暴露的 path → methods。"""
    backend = ROOT / "backend"
    if str(backend) not in sys.path:
        sys.path.insert(0, str(backend))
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
