"""区块注册表、页面装配校验和媒体引用测试。"""

from __future__ import annotations

import io
import threading
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session, sessionmaker

from app.cms.composition import validation
from app.cms.composition.registry import (
    BlockDefinition,
    SlotDefinition,
)
from app.cms.composition.registry import (
    get_block_definition as registry_get_block_definition,
)
from app.cms.content import service as content_service
from app.db import Base
from app.errors import ApiError
from app.models import (
    Channel,
    ContentPath,
    Page,
    PageRevision,
    Site,
    SiteMembership,
    User,
)
from app.schemas import Block, BlockDataRequirement, PageBlocksUpdateRequest
from app.security.service import Actor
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
        "max_items": 50,
        "unique_items": False,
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


def test_concurrent_same_revision_block_save_returns_cas_conflict(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    engine = create_engine(
        f"sqlite+pysqlite:///{tmp_path / 'revision-cas.db'}",
        connect_args={"check_same_thread": False, "timeout": 10},
    )
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    site_id = uuid.uuid4()
    user_id = uuid.uuid4()
    membership_id = uuid.uuid4()
    channel_id = uuid.uuid4()
    page_id = uuid.uuid4()
    now = datetime.now(UTC)
    with sessions() as db:
        db.add(
            Site(
                id=site_id,
                name="Concurrent CMS",
                domain="concurrent.example.test",
                locale="zh-CN",
                seo_defaults={},
                organization={"name": "Concurrent CMS", "url": "https://concurrent.example.test"},
            )
        )
        db.add(
            User(
                id=user_id,
                email="concurrent-editor@example.test",
                password_hash="not-used",
                display_name="Concurrent Editor",
            )
        )
        db.add(
            SiteMembership(
                site_id=site_id,
                id=membership_id,
                user_id=user_id,
                role="editor",
            )
        )
        db.add(
            Channel(
                site_id=site_id,
                id=channel_id,
                name="Concurrent",
                slug="concurrent",
                path="/concurrent",
            )
        )
        db.add(
            Page(
                site_id=site_id,
                id=page_id,
                status="draft",
                revision=1,
                owner_id=membership_id,
            )
        )
        db.flush()
        revision = PageRevision(
            site_id=site_id,
            page_id=page_id,
            revision_number=1,
            channel_id=channel_id,
            title="Concurrent page",
            slug="concurrent-page",
            blocks=[],
            seo={},
            content_hash=b"0" * 32,
            created_by=membership_id,
        )
        db.add(revision)
        db.flush()
        page = db.get(Page, (site_id, page_id))
        assert page is not None
        page.current_revision_id = revision.id
        db.add(
            ContentPath(
                site_id=site_id,
                resource_type="page",
                resource_id=page_id,
                slug="concurrent-page",
                path="/concurrent/concurrent-page",
            )
        )
        db.commit()

    original_page_row = content_service._page_row
    barrier = threading.Barrier(2)

    def synchronized_page_row(
        db: Session,
        current_site_id: uuid.UUID,
        current_page_id: uuid.UUID,
        *,
        for_update: bool = False,
    ) -> tuple[Page, PageRevision, ContentPath]:
        row = original_page_row(
            db,
            current_site_id,
            current_page_id,
            for_update=for_update,
        )
        # 模拟两个请求都在对方提交前读到 revision=1，再让唯一键仲裁并发写入。
        db.commit()
        barrier.wait(timeout=5)
        return row

    monkeypatch.setattr(content_service, "_page_row", synchronized_page_row)
    actor = Actor(
        site_id=site_id,
        session_id=uuid.uuid4(),
        membership_id=membership_id,
        user_id=user_id,
        role="editor",
        email="concurrent-editor@example.test",
        display_name="Concurrent Editor",
        user_created_at=now,
        expires_at=now + timedelta(hours=1),
        csrf_hash=b"c" * 32,
    )

    def save(block_id: str) -> int:
        with sessions() as db:
            try:
                content_service.save_page_blocks(
                    db,
                    actor,
                    page_id,
                    PageBlocksUpdateRequest(
                        blocks=[Block.model_validate(_hero_11(block_id))],
                        revision=1,
                    ),
                    str(uuid.uuid4()),
                )
                return 200
            except ApiError as exc:
                return exc.status_code

    try:
        with ThreadPoolExecutor(max_workers=2) as executor:
            outcomes = list(
                executor.map(
                    save,
                    [str(uuid.uuid4()), str(uuid.uuid4())],
                )
            )
    finally:
        monkeypatch.setattr(content_service, "_page_row", original_page_row)

    assert sorted(outcomes) == [200, 409]
    with sessions() as db:
        assert db.scalar(select(func.count()).select_from(PageRevision)) == 2
        page = db.get(Page, (site_id, page_id))
        assert page is not None
        assert page.revision == 2
    engine.dispose()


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

    unknown_version = _hero_11()
    unknown_version["schema_version"] = "9.9"
    assert (
        editor.put(
            f"/api/v1/pages/{page['id']}/blocks",
            json={"blocks": [unknown_version], "revision": 1},
        ).json()["error"]["details"]["reason"]
        == "UNKNOWN_BLOCK"
    )

    duplicate_id = _hero_11()
    assert (
        editor.put(
            f"/api/v1/pages/{page['id']}/blocks",
            json={"blocks": [duplicate_id, duplicate_id], "revision": 1},
        ).json()["error"]["details"]["reason"]
        == "DUPLICATE_BLOCK_ID"
    )

    unknown_slot = _hero_11()
    unknown_slot["slots"] = {"unknown": []}
    assert (
        editor.put(
            f"/api/v1/pages/{page['id']}/blocks",
            json={"blocks": [unknown_slot], "revision": 1},
        ).json()["error"]["details"]["reason"]
        == "UNKNOWN_BLOCK_SLOT"
    )

    unsafe_url = _hero_11()
    unsafe_url["config"] = {"title": "Unsafe", "cta_href": "javascript:alert(1)"}
    assert (
        editor.put(
            f"/api/v1/pages/{page['id']}/blocks",
            json={"blocks": [unsafe_url], "revision": 1},
        ).json()["error"]["details"]["reason"]
        == "BLOCK_URL_UNSAFE"
    )

    too_many = [Block.model_validate(_hero_11()) for _ in range(201)]
    with pytest.raises(ApiError) as count_error:
        validation.validate_page_blocks(too_many)
    assert count_error.value.details is not None
    assert count_error.value.details["reason"] == "BLOCK_COUNT_EXCEEDED"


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
                    "id": action_id,
                    "type": "button_link",
                    "schema_version": "1.0",
                    "config": {"label": "About", "href": "/about"},
                    "slots": {},
                }
                for action_id in [str(uuid.uuid4()) for _ in range(6)]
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

    missing_media = {
        **legacy,
        "config": {"title": "Legacy", "image_media_id": str(uuid.uuid4())},
    }
    missing_media_response = editor.put(
        f"/api/v1/pages/{page['id']}/blocks",
        json={"blocks": [missing_media], "revision": 2},
    )
    assert missing_media_response.status_code == 422
    assert missing_media_response.json()["error"]["details"]["reason"] == "BLOCK_MEDIA_NOT_FOUND"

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

    recursive = BlockDefinition(
        type="recursive",
        version="1.0",
        title="Recursive",
        description="Recursive",
        category="test",
        config_schema={"type": "object"},
        slots=(
            SlotDefinition(
                name="children",
                description="Children",
                allowed_types=("recursive",),
                max_items=1,
            ),
        ),
        data_requirement=None,
        deprecated=False,
    )

    def recursive_definition(block_type: str, version: str) -> BlockDefinition | None:
        if (block_type, version) == ("recursive", "1.0"):
            return recursive
        return original(block_type, version)

    monkeypatch.setattr(validation, "get_block_definition", recursive_definition)
    nested = Block(
        id=uuid.uuid4(),
        type="recursive",
        schema_version="1.0",
        config={},
        slots={},
    )
    for _ in range(6):
        nested = nested.model_copy(
            update={
                "id": uuid.uuid4(),
                "slots": {"children": [nested]},
            }
        )
    with pytest.raises(ApiError) as depth_error:
        validation.validate_page_blocks([nested])
    assert depth_error.value.details is not None
    assert depth_error.value.details["reason"] == "BLOCK_DEPTH_EXCEEDED"


