"""契约读取与规范化工具，供生成锁文件与 CI 校验脚本复用。"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

import yaml
from openapi_spec_validator import validate

ROOT = Path(__file__).resolve().parents[1]
CONTRACT_PATH = ROOT / "contracts" / "openapi.yaml"
LOCK_PATH = ROOT / "contracts" / "openapi.lock.json"
GENERATOR = "scripts/generate_openapi_lock.py"
HTTP_METHODS = frozenset({"get", "post", "put", "patch", "delete"})

# 与 docs/spec.md 权限矩阵、契约 x-required-permission 保持一致。
PERMISSIONS = frozenset(
    {
        "public",
        "authenticated",
        "site.read",
        "site.manage",
        "channel.read",
        "channel.manage",
        "content.read",
        "content.write",
        "content.review",
        "content.publish",
        "tag.manage",
        "media.read",
        "media.write",
        "block.read",
        "publish.read",
        "publish.manage",
    }
)


@dataclass(frozen=True)
class Operation:
    """契约中单个 HTTP 操作的追踪元数据。"""

    trace_id: str
    method: str
    path: str
    operation_id: str
    permission: str
    raw: dict[str, Any]


def load_contract() -> tuple[dict[str, Any], str]:
    """读取并校验源契约，返回 (spec, 源文件 sha256)。"""
    raw = CONTRACT_PATH.read_bytes()
    loaded = yaml.safe_load(raw)
    if not isinstance(loaded, dict):
        raise SystemExit("contracts/openapi.yaml 顶层必须是对象")
    spec = cast(dict[str, Any], loaded)
    try:
        validate(spec)
    except Exception as exc:
        raise SystemExit(f"OpenAPI 契约校验失败: {exc}") from exc
    return spec, hashlib.sha256(raw).hexdigest()


def canonical_lock(spec: dict[str, Any], source_sha256: str) -> dict[str, Any]:
    """在源契约上附加锁元数据；不写入时间戳，保证重复生成结果一致。"""
    lock = dict(spec)
    lock["x-lock"] = {
        "source": "contracts/openapi.yaml",
        "source_sha256": source_sha256,
        "generator": GENERATOR,
    }
    return lock


def render_lock(lock: dict[str, Any]) -> str:
    """确定性 JSON 序列化：排序键 + 固定缩进 + 末尾换行。"""
    return json.dumps(lock, ensure_ascii=False, indent=2, sort_keys=True) + "\n"


def iter_operations(spec: dict[str, Any]) -> Iterator[Operation]:
    """遍历所有路径操作；非 HTTP 方法键（如 parameters）自动跳过。"""
    paths = spec.get("paths")
    if not isinstance(paths, dict):
        return
    for path, path_item in paths.items():
        if not isinstance(path_item, dict):
            continue
        for method, operation in path_item.items():
            if method not in HTTP_METHODS or not isinstance(operation, dict):
                continue
            op = cast(dict[str, Any], operation)
            yield Operation(
                trace_id=str(op.get("x-trace-id", "")),
                method=method,
                path=str(path),
                operation_id=str(op.get("operationId", "")),
                permission=str(op.get("x-required-permission", "")),
                raw=op,
            )
