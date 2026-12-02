"""站点、导航、频道、页面、文章和标签的集成行为。"""

from __future__ import annotations

import io
import uuid
from collections.abc import Callable
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy.orm import Session, sessionmaker

from app.cms.content import service
from app.cms.media import service as media_service
from app.config import Settings
from app.errors import ApiError
from app.schemas import (
    ArticleCreateRequest,
    ArticleUpdateRequest,
    ChannelCreateRequest,
    ChannelMoveRequest,
    ChannelUpdateRequest,
    MediaUpdateRequest,
    PageCreateRequest,
    PageUpdateRequest,
    TagCreateRequest,
)
from app.security.service import Actor
from tests.conftest import SeedData


def test_site_and_navigation_revision_updates(
    authenticated: Callable[[str], TestClient],
) -> None:
    admin = authenticated("admin")
    site = admin.get("/api/v1/site")
    assert site.status_code == 200
    assert site.json()["revision"] == 1

    updated = admin.patch(
        "/api/v1/site",
        json={"name": "Updated CMS", "revision": 1},
    )
    assert updated.status_code == 200
    assert updated.json()["name"] == "Updated CMS"
    assert updated.json()["revision"] == 2
    stale = admin.patch(
        "/api/v1/site",
        json={"name": "Stale", "revision": 1},
    )
    assert stale.status_code == 409

    navigation = admin.get("/api/v1/navigation")
    assert navigation.json() == {"items": [], "revision": 1}
    saved = admin.put(
        "/api/v1/navigation",
        json={
            "items": [{"id": str(uuid.uuid4()), "label": "About", "url": "/about"}],
            "revision": 1,
        },
    )
    assert saved.status_code == 200
    assert saved.json()["revision"] == 2
    invalid = admin.put(
        "/api/v1/navigation",
        json={
            "items": [{"id": str(uuid.uuid4()), "label": "Bad", "url": "javascript:alert(1)"}],
            "revision": 2,
        },
    )
    assert invalid.status_code == 422


def test_channel_tree_move_and_cascaded_paths(
    authenticated: Callable[[str], TestClient],
) -> None:
    admin = authenticated("admin")
    root = admin.post("/api/v1/channels", json={"name": "News", "slug": "news"})
    other = admin.post("/api/v1/channels", json={"name": "Products", "slug": "products"})
    child = admin.post(
        "/api/v1/channels",
        json={"name": "Company", "slug": "company", "parent_id": root.json()["id"]},
    )
    assert root.status_code == other.status_code == child.status_code == 201
    assert child.json()["path"] == "/news/company"

    duplicate = admin.post("/api/v1/channels", json={"name": "News 2", "slug": "news"})
    assert duplicate.status_code == 409
    disabled_parent = admin.patch(
        f"/api/v1/channels/{root.json()['id']}",
        json={"status": "disabled", "revision": 1},
    )
    assert disabled_parent.status_code == 200
    stale_channel = admin.patch(
        f"/api/v1/channels/{root.json()['id']}",
        json={"status": "enabled", "revision": 1},
    )
    assert stale_channel.status_code == 409
    rejected_child = admin.post(
        "/api/v1/channels",
        json={"name": "Hidden", "slug": "hidden", "parent_id": root.json()["id"]},
    )
    assert rejected_child.status_code == 422

    moved = admin.post(
        f"/api/v1/channels/{child.json()['id']}/move",
        json={"parent_id": other.json()["id"], "sort_order": 2, "revision": 1},
    )
    assert moved.status_code == 200
    assert moved.json()["path"] == "/products/company"
    assert moved.json()["sort_order"] == 2
    cycle = admin.post(
        f"/api/v1/channels/{child.json()['id']}/move",
        json={"parent_id": child.json()["id"], "sort_order": 0, "revision": 2},
    )
    assert cycle.status_code == 409

    not_empty = admin.delete(f"/api/v1/channels/{other.json()['id']}")
    assert not_empty.status_code == 409
    assert admin.delete(f"/api/v1/channels/{child.json()['id']}").status_code == 204
    assert admin.delete(f"/api/v1/channels/{other.json()['id']}").status_code == 204
    assert admin.get("/api/v1/channels").json()["pagination"]["total"] == 1


