"""M4 公开读取、预览与发布产物测试。"""

from __future__ import annotations

import io
import json
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy.orm import Session, sessionmaker

from app.api.public import reset_preview_rate_limits
from app.cms.publishing import worker
from app.config import Settings, get_settings
from tests.conftest import SeedData


def _png() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (4, 4), color=(40, 120, 200)).save(buffer, format="PNG")
    return buffer.getvalue()


def _publish_current(
    admin: TestClient,
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
    *,
    key: str,
) -> dict[str, Any]:
    response = admin.post(
        "/api/v1/publishing/releases",
        headers={"Idempotency-Key": key},
        json={"note": key},
    )
    assert response.status_code == 202, response.text
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        claim = worker.claim_next_release_job(db, worker_settings, worker_id="public-worker")
        assert claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, claim, worker_settings) is True
    return cast(dict[str, Any], response.json())


def _create_published_content(
    editor: TestClient,
    author: TestClient,
    reviewer: TestClient,
    admin: TestClient,
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
) -> dict[str, Any]:
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "新闻", "slug": "news"},
    ).json()
    tag = editor.post(
        "/api/v1/tags",
        json={"name": "发布", "slug": "release"},
    ).json()
    media = editor.post(
        "/api/v1/media",
        files={"file": ("cover.png", _png(), "image/png")},
    ).json()
    assert (
        admin.put(
            "/api/v1/navigation",
            json={
                "revision": 1,
                "items": [
                    {
                        "id": str(uuid.uuid4()),
                        "label": "首页",
                        "url": "/",
                        "children": [],
                    }
                ],
            },
        ).status_code
        == 200
    )
    page = author.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "公开页面",
            "slug": "public-page",
            "seo": {
                "title": "公开页面 SEO",
                "description": "公开页面描述",
                "noindex": False,
            },
        },
    ).json()
    article = author.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "公开文章",
            "slug": "public-article",
            "summary": "公开文章摘要",
            "body_html": "<p>公开文章正文</p>",
            "cover_media_id": media["id"],
            "tag_ids": [tag["id"]],
        },
    ).json()
    draft = author.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "草稿页面",
            "slug": "draft-page",
        },
    ).json()
    for collection, item in (("pages", page), ("articles", article)):
        assert author.post(f"/api/v1/{collection}/{item['id']}/submit-review").status_code == 200
        assert reviewer.post(f"/api/v1/{collection}/{item['id']}/approve").status_code == 200
    release = _publish_current(
        admin,
        session_factory,
        settings,
        tmp_path,
        key="m4-public-release",
    )
    return {
        "channel": channel,
        "tag": tag,
        "media": media,
        "page": page,
        "article": article,
        "draft": draft,
        "release": release,
    }


def test_public_reads_only_active_release_and_sets_security_headers(
    authenticated: Callable[[str], TestClient],
    client: TestClient,
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    del seeded
    content = _create_published_content(
        authenticated("editor"),
        authenticated("author"),
        authenticated("reviewer"),
        authenticated("admin"),
        session_factory,
        settings,
        tmp_path,
    )

    site = client.get("/public/v1/site")
    assert site.status_code == 200
    assert site.headers["cache-control"] == "no-store"
    assert site.headers["referrer-policy"] == "no-referrer"
    assert site.json()["navigation"]["items"]
    assert site.json()["name"] == "CMS A"

    channels = client.get("/public/v1/channels")
    assert channels.status_code == 200
    assert channels.json()[0]["slug"] == "news"

    page = client.get("/public/v1/pages/public-page")
    assert page.status_code == 200
    assert page.headers["cache-control"] == "no-store"
    assert page.json()["seo"]["title"] == "公开页面 SEO"
    draft_response = client.get("/public/v1/pages/draft-page")
    assert draft_response.status_code == 404
    assert draft_response.headers["cache-control"] == "no-store"

    article = client.get("/public/v1/articles/public-article")
    assert article.status_code == 200
    assert article.json()["author_name"] == "Author"
    assert article.json()["cover_url"].startswith("http://testserver/media/")
    assert article.json()["tags"][0]["slug"] == "release"

    listing = client.get("/public/v1/articles?channel=news&tag=release&q=公开")
    assert listing.status_code == 200
    assert [item["slug"] for item in listing.json()["items"]] == ["public-article"]

    sitemap = client.get("/public/v1/sitemap")
    assert sitemap.status_code == 200
    assert {entry["loc"].rsplit("/", 1)[-1] for entry in sitemap.json()["entries"]} == {
        "public-page",
        "public-article",
    }
    article_entry = next(
        entry for entry in sitemap.json()["entries"] if entry["loc"].endswith("/public-article")
    )
    assert article_entry["changefreq"] == "weekly"
    assert article_entry["priority"] == 0.7

    robots = client.get("/public/v1/robots")
    assert robots.status_code == 200
    assert "Sitemap: https://" in robots.text
    assert "Disallow: /preview/" in robots.text
    assert client.get("/public/v1/redirects").json() == {"items": []}

    release_root = tmp_path / "releases"
    content_bundle = json.loads(
        (release_root / "current" / "content.json").read_text(encoding="utf-8")
    )
    assert content_bundle["release_id"] == content["release"]["id"]
    assert content_bundle["channels"][0]["slug"] == "news"
    assert len(content_bundle["items"]) == 2
    sitemap_xml = (release_root / "current" / "sitemap.xml").read_text(encoding="utf-8")
    assert "<changefreq>weekly</changefreq>" in sitemap_xml
    assert "<priority>0.7</priority>" in sitemap_xml

    editor = authenticated("editor")
    assert editor.post(f"/api/v1/pages/{content['page']['id']}/unpublish").status_code == 200
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        removal = worker.claim_next_release_job(db, worker_settings, worker_id="public-removal")
        assert removal is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, removal, worker_settings) is True
    assert client.get("/public/v1/pages/public-page").status_code == 404
    updated_sitemap = client.get("/public/v1/sitemap").json()
    assert all(not entry["loc"].endswith("/public-page") for entry in updated_sitemap["entries"])


