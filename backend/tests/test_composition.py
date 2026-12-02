"""区块注册表、页面装配校验和媒体引用测试。"""

from __future__ import annotations

import io
import uuid
from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.cms.composition import validation
from app.cms.composition.registry import (
    BlockDefinition,
    SlotDefinition,
)
from app.cms.composition.registry import (
    get_block_definition as registry_get_block_definition,
)
from app.errors import ApiError
from app.models import Page, PageRevision
from app.schemas import Block, BlockDataRequirement
from tests.conftest import SeedData


def _hero_11(block_id: str | None = None) -> dict[str, object]:
    return {
        "id": block_id or str(uuid.uuid4()),
        "type": "hero_banner",
        "schema_version": "1.1",
        "config": {
            "title": "Hello",
            "align": "left",
            "cta_href": "/about",
        },
        "slots": {},
    }


def _png() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (1, 1)).save(buffer, format="PNG")
    return buffer.getvalue()


def test_block_schema_registry_matches_web_protocol(
    authenticated: Callable[[str], TestClient],
) -> None:
    reviewer = authenticated("reviewer")
    response = reviewer.get("/api/v1/blocks/schemas")

    assert response.status_code == 200
    items = response.json()["items"]
    versions = {(item["type"], item["schema_version"]) for item in items}
    assert versions == {
        ("hero_banner", "1.0"),
        ("hero_banner", "1.1"),
        ("button_link", "1.0"),
        ("rich_text", "1.0"),
        ("image", "1.0"),
        ("list", "1.0"),
        ("navigation", "1.0"),
        ("footer", "1.0"),
    }
    hero = reviewer.get("/api/v1/blocks/schemas/hero_banner").json()["items"]
    assert [item["schema_version"] for item in hero] == ["1.0", "1.1"]
    assert hero[0]["deprecated"] is True
    assert hero[1]["config_schema"]["additionalProperties"] is False
    action_slot = hero[0]["slots"][0]
    assert action_slot == {
        "name": "actions",
        "description": "旧版行动按钮。",
        "allowed_types": ["button_link"],
        "min_items": 0,
        "max_items": 5,
        "unique_items": True,
    }

    list_schema = reviewer.get("/api/v1/blocks/schemas/list").json()["items"][0]
    assert list_schema["data_requirement"] == {
        "source": "collection",
        "collection": "articles",
        "limit": 6,
        "params": {},
    }
    assert "data" not in list_schema
    assert reviewer.get("/api/v1/blocks/schemas/unknown_type").status_code == 404


def test_save_page_blocks_creates_revision_and_returns_components(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Components", "slug": "components"},
    ).json()
    page = editor.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "Components page",
            "slug": "components-page",
        },
    ).json()
    blocks = [
        _hero_11(),
        {
            "id": str(uuid.uuid4()),
            "type": "rich_text",
            "schema_version": "1.0",
            "config": {"blocks": [{"kind": "paragraph", "text": "Structured content"}]},
            "slots": {},
        },
        {
            "id": str(uuid.uuid4()),
            "type": "list",
            "schema_version": "1.0",
            "config": {"title": "Latest", "layout": "grid", "empty_text": "Empty"},
            "slots": {},
        },
        {
            "id": str(uuid.uuid4()),
            "type": "footer",
            "schema_version": "1.0",
            "config": {
                "copyright": "Copyright",
                "links": [{"label": "About", "href": "/about"}],
            },
            "slots": {},
        },
    ]

    saved = editor.put(
        f"/api/v1/pages/{page['id']}/blocks",
        json={"blocks": blocks, "revision": 1},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["revision"] == 2
    assert [block["type"] for block in saved.json()["blocks"]] == [
        "hero_banner",
        "rich_text",
        "list",
        "footer",
    ]
    stale = editor.put(
        f"/api/v1/pages/{page['id']}/blocks",
        json={"blocks": blocks, "revision": 1},
    )
    assert stale.status_code == 409


def test_page_blocks_reject_unknown_and_invalid_config(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Invalid blocks", "slug": "invalid-blocks"},
    ).json()
    page = editor.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "Invalid blocks",
            "slug": "invalid-blocks-page",
        },
    ).json()

    unknown = editor.put(
        f"/api/v1/pages/{page['id']}/blocks",
        json={
            "blocks": [
                {
                    "id": str(uuid.uuid4()),
                    "type": "unknown_block",
                    "schema_version": "1.0",
                    "config": {},
                    "slots": {},
                }
            ],
            "revision": 1,
        },
    )
    assert unknown.status_code == 422
    assert unknown.json()["error"]["details"]["reason"] == "UNKNOWN_BLOCK"

    invalid = _hero_11()
    invalid["config"] = {"title": "Hello", "unknown": True}
    invalid_config = editor.put(
        f"/api/v1/pages/{page['id']}/blocks",
        json={"blocks": [invalid], "revision": 1},
    )
    assert invalid_config.status_code == 422
    assert invalid_config.json()["error"]["details"]["reason"] == "BLOCK_CONFIG_INVALID"

    new_deprecated = editor.put(
        f"/api/v1/pages/{page['id']}/blocks",
        json={
            "blocks": [
                {
                    "id": str(uuid.uuid4()),
                    "type": "hero_banner",
                    "schema_version": "1.0",
                    "config": {"title": "Legacy"},
                    "slots": {},
                }
            ],
            "revision": 1,
        },
    )
    assert new_deprecated.status_code == 422
    assert new_deprecated.json()["error"]["details"]["reason"] == "DEPRECATED_BLOCK"