def test_page_crud_revision_and_shared_slug_namespace(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    channel = editor.post("/api/v1/channels", json={"name": "News", "slug": "news"}).json()
    page = editor.post(
        "/api/v1/pages",
        json={"channel_id": channel["id"], "title": "About", "slug": "about"},
    )
    assert page.status_code == 201
    assert page.json()["revision"] == 1
    page_id = page.json()["id"]

    stale = editor.patch(
        f"/api/v1/pages/{page_id}",
        json={"title": "Stale", "revision": 1},
    )
    assert stale.status_code == 200
    conflict = editor.patch(
        f"/api/v1/pages/{page_id}",
        json={"title": "Again", "revision": 1},
    )
    assert conflict.status_code == 409
    updated = editor.patch(
        f"/api/v1/pages/{page_id}",
        json={"title": "About us", "revision": 2},
    )
    assert updated.status_code == 200
    assert updated.json()["revision"] == 3

    reserved = editor.post(
        "/api/v1/pages",
        json={"channel_id": channel["id"], "title": "API", "slug": "api"},
    )
    assert reserved.status_code == 422
    duplicated = editor.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Duplicate",
            "slug": "about",
            "body_html": "<p>Body</p>",
        },
    )
    assert duplicated.status_code == 409

    listing = editor.get("/api/v1/pages", params={"q": "About", "page_size": 1})
    assert listing.status_code == 200
    assert listing.json()["pagination"]["total"] == 1
    assert editor.delete(f"/api/v1/pages/{page_id}").status_code == 204
    assert editor.get(f"/api/v1/pages/{page_id}").status_code == 404


def test_article_tags_sanitization_and_update(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    channel = editor.post("/api/v1/channels", json={"name": "News", "slug": "news"}).json()
    tag_one = editor.post("/api/v1/tags", json={"name": "News", "slug": "news-tag"}).json()
    tag_two = editor.post("/api/v1/tags", json={"name": "Guide", "slug": "guide"}).json()
    tag_conflict = editor.patch(
        f"/api/v1/tags/{tag_one['id']}",
        json={"name": "Guide", "revision": 1},
    )
    assert tag_conflict.status_code == 409
    tag_one_update = editor.patch(
        f"/api/v1/tags/{tag_one['id']}",
        json={"name": "News Updated", "revision": 1},
    )
    assert tag_one_update.status_code == 200
    tag_two_update = editor.patch(
        f"/api/v1/tags/{tag_two['id']}",
        json={"name": "Handbook", "revision": 1},
    )
    assert tag_two_update.status_code == 200
    stale_tag = editor.patch(
        f"/api/v1/tags/{tag_one['id']}",
        json={"name": "Stale", "revision": 1},
    )
    assert stale_tag.status_code == 409

    article = editor.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Welcome",
            "slug": "welcome",
            "summary": "Summary",
            "body_html": (
                "<p>Hello</p><script>alert(1)</script>"
                '<a href="https://example.com">External</a>'
                '<img src="http://tracker.example/pixel.png" alt="tracking">'
                '<img src="https://cdn.example/image.png" alt="secure">'
            ),
            "tag_ids": [tag_one["id"], tag_two["id"]],
        },
    )
    assert article.status_code == 201
    body = article.json()["body_html"]
    assert "<script" not in body
    assert "noopener noreferrer" in body
    assert "tracker.example" not in body
    assert "cdn.example" in body
    assert [tag["slug"] for tag in article.json()["tags"]] == ["news-tag", "guide"]

    first_update = editor.patch(
        f"/api/v1/articles/{article.json()['id']}",
        json={"title": "Welcome v2", "revision": 1},
    )
    assert first_update.status_code == 200
    stale = editor.patch(
        f"/api/v1/articles/{article.json()['id']}",
        json={"title": "Stale", "revision": 1},
    )
    assert stale.status_code == 409
    updated = editor.patch(
        f"/api/v1/articles/{article.json()['id']}",
        json={
            "title": "Welcome 2",
            "revision": 2,
            "tag_ids": [tag_two["id"]],
            "summary": "Updated",
        },
    )
    assert updated.status_code == 200
    assert updated.json()["revision"] == 3
    assert [tag["slug"] for tag in updated.json()["tags"]] == ["guide"]
    assert (
        editor.get("/api/v1/articles", params={"tag_id": tag_two["id"], "q": "Welcome"}).json()[
            "pagination"
        ]["total"]
        == 1
    )
    assert editor.delete(f"/api/v1/tags/{tag_two['id']}").status_code == 204
    assert editor.get(f"/api/v1/articles/{article.json()['id']}").json()["tags"] == []


