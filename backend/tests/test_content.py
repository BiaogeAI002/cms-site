"""站点、导航、频道、页面、文章和标签的集成行为。"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from datetime import UTC, datetime

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.cms.content import service
from app.schemas import ChannelCreateRequest, PageCreateRequest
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
                '<p>Hello</p><script>alert(1)</script><a href="https://example.com">External</a>'
            ),
            "tag_ids": [tag_one["id"], tag_two["id"]],
        },
    )
    assert article.status_code == 201
    body = article.json()["body_html"]
    assert "<script" not in body
    assert "noopener noreferrer" in body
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


def test_repository_scope_returns_not_found_for_cross_site(
    session_factory: sessionmaker[Session],
    seeded: SeedData,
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
                channel_id=channel.id,
                title="B Page",
                slug="b-page",
            ),
            "scope-2",
        )
        try:
            service.get_page(db, actor_a, uuid.UUID(page.id))
        except Exception as exc:
            assert getattr(exc, "status_code", None) == 404
        else:
            raise AssertionError("cross-site page should not be visible")
