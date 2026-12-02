"""内容领域错误分支与删除保护覆盖。"""

from __future__ import annotations

import uuid
from collections.abc import Callable

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.models import Article, Page
from tests.conftest import SeedData


def test_channel_filter_depth_and_cascade_branches(
    authenticated: Callable[[str], TestClient],
) -> None:
    admin = authenticated("admin")
    root = admin.post("/api/v1/channels", json={"name": "News", "slug": "news"}).json()
    child = admin.post(
        "/api/v1/channels",
        json={"name": "Local", "slug": "local", "parent_id": root["id"]},
    ).json()
    page = admin.post(
        "/api/v1/pages",
        json={"channel_id": child["id"], "title": "Local page", "slug": "local-page"},
    )
    assert page.status_code == 201
    assert (
        admin.post(
            "/api/v1/channels",
            json={"name": "Too deep", "slug": "too-deep", "parent_id": child["id"]},
        ).status_code
        == 422
    )
    invalid_parent = admin.post(
        "/api/v1/channels",
        json={"name": "Invalid", "slug": "invalid", "parent_id": "not-a-uuid"},
    )
    assert invalid_parent.status_code == 422
    missing_channel = admin.post(
        "/api/v1/pages",
        json={
            "channel_id": str(uuid.uuid4()),
            "title": "Missing channel",
            "slug": "missing-channel",
        },
    )
    assert missing_channel.status_code == 422

    filtered = admin.get("/api/v1/channels", params={"parent_id": root["id"]})
    assert filtered.status_code == 200
    assert filtered.json()["pagination"]["total"] == 1
    assert admin.get(f"/api/v1/channels/{uuid.uuid4()}").status_code == 404
    assert (
        admin.patch(
            f"/api/v1/channels/{uuid.uuid4()}",
            json={"name": "Missing", "revision": 1},
        ).status_code
        == 404
    )
    assert (
        admin.post(
            f"/api/v1/channels/{uuid.uuid4()}/move",
            json={"parent_id": None, "sort_order": 0, "revision": 1},
        ).status_code
        == 404
    )

    renamed = admin.patch(
        f"/api/v1/channels/{root['id']}",
        json={"slug": "updates", "revision": 1},
    )
    assert renamed.status_code == 200
    moved_page = admin.get(f"/api/v1/pages/{page.json()['id']}")
    assert moved_page.json()["path"] == "/updates/local/local-page"
    assert admin.delete(f"/api/v1/channels/{root['id']}").status_code == 409


def test_page_list_filters_missing_and_published_delete_protection(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    author = authenticated("author")
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Notes", "slug": "notes"},
    ).json()
    page = author.post(
        "/api/v1/pages",
        json={"channel_id": channel["id"], "title": "Author note", "slug": "author-note"},
    ).json()
    filtered = author.get(
        "/api/v1/pages",
        params={
            "channel_id": channel["id"],
            "status": "draft",
            "q": "Author",
            "page_size": 1,
        },
    )
    assert filtered.status_code == 200
    assert filtered.json()["pagination"]["total"] == 1
    assert author.get(f"/api/v1/pages/{uuid.uuid4()}").status_code == 404
    assert (
        author.patch(
            f"/api/v1/pages/{uuid.uuid4()}",
            json={"title": "Missing", "revision": 1},
        ).status_code
        == 404
    )

    with session_factory() as db:
        row = db.get(Page, (seeded.site_id, uuid.UUID(page["id"])))
        assert row is not None
        row.published_revision_id = row.current_revision_id
        db.commit()
    blocked = author.delete(f"/api/v1/pages/{page['id']}")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["details"]["reason"] == "CONTENT_PUBLISHED"


def test_article_validation_filters_and_delete_protection(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    author = authenticated("author")
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Blog", "slug": "blog"},
    ).json()
    # Authors do not have tag.manage; editor creates the tag.
    tag = editor.post("/api/v1/tags", json={"name": "Alpha", "slug": "alpha"})
    assert tag.status_code == 201
    tag_id = tag.json()["id"]

    unknown_cover = author.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Bad cover",
            "slug": "bad-cover",
            "body_html": "<p>Body</p>",
            "cover_media_id": str(uuid.uuid4()),
        },
    )
    assert unknown_cover.status_code == 422
    malformed_cover = author.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Malformed cover",
            "slug": "malformed-cover",
            "body_html": "<p>Body</p>",
            "cover_media_id": "not-a-uuid",
        },
    )
    assert malformed_cover.status_code == 422
    empty_body = author.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Empty",
            "slug": "empty-body",
            "body_html": "<script>alert(1)</script>",
        },
    )
    assert empty_body.status_code == 422
    duplicate_tags = author.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Duplicate tags",
            "slug": "duplicate-tags",
            "body_html": "<p>Body</p>",
            "tag_ids": [tag_id, tag_id],
        },
    )
    assert duplicate_tags.status_code == 422
    missing_tag = author.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Missing tag",
            "slug": "missing-tag",
            "body_html": "<p>Body</p>",
            "tag_ids": [str(uuid.uuid4())],
        },
    )
    assert missing_tag.status_code == 422

    article = author.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Filtered",
            "slug": "filtered",
            "body_html": '<p>Body</p><img src="/unknown.png">',
        },
    )
    assert article.status_code == 201
    listing = author.get(
        "/api/v1/articles",
        params={
            "channel_id": channel["id"],
            "status": "draft",
            "q": "Filtered",
            "page_size": 1,
        },
    )
    assert listing.status_code == 200
    assert listing.json()["pagination"]["total"] == 1
    assert author.get(f"/api/v1/articles/{uuid.uuid4()}").status_code == 404
    assert (
        author.patch(
            f"/api/v1/articles/{uuid.uuid4()}",
            json={"title": "Missing", "revision": 1},
        ).status_code
        == 404
    )

    with session_factory() as db:
        row = db.get(Article, (seeded.site_id, uuid.UUID(article.json()["id"])))
        assert row is not None
        row.published_revision_id = row.current_revision_id
        db.commit()
    blocked = author.delete(f"/api/v1/articles/{article.json()['id']}")
    assert blocked.status_code == 409


