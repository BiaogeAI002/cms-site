"""版本化区块注册表；schema 与前端渲染器同代码发布。"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from app.schemas import BlockDataRequirement, BlockSchemaView, BlockSlotSchema


@dataclass(frozen=True)
class SlotDefinition:
    name: str
    description: str
    allowed_types: tuple[str, ...] | None = None
    min_items: int = 0
    max_items: int = 50
    unique_items: bool = False


@dataclass(frozen=True)
class BlockDefinition:
    type: str
    version: str
    title: str
    description: str
    category: str
    config_schema: dict[str, Any]
    slots: tuple[SlotDefinition, ...]
    data_requirement: dict[str, Any] | None
    deprecated: bool

    def to_view(self) -> BlockSchemaView:
        return BlockSchemaView(
            type=self.type,
            schema_version=self.version,
            title=self.title,
            description=self.description,
            category=self.category,
            config_schema=self.config_schema,
            slots=[
                BlockSlotSchema(
                    name=slot.name,
                    description=slot.description,
                    allowed_types=list(slot.allowed_types)
                    if slot.allowed_types is not None
                    else None,
                    min_items=slot.min_items,
                    max_items=slot.max_items,
                    unique_items=slot.unique_items,
                )
                for slot in self.slots
            ],
            data_requirement=BlockDataRequirement.model_validate(self.data_requirement)
            if self.data_requirement
            else None,
            deprecated=self.deprecated,
        )


_HERO_11_CONFIG = {
    "type": "object",
    "additionalProperties": False,
    "required": ["title"],
    "properties": {
        "title": {"type": "string", "minLength": 1, "maxLength": 120},
        "subtitle": {"type": "string", "maxLength": 200},
        "image_url": {"type": "string", "maxLength": 2048},
        "align": {"type": "string", "enum": ["left", "center"]},
        "cta_label": {"type": "string", "maxLength": 40},
        "cta_href": {"type": "string", "maxLength": 2048},
        "image_alt": {"type": "string", "maxLength": 200},
    },
}
_HERO_10_CONFIG = {
    "type": "object",
    "additionalProperties": False,
    "required": ["title"],
    "properties": {
        "title": {"type": "string", "minLength": 1, "maxLength": 120},
        "subtitle": {"type": "string", "maxLength": 200},
        "image_media_id": {"type": "string"},
        "align": {"type": "string", "enum": ["left", "center"]},
    },
}
_BUTTON_LINK_CONFIG = {
    "type": "object",
    "additionalProperties": False,
    "required": ["label", "href"],
    "properties": {
        "label": {"type": "string", "minLength": 1, "maxLength": 40},
        "href": {"type": "string", "minLength": 1, "maxLength": 2048},
        "variant": {"type": "string", "enum": ["primary", "secondary"]},
    },
}
_RICH_TEXT_CONFIG = {
    "type": "object",
    "additionalProperties": False,
    "required": ["blocks"],
    "properties": {
        "blocks": {
            "type": "array",
            "minItems": 1,
            "maxItems": 50,
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["kind", "text"],
                "properties": {
                    "kind": {
                        "type": "string",
                        "enum": ["paragraph", "heading", "list_item"],
                    },
                    "text": {"type": "string", "minLength": 1, "maxLength": 2000},
                },
            },
        }
    },
}
_IMAGE_CONFIG = {
    "type": "object",
    "additionalProperties": False,
    "required": ["src", "alt"],
    "properties": {
        "src": {"type": "string", "minLength": 1, "maxLength": 2048},
        "alt": {"type": "string", "minLength": 1, "maxLength": 200},
        "caption": {"type": "string", "maxLength": 300},
        "href": {"type": "string", "maxLength": 2048},
    },
}
_LIST_CONFIG = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "title": {"type": "string", "maxLength": 120},
        "layout": {"type": "string", "enum": ["grid", "stack"]},
        "empty_text": {"type": "string", "maxLength": 200},
    },
}
_NAVIGATION_CONFIG = {
    "type": "object",
    "additionalProperties": False,
    "required": ["brand"],
    "properties": {
        "brand": {"type": "string", "minLength": 1, "maxLength": 60},
        "aria_label": {"type": "string", "maxLength": 60},
        "items": {
            "type": "array",
            "maxItems": 30,
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["label", "href"],
                "properties": {
                    "label": {"type": "string", "minLength": 1, "maxLength": 40},
                    "href": {"type": "string", "minLength": 1, "maxLength": 2048},
                },
            },
        },
    },
}
_FOOTER_CONFIG = {
    "type": "object",
    "additionalProperties": False,
    "required": ["copyright"],
    "properties": {
        "copyright": {"type": "string", "minLength": 1, "maxLength": 200},
        "links": {
            "type": "array",
            "maxItems": 10,
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["label", "href"],
                "properties": {
                    "label": {"type": "string", "minLength": 1, "maxLength": 40},
                    "href": {"type": "string", "minLength": 1, "maxLength": 2048},
                },
            },
        },
    },
}


BLOCK_DEFINITIONS: tuple[BlockDefinition, ...] = (
    BlockDefinition(
        type="hero_banner",
        version="1.0",
        title="首屏横幅（兼容版）",
        description="历史首屏横幅；仅供既有内容迁移与渲染。",
        category="layout",
        config_schema=_HERO_10_CONFIG,
        slots=(
            SlotDefinition(
                name="actions",
                description="旧版行动按钮。",
                allowed_types=("button_link",),
                min_items=0,
                max_items=50,
                unique_items=False,
            ),
        ),
        data_requirement=None,
        deprecated=True,
    ),
    BlockDefinition(
        type="hero_banner",
        version="1.1",
        title="首屏横幅",
        description="页面顶部的主视觉、标题与行动按钮。",
        category="layout",
        config_schema=_HERO_11_CONFIG,
        slots=(),
        data_requirement=None,
        deprecated=False,
    ),
    BlockDefinition(
        type="button_link",
        version="1.0",
        title="按钮链接（兼容版）",
        description="旧版首屏槽位中的按钮链接。",
        category="action",
        config_schema=_BUTTON_LINK_CONFIG,
        slots=(),
        data_requirement=None,
        deprecated=True,
    ),
    BlockDefinition(
        type="rich_text",
        version="1.0",
        title="富文本",
        description="结构化段落、小标题与列表项。",
        category="content",
        config_schema=_RICH_TEXT_CONFIG,
        slots=(),
        data_requirement=None,
        deprecated=False,
    ),
    BlockDefinition(
        type="image",
        version="1.0",
        title="图片",
        description="带替代文本、图注和可选链接的图片。",
        category="media",
        config_schema=_IMAGE_CONFIG,
        slots=(),
        data_requirement=None,
        deprecated=False,
    ),
    BlockDefinition(
        type="list",
        version="1.0",
        title="列表",
        description="按取数声明展示文章条目。",
        category="content",
        config_schema=_LIST_CONFIG,
        slots=(),
        data_requirement={
            "source": "collection",
            "collection": "articles",
            "limit": 6,
            "params": {},
        },
        deprecated=False,
    ),
    BlockDefinition(
        type="navigation",
        version="1.0",
        title="导航",
        description="站点名称与主导航链接。",
        category="layout",
        config_schema=_NAVIGATION_CONFIG,
        slots=(),
        data_requirement=None,
        deprecated=False,
    ),
    BlockDefinition(
        type="footer",
        version="1.0",
        title="页脚",
        description="版权文案与页脚链接。",
        category="layout",
        config_schema=_FOOTER_CONFIG,
        slots=(),
        data_requirement=None,
        deprecated=False,
    ),
)

_BY_TYPE_VERSION = {
    (definition.type, definition.version): definition for definition in BLOCK_DEFINITIONS
}


def get_block_definition(block_type: str, version: str) -> BlockDefinition | None:
    return _BY_TYPE_VERSION.get((block_type, version))


def get_block_definitions(block_type: str) -> list[BlockDefinition]:
    return [definition for definition in BLOCK_DEFINITIONS if definition.type == block_type]


def all_block_views() -> list[BlockSchemaView]:
    return [definition.to_view() for definition in BLOCK_DEFINITIONS]


def block_views_for_type(block_type: str) -> list[BlockSchemaView]:
    return [definition.to_view() for definition in get_block_definitions(block_type)]
