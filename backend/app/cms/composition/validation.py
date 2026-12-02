"""页面区块树的服务端协议校验。"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable
from typing import Any

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError, ValidationError

from app.cms.composition.registry import BlockDefinition, get_block_definition
from app.errors import ApiError, ErrorCode
from app.schemas import Block

MAX_BLOCKS = 200
MAX_DEPTH = 5


def _invalid(
    reason: str,
    *,
    block: Block | None = None,
    field: str = "blocks",
) -> ApiError:
    details: dict[str, Any] = {"field": field, "reason": reason}
    if block is not None:
        details["block_type"] = block.type
        details["schema_version"] = block.schema_version
    return ApiError(422, ErrorCode.VALIDATION_ERROR, details=details)


def _validate_config(definition: BlockDefinition, block: Block) -> None:
    try:
        Draft202012Validator.check_schema(definition.config_schema)
        Draft202012Validator(definition.config_schema).validate(block.config)
    except SchemaError as exc:
        raise RuntimeError(
            f"区块 {definition.type}@{definition.version} 的 config_schema 非法"
        ) from exc
    except ValidationError as exc:
        raise _invalid("BLOCK_CONFIG_INVALID", block=block) from exc


def _canonical_child(block: Block) -> str:
    payload = {
        "type": block.type,
        "schema_version": block.schema_version,
        "config": block.config,
    }
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def validate_page_blocks(
    blocks: Iterable[Block],
    *,
    existing_blocks: Iterable[dict[str, Any]] = (),
) -> list[dict[str, Any]]:
    """校验整棵页面区块树并返回可持久化的 JSON。"""
    roots = list(blocks)
    total = 0
    seen_ids: set[str] = set()
    existing: set[tuple[str, str, str]] = set()

    def collect_existing(item: Any) -> None:
        if isinstance(item, list):
            for child in item:
                collect_existing(child)
            return
        if not isinstance(item, dict):
            return
        existing.add(
            (
                str(item.get("id")),
                str(item.get("type")),
                str(item.get("schema_version")),
            )
        )
        slots = item.get("slots")
        if isinstance(slots, dict):
            for children in slots.values():
                collect_existing(children)

    collect_existing(list(existing_blocks))

    def visit(nodes: Iterable[Block], depth: int) -> None:
        nonlocal total
        if depth > MAX_DEPTH:
            raise _invalid("BLOCK_DEPTH_EXCEEDED")

        for block in nodes:
            total += 1
            if total > MAX_BLOCKS:
                raise _invalid("BLOCK_COUNT_EXCEEDED", block=block)
            block_id = str(block.id)
            if block_id in seen_ids:
                raise _invalid("DUPLICATE_BLOCK_ID", block=block)
            seen_ids.add(block_id)

            definition = get_block_definition(block.type, block.schema_version)
            if definition is None:
                raise _invalid("UNKNOWN_BLOCK", block=block)
            if (
                definition.deprecated
                and (
                    block_id,
                    block.type,
                    block.schema_version,
                )
                not in existing
            ):
                raise _invalid("DEPRECATED_BLOCK", block=block)

            _validate_config(definition, block)
            declared = {slot.name: slot for slot in definition.slots}
            unknown_slots = set(block.slots) - set(declared)
            if unknown_slots:
                raise _invalid("UNKNOWN_BLOCK_SLOT", block=block)

            for slot_name, slot in declared.items():
                children = block.slots.get(slot_name, [])
                if len(children) < slot.min_items:
                    raise _invalid("BLOCK_SLOT_TOO_FEW", block=block, field=slot_name)
                if len(children) > slot.max_items:
                    raise _invalid("BLOCK_SLOT_TOO_MANY", block=block, field=slot_name)
                if slot.allowed_types is not None:
                    rejected = [child for child in children if child.type not in slot.allowed_types]
                    if rejected:
                        raise _invalid(
                            "BLOCK_SLOT_TYPE_NOT_ALLOWED",
                            block=rejected[0],
                            field=slot_name,
                        )
                if slot.unique_items:
                    signatures = [_canonical_child(child) for child in children]
                    if len(set(signatures)) != len(signatures):
                        raise _invalid(
                            "BLOCK_SLOT_NOT_UNIQUE",
                            block=block,
                            field=slot_name,
                        )
                visit(children, depth + 1)

    visit(roots, 0)
    return [block.model_dump(mode="json") for block in roots]