def test_site_navigation_tag_and_missing_resource_errors(
    authenticated: Callable[[str], TestClient],
) -> None:
    admin = authenticated("admin")
    assert (
        admin.put(
            "/api/v1/navigation",
            json={"items": [], "revision": 99},
        ).status_code
        == 409
    )
    assert admin.get("/api/v1/tags", params={"q": "none"}).json()["items"] == []
    assert (
        admin.patch(
            f"/api/v1/tags/{uuid.uuid4()}",
            json={"name": "Missing", "revision": 1},
        ).status_code
        == 404
    )
    assert admin.delete(f"/api/v1/tags/{uuid.uuid4()}").status_code == 404

    tag = admin.post("/api/v1/tags", json={"name": "Old", "slug": "old"}).json()
    updated = admin.patch(
        f"/api/v1/tags/{tag['id']}",
        json={"slug": "new", "revision": 1},
    )
    assert updated.status_code == 200
    assert updated.json()["slug"] == "new"


def test_list_pagination_boundaries_and_envelope(
    authenticated: Callable[[str], TestClient],
) -> None:
    admin = authenticated("admin")
    assert admin.get("/api/v1/tags", params={"page": 0}).status_code == 422
    assert admin.get("/api/v1/tags", params={"page_size": 101}).status_code == 422
    response = admin.get("/api/v1/tags", params={"page": 1, "page_size": 1})
    assert response.status_code == 200
    assert set(response.json()) == {"items", "pagination"}
    assert response.json()["pagination"] == {
        "page": 1,
        "page_size": 1,
        "total": 0,
        "total_pages": 0,
    }


def test_navigation_depth_and_uuid_format_are_enforced(
    authenticated: Callable[[str], TestClient],
) -> None:
    admin = authenticated("admin")
    top_id = str(uuid.uuid4())
    child_id = str(uuid.uuid4())
    valid = admin.put(
        "/api/v1/navigation",
        json={
            "items": [
                {
                    "id": top_id,
                    "label": "Resources",
                    "url": "/resources",
                    "children": [
                        {
                            "id": child_id,
                            "label": "Guides",
                            "url": "/resources/guides",
                        }
                    ],
                }
            ],
            "revision": 1,
        },
    )
    assert valid.status_code == 200
    third_level = admin.put(
        "/api/v1/navigation",
        json={
            "items": [
                {
                    "id": top_id,
                    "label": "Resources",
                    "url": "/resources",
                    "children": [
                        {
                            "id": child_id,
                            "label": "Guides",
                            "url": "/resources/guides",
                            "children": [
                                {
                                    "id": str(uuid.uuid4()),
                                    "label": "Too deep",
                                    "url": "/too-deep",
                                }
                            ],
                        }
                    ],
                }
            ],
            "revision": 2,
        },
    )
    assert third_level.status_code == 422
    invalid_id = admin.put(
        "/api/v1/navigation",
        json={
            "items": [{"id": "not-a-uuid", "label": "Bad", "url": "/bad"}],
            "revision": 2,
        },
    )
    assert invalid_id.status_code == 422
    invalid_page = admin.put(
        "/api/v1/navigation",
        json={
            "items": [
                {
                    "id": str(uuid.uuid4()),
                    "label": "Bad page",
                    "url": "/bad-page",
                    "page_id": "not-a-uuid",
                }
            ],
            "revision": 2,
        },
    )
    assert invalid_page.status_code == 422


def test_empty_uuid_strings_are_rejected_before_service_logic(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "UUID", "slug": "uuid"},
    ).json()
    page = editor.post(
        "/api/v1/pages",
        json={"channel_id": channel["id"], "title": "UUID page", "slug": "uuid-page"},
    ).json()
    assert (
        editor.patch(
            f"/api/v1/pages/{page['id']}",
            json={"channel_id": "", "revision": 1},
        ).status_code
        == 422
    )
    assert (
        editor.post(
            "/api/v1/articles",
            json={
                "channel_id": channel["id"],
                "title": "Empty cover",
                "slug": "empty-cover",
                "body_html": "<p>Body</p>",
                "cover_media_id": "",
            },
        ).status_code
        == 422
    )