def test_path_change_is_frozen_as_301_in_next_release(
    authenticated: Callable[[str], TestClient],
    client: TestClient,
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    author = authenticated("author")
    reviewer = authenticated("reviewer")
    admin = authenticated("admin")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "重定向", "slug": "redirects"},
    ).json()
    page = author.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "旧路径",
            "slug": "old-path",
        },
    ).json()
    assert author.post(f"/api/v1/pages/{page['id']}/submit-review").status_code == 200
    assert reviewer.post(f"/api/v1/pages/{page['id']}/approve").status_code == 200
    _publish_current(
        admin,
        session_factory,
        settings,
        tmp_path,
        key="m4-redirect-initial",
    )

    updated = author.patch(
        f"/api/v1/pages/{page['id']}",
        json={"slug": "new-path", "revision": 1},
    )
    assert updated.status_code == 200
    assert author.post(f"/api/v1/pages/{page['id']}/submit-review").status_code == 200
    assert reviewer.post(f"/api/v1/pages/{page['id']}/approve").status_code == 200
    _publish_current(
        admin,
        session_factory,
        settings,
        tmp_path,
        key="m4-redirect-updated",
    )

    redirects = client.get("/public/v1/redirects")
    assert redirects.json()["items"] == [
        {
            "from_path": "/redirects/old-path",
            "to_path": "/redirects/new-path",
            "status_code": 301,
        }
    ]
    assert client.get("/public/v1/pages/old-path").status_code == 404
    assert client.get("/public/v1/pages/new-path").status_code == 200
    artifact_redirects = json.loads(
        (tmp_path / "releases" / "current" / "redirects.json").read_text(encoding="utf-8")
    )
    assert artifact_redirects == redirects.json()["items"]


def test_preview_route_headers_binding_rate_limit_and_no_token_logging(
    authenticated: Callable[[str], TestClient],
    client: TestClient,
    app: FastAPI,
    settings: Settings,
    caplog: pytest.LogCaptureFixture,
) -> None:
    reset_preview_rate_limits()
    author = authenticated("author")
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "预览", "slug": "preview-public"},
    ).json()
    page = author.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "预览页面",
            "slug": "preview-page",
        },
    ).json()
    preview = author.post(f"/api/v1/pages/{page['id']}/preview").json()
    token = preview["token"]
    assert token not in preview["url"]

    app.dependency_overrides[get_settings] = lambda: settings.model_copy(
        update={"preview_rate_limit": 1, "preview_rate_window_seconds": 60}
    )
    response = client.get(
        f"/preview/page/{page['id']}",
        headers={"X-Preview-Token": token},
    )
    assert response.status_code == 200
    assert "noindex,nofollow" in response.text
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert response.headers["content-security-policy"].startswith("default-src 'none'")
    assert token not in caplog.text

    limited = client.get(
        f"/preview/page/{page['id']}",
        headers={"X-Preview-Token": token},
    )
    assert limited.status_code == 429

    reset_preview_rate_limits()
    wrong_resource = client.get(
        f"/preview/page/{uuid.uuid4()}",
        headers={"X-Preview-Token": token},
    )
    assert wrong_resource.status_code == 401