def test_existing_deprecated_block_slot_rules_and_media_references(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Legacy", "slug": "legacy"},
    ).json()
    page = editor.post(
        "/api/v1/pages",
        json={"channel_id": channel["id"], "title": "Legacy page", "slug": "legacy-page"},
    ).json()
    media = editor.post(
        "/api/v1/media",
        files={"file": ("legacy.png", _png(), "image/png")},
    ).json()
    legacy_id = str(uuid.uuid4())
    legacy = {
        "id": legacy_id,
        "type": "hero_banner",
        "schema_version": "1.0",
        "config": {"title": "Legacy", "image_media_id": media["id"]},
        "slots": {
            "actions": [
                {
                    "id": str(uuid.uuid4()),
                    "type": "button_link",
                    "schema_version": "1.0",
                    "config": {"label": "About", "href": "/about"},
                    "slots": {},
                }
            ]
        },
    }
    with session_factory() as db:
        row = db.get(Page, (seeded.site_id, uuid.UUID(page["id"])))
        assert row is not None
        revision = db.scalar(
            select(PageRevision).where(
                PageRevision.site_id == seeded.site_id,
                PageRevision.id == row.current_revision_id,
            )
        )
        assert revision is not None
        revision.blocks = [legacy]
        db.commit()

    saved = editor.put(
        f"/api/v1/pages/{page['id']}/blocks",
        json={"blocks": [legacy], "revision": 1},
    )
    assert saved.status_code == 200, saved.text
    assert editor.delete(f"/api/v1/media/{media['id']}").status_code == 409

    disallowed = {
        **legacy,
        "slots": {
            "actions": [
                {
                    "id": str(uuid.uuid4()),
                    "type": "image",
                    "schema_version": "1.0",
                    "config": {"src": "/media/x.png", "alt": "x"},
                    "slots": {},
                }
            ]
        },
    }
    rejected = editor.put(
        f"/api/v1/pages/{page['id']}/blocks",
        json={"blocks": [disallowed], "revision": 2},
    )
    assert rejected.status_code == 422
    assert rejected.json()["error"]["details"]["reason"] == "BLOCK_SLOT_TYPE_NOT_ALLOWED"


def test_slot_min_max_unique_rules(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.cms.composition import registry as registry_module

    original = registry_get_block_definition
    constrained = BlockDefinition(
        type="test_slot",
        version="1.0",
        title="Test",
        description="Test",
        category="test",
        config_schema={"type": "object"},
        slots=(
            SlotDefinition(
                name="items",
                description="Items",
                allowed_types=("image",),
                min_items=1,
                max_items=2,
                unique_items=True,
            ),
        ),
        data_requirement=None,
        deprecated=False,
    )

    def definition(block_type: str, version: str) -> BlockDefinition | None:
        if (block_type, version) == ("test_slot", "1.0"):
            return constrained
        return original(block_type, version)

    monkeypatch.setattr(validation, "get_block_definition", definition)
    root = Block(
        id=uuid.uuid4(),
        type="test_slot",
        schema_version="1.0",
        config={},
        slots={},
    )
    with pytest.raises(ApiError) as too_few:
        validation.validate_page_blocks([root])
    assert too_few.value.details is not None
    assert too_few.value.details["reason"] == "BLOCK_SLOT_TOO_FEW"

    child = Block(
        id=uuid.uuid4(),
        type="image",
        schema_version="1.0",
        config={"src": "/media/a.png", "alt": "A"},
        slots={},
    )
    third = child.model_copy(update={"id": uuid.uuid4()})
    too_many = root.model_copy(update={"slots": {"items": [child, child, third]}})
    with pytest.raises(ApiError) as max_error:
        validation.validate_page_blocks([too_many])
    assert max_error.value.details is not None
    assert max_error.value.details["reason"] == "BLOCK_SLOT_TOO_MANY"
    duplicate = root.model_copy(
        update={"slots": {"items": [child, child.model_copy(update={"id": uuid.uuid4()})]}}
    )
    with pytest.raises(ApiError) as unique_error:
        validation.validate_page_blocks([duplicate])
    assert unique_error.value.details is not None
    assert unique_error.value.details["reason"] == "BLOCK_SLOT_NOT_UNIQUE"
    assert registry_module.get_block_definition("image", "1.0") is not None


def test_data_requirement_shape_matches_front_resolver() -> None:
    requirement = BlockDataRequirement(
        source="collection",
        collection="articles",
        limit=6,
        params={},
    )
    assert requirement.model_dump() == {
        "source": "collection",
        "collection": "articles",
        "limit": 6,
        "params": {},
    }