@pytest.mark.parametrize(
    ("status", "expected_status", "expected_reason"),
    [
        ("draft", 200, None),
        ("approved", 200, None),
        ("published", 200, None),
        ("pending_review", 409, "CONTENT_PENDING_REVIEW"),
        ("offline", 409, "CONTENT_OFFLINE"),
    ],
)
def test_page_block_edit_status_guard(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    status: str,
    expected_status: int,
    expected_reason: str | None,
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": status, "slug": f"status-{status.replace('_', '-')}"},
    ).json()
    page = editor.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": status,
            "slug": f"page-{status.replace('_', '-')}",
        },
    ).json()
    with session_factory() as db:
        row = db.get(Page, (seeded.site_id, uuid.UUID(page["id"])))
        assert row is not None
        row.status = status
        db.commit()
    response = editor.put(
        f"/api/v1/pages/{page['id']}/blocks",
        json={"blocks": [_hero_11()], "revision": 1},
    )
    assert response.status_code == expected_status
    if expected_status == 200:
        assert response.json()["status"] == "draft"
    else:
        assert response.json()["error"]["details"]["reason"] == expected_reason


@pytest.mark.parametrize(
    ("status", "expected_status", "expected_reason"),
    [
        ("draft", 200, None),
        ("approved", 200, None),
        ("published", 200, None),
        ("pending_review", 409, "CONTENT_PENDING_REVIEW"),
        ("offline", 409, "CONTENT_OFFLINE"),
    ],
)
def test_article_metadata_edit_status_guard(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    status: str,
    expected_status: int,
    expected_reason: str | None,
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "article-status", "slug": f"article-{status.replace('_', '-')}"},
    ).json()
    article = editor.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": status,
            "slug": f"article-{status.replace('_', '-')}",
            "body_html": "<p>Body</p>",
        },
    ).json()
    with session_factory() as db:
        from app.models import Article

        row = db.get(Article, (seeded.site_id, uuid.UUID(article["id"])))
        assert row is not None
        row.status = status
        db.commit()
    response = editor.patch(
        f"/api/v1/articles/{article['id']}",
        json={"title": "Changed", "revision": 1},
    )
    assert response.status_code == expected_status
    if expected_status == 200:
        assert response.json()["status"] == "draft"
    else:
        assert response.json()["error"]["details"]["reason"] == expected_reason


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