def test_image_src_filter_uses_parsed_attributes(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Images", "slug": "images"},
    ).json()
    article = editor.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Image safety",
            "slug": "image-safety",
            "body_html": (
                """<img src="http://evil.example/a.png" """
                """alt="src='https://good.example/a.png'">"""
                """<img src="/\\evil.example/a.png" alt="backslash">"""
                """<img src="/%5Cevil.example/b.png" alt="encoded backslash">"""
                """<img src="/media/safe.png?x=1#fragment" alt="safe">"""
                """<img src="https://cdn.example/safe.png" alt="safe absolute">"""
            ),
        },
    )

    assert article.status_code == 201
    body = article.json()["body_html"]
    assert "evil.example" not in body
    assert 'src="/media/safe.png?x=1#fragment"' in body
    assert 'src="https://cdn.example/safe.png"' in body


def test_title_only_article_update_preserves_tag_order(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Ordered", "slug": "ordered"},
    ).json()
    first = editor.post(
        "/api/v1/tags",
        json={"name": "First", "slug": "first"},
    ).json()
    second = editor.post(
        "/api/v1/tags",
        json={"name": "Second", "slug": "second"},
    ).json()
    article = editor.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Ordered article",
            "slug": "ordered-article",
            "body_html": "<p>Body</p>",
            "tag_ids": [second["id"], first["id"]],
        },
    )
    assert article.status_code == 201
    assert [tag["slug"] for tag in article.json()["tags"]] == ["second", "first"]

    updated = editor.patch(
        f"/api/v1/articles/{article.json()['id']}",
        json={"title": "Ordered article v2", "revision": 1},
    )
    assert updated.status_code == 200
    assert [tag["slug"] for tag in updated.json()["tags"]] == ["second", "first"]


def test_richtext_whitelist_payload_matrix() -> None:
    cleaned = service.sanitize_html(
        '<p onclick="alert(1)">safe</p>'
        '<iframe src="https://evil.example"></iframe>'
        '<a href="javascript:alert(1)">bad link</a>'
        '<img src="data:image/png;base64,AAAA" onerror="alert(1)">'
        '<table><tr><td colspan="2">cell</td></tr></table>'
    )

    assert "<p>safe</p>" in cleaned
    assert "<iframe" not in cleaned
    assert "javascript:" not in cleaned
    assert "data:image" not in cleaned
    assert "onerror" not in cleaned
    assert "onclick" not in cleaned
    assert 'colspan="2"' in cleaned


def test_repository_scope_returns_not_found_for_cross_site(
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
) -> None:
    other_actor = Actor(
        site_id=seeded.other_site_id,
        session_id=uuid.uuid4(),
        membership_id=seeded.memberships["admin_b"],
        user_id=seeded.users["admin_b"],
        role="admin",
        email="admin-b@example.test",
        display_name="Admin B",
        user_created_at=datetime.now(UTC),
        expires_at=datetime.now(UTC),
        csrf_hash=b"x" * 32,
    )
    actor_a = Actor(
        site_id=seeded.site_id,
        session_id=uuid.uuid4(),
        membership_id=seeded.memberships["admin"],
        user_id=seeded.users["admin"],
        role="admin",
        email="admin@example.test",
        display_name="Admin",
        user_created_at=other_actor.user_created_at,
        expires_at=other_actor.expires_at,
        csrf_hash=b"x" * 32,
    )
    with session_factory() as db:
        channel = service.create_channel(
            db,
            other_actor,
            ChannelCreateRequest(name="B News", slug="b-news"),
            "scope-1",
        )
        page = service.create_page(
            db,
            other_actor,
            PageCreateRequest(
                channel_id=uuid.UUID(channel.id),
                title="B Page",
                slug="b-page",
            ),
            "scope-2",
        )
        tag = service.create_tag(
            db,
            other_actor,
            TagCreateRequest(name="B tag", slug="b-tag"),
            "scope-3",
        )
        article = service.create_article(
            db,
            other_actor,
            ArticleCreateRequest(
                channel_id=uuid.UUID(channel.id),
                title="B article",
                slug="b-article",
                body_html="<p>Body</p>",
                tag_ids=[uuid.UUID(tag.id)],
            ),
            "scope-4",
        )
        png_buffer = io.BytesIO()
        Image.new("RGB", (1, 1)).save(png_buffer, format="PNG")
        media = media_service.upload_media(
            db,
            other_actor,
            settings,
            filename="b.png",
            content=png_buffer.getvalue(),
            alt_text=None,
            request_id="scope-5",
        )

        operations: list[Callable[[], object]] = [
            lambda: service.get_channel(db, actor_a, uuid.UUID(channel.id)),
            lambda: service.update_channel(
                db,
                actor_a,
                uuid.UUID(channel.id),
                ChannelUpdateRequest(name="Leak", revision=1),
                "scope-6",
            ),
            lambda: service.move_channel(
                db,
                actor_a,
                uuid.UUID(channel.id),
                ChannelMoveRequest(parent_id=None, sort_order=0, revision=1),
                "scope-7",
            ),
            lambda: service.delete_channel(db, actor_a, uuid.UUID(channel.id), "scope-8"),
            lambda: service.get_page(db, actor_a, uuid.UUID(page.id)),
            lambda: service.update_page(
                db,
                actor_a,
                uuid.UUID(page.id),
                PageUpdateRequest(title="Leak", revision=1),
                "scope-9",
            ),
            lambda: service.delete_page(db, actor_a, uuid.UUID(page.id), "scope-10"),
            lambda: service.get_article(db, actor_a, uuid.UUID(article.id)),
            lambda: service.update_article(
                db,
                actor_a,
                uuid.UUID(article.id),
                ArticleUpdateRequest(title="Leak", revision=1),
                "scope-11",
            ),
            lambda: service.delete_article(db, actor_a, uuid.UUID(article.id), "scope-12"),
            lambda: media_service.get_media(db, actor_a, settings, uuid.UUID(media.id)),
            lambda: media_service.update_media(
                db,
                actor_a,
                settings,
                uuid.UUID(media.id),
                MediaUpdateRequest(alt_text="Leak", revision=1),
                "scope-13",
            ),
            lambda: media_service.delete_media(
                db, actor_a, settings, uuid.UUID(media.id), "scope-14"
            ),
        ]
        for operation in operations:
            with pytest.raises(ApiError) as exc_info:
                operation()
            assert exc_info.value.status_code == 404

        assert service.list_channels(db, actor_a, parent_id=None, page=1, page_size=100).items == []
        assert (
            service.list_pages(
                db,
                actor_a,
                channel_id=None,
                status=None,
                query=None,
                page=1,
                page_size=100,
            ).items
            == []
        )
        assert (
            service.list_articles(
                db,
                actor_a,
                channel_id=None,
                tag_id=None,
                status=None,
                query=None,
                page=1,
                page_size=100,
            ).items
            == []
        )
        assert service.list_tags(db, actor_a, query=None, page=1, page_size=100).items == []
        assert (
            media_service.list_media(
                db,
                actor_a,
                settings,
                kind=None,
                query=None,
                page=1,
                page_size=100,
            ).items
            == []
        )
