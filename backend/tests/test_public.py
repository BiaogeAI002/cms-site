"""M4 公开读取、预览与发布产物测试。"""

from __future__ import annotations

import io
import json
import shutil
import uuid
from collections.abc import Callable
from pathlib import Path
from typing import Any, cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.cms.content.service import _upsert_redirect
from app.cms.publishing import worker
from app.config import Settings, get_settings
from app.models import (
    AuditLog,
    ContentPath,
    PublishSlot,
    Redirect,
    Release,
    ReleaseArtifact,
    ReleaseItem,
    SharedRateLimit,
    Site,
)
from app.schemas import RedirectView
from app.shared_runtime import clear_shared_runtime
from tests.conftest import SeedData


@pytest.fixture(autouse=True)
def _reset_public_state(session_factory: sessionmaker[Session]) -> None:
    with session_factory() as db:
        clear_shared_runtime(db)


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
    assert (
        admin.patch(
            "/api/v1/site",
            json={"home_page_id": page["id"], "revision": 1},
        ).status_code
        == 200
    )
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
    home = client.get("/public/v1/home")
    assert home.status_code == 200
    assert home.json()["path"] == "/"
    draft_response = client.get("/public/v1/pages/draft-page")
    assert draft_response.status_code == 404
    assert draft_response.headers["cache-control"] == "no-store"

    article = client.get("/public/v1/articles/public-article")
    assert article.status_code == 200
    assert article.json()["author_name"] == "Author"
    assert article.json()["cover_url"].startswith("http://testserver/media/")
    assert article.json()["tags"][0]["slug"] == "release"

    listing = client.get("/public/v1/articles?channel=%2Fnews&tag=release&q=公开")
    assert listing.status_code == 200
    assert [item["slug"] for item in listing.json()["items"]] == ["public-article"]

    sitemap = client.get("/public/v1/sitemap")
    assert sitemap.status_code == 200
    assert {entry["loc"] for entry in sitemap.json()["entries"]} == {
        sitemap.json()["site_url"] + "/",
        sitemap.json()["site_url"] + "/news/public-article",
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
    assert client.get("/public/v1/redirects").json() == {
        "items": [
            {
                "from_path": "/news/public-page",
                "to_path": "/",
                "status_code": 301,
            }
        ]
    }

    release_root = tmp_path / "releases"
    content_bundle = json.loads(
        (release_root / "current" / "content.json").read_text(encoding="utf-8")
    )
    assert content_bundle["release_id"] == content["release"]["id"]
    assert content_bundle["channels"][0]["slug"] == "news"
    assert len(content_bundle["items"]) == 2
    assert all("resource_id" not in item for item in content_bundle["items"])
    assert all("revision_id" not in item for item in content_bundle["items"])
    assert all("cover_media_id" not in item for item in content_bundle["items"])
    home_items = [item for item in content_bundle["items"] if item["path"] == "/"]
    assert home_items and home_items[0]["path"] == "/"
    manifest = json.loads((release_root / "current" / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["release_id"] == content["release"]["id"]
    assert all(
        set(item) == {"resource_type", "resource_id", "revision_id", "path"}
        for item in manifest["items"]
    )
    with session_factory() as db:
        artifact_types = set(
            db.scalars(
                select(ReleaseArtifact.artifact_type).where(
                    ReleaseArtifact.site_id == settings.site_id,
                    ReleaseArtifact.release_id == uuid.UUID(content["release"]["id"]),
                )
            ).all()
        )
    assert "page-data" in artifact_types
    assert (release_root / "current" / "page-data.json").is_file()
    assert (release_root / "current" / "news" / "public-article" / "page-data.json").is_file()
    sitemap_xml = (release_root / "current" / "sitemap.xml").read_text(encoding="utf-8")
    assert "<changefreq>weekly</changefreq>" in sitemap_xml
    assert "<priority>0.7</priority>" in sitemap_xml
    shutil.copyfile(
        release_root / "current" / "content.json",
        tmp_path / "pr25-content.json",
    )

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


def test_public_cache_database_failure_falls_back_to_active_release(
    authenticated: Callable[[str], TestClient],
    client: TestClient,
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _create_published_content(
        authenticated("editor"),
        authenticated("author"),
        authenticated("reviewer"),
        authenticated("admin"),
        session_factory,
        settings,
        tmp_path,
    )

    def unavailable(*args: object, **kwargs: object) -> object:
        del args, kwargs
        raise SQLAlchemyError("cache unavailable")

    monkeypatch.setattr("app.api.public.read_public_cache", unavailable)
    monkeypatch.setattr("app.api.public.write_public_cache", unavailable)
    response = client.get("/public/v1/site")
    assert response.status_code == 200
    assert response.json()["name"] == "CMS A"


def test_public_rate_limit_database_failure_fails_closed(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def unavailable(*args: object, **kwargs: object) -> None:
        del args, kwargs
        raise SQLAlchemyError("limit store unavailable")

    monkeypatch.setattr("app.api.public.consume_rate_limit", unavailable)
    response = client.get("/public/v1/site")
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "SERVICE_UNAVAILABLE"


def test_setting_published_page_as_home_refreshes_next_release_path(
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
        json={"name": "首页", "slug": "home"},
    ).json()
    page = author.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "后设首页",
            "slug": "home-later",
        },
    ).json()
    assert author.post(f"/api/v1/pages/{page['id']}/submit-review").status_code == 200
    assert reviewer.post(f"/api/v1/pages/{page['id']}/approve").status_code == 200
    _publish_current(
        admin,
        session_factory,
        settings,
        tmp_path,
        key="m4-home-before-selection",
    )
    assert client.get("/public/v1/home").status_code == 404

    selected = admin.patch(
        "/api/v1/site",
        json={"home_page_id": page["id"], "revision": 1},
    )
    assert selected.status_code == 200, selected.text
    assert selected.json()["home_page_id"] == page["id"]
    with session_factory() as db:
        change_audit = db.scalar(
            select(AuditLog).where(
                AuditLog.site_id == settings.site_id,
                AuditLog.action == "site.updated",
            )
        )
        assert change_audit is not None
        assert change_audit.redacted_diff["home_page_id"] is None
        assert change_audit.redacted_diff["new_home_page_id"] == page["id"]
    _publish_current(
        admin,
        session_factory,
        settings,
        tmp_path,
        key="m4-home-after-selection",
    )

    home = client.get("/public/v1/home")
    assert home.status_code == 200
    assert home.json()["title"] == "后设首页"
    assert home.json()["path"] == "/"


def test_deleting_home_then_selecting_replacement_clears_stale_pointer(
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
        json={"name": "首页替换", "slug": "replacement"},
    ).json()

    def create_page(title: str, slug: str) -> dict[str, Any]:
        page = author.post(
            "/api/v1/pages",
            json={"channel_id": channel["id"], "title": title, "slug": slug},
        ).json()
        assert author.post(f"/api/v1/pages/{page['id']}/submit-review").status_code == 200
        assert reviewer.post(f"/api/v1/pages/{page['id']}/approve").status_code == 200
        return cast(dict[str, Any], page)

    original = create_page("原首页", "original-home")
    site = admin.patch(
        "/api/v1/site",
        json={"home_page_id": original["id"], "revision": 1},
    )
    assert site.status_code == 200
    _publish_current(admin, session_factory, settings, tmp_path, key="m4-home-delete")
    assert client.get("/public/v1/home").status_code == 200

    assert editor.post(f"/api/v1/pages/{original['id']}/unpublish").status_code == 200
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        removal = worker.claim_next_release_job(db, worker_settings, worker_id="home-delete")
        assert removal is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, removal, worker_settings) is True
    assert author.delete(f"/api/v1/pages/{original['id']}").status_code == 204
    cleared_site = admin.get("/api/v1/site").json()
    assert cleared_site["home_page_id"] is None
    with session_factory() as db:
        reserved = db.scalar(
            select(ContentPath).where(
                ContentPath.site_id == settings.site_id,
                ContentPath.resource_type == "page",
                ContentPath.resource_id == uuid.UUID(original["id"]),
            )
        )
        assert reserved is not None
        assert reserved.path == "/replacement/original-home"
        site_row = db.get(Site, settings.site_id)
        clear_audit = db.scalar(
            select(AuditLog).where(
                AuditLog.site_id == settings.site_id,
                AuditLog.action == "site.home_page_cleared",
            )
        )
        assert site_row is not None
        assert site_row.revision == site.json()["revision"] + 1
        assert clear_audit is not None
        assert clear_audit.redacted_diff["home_page_id"] == original["id"]
    assert (
        author.post(
            "/api/v1/pages",
            json={
                "channel_id": channel["id"],
                "title": "不可复用原首页",
                "slug": "original-home",
            },
        ).status_code
        == 409
    )
    _publish_current(admin, session_factory, settings, tmp_path, key="m4-home-deleted")
    assert client.get("/public/v1/home").status_code == 404

    replacement = create_page("替代首页", "replacement-home")
    selected = admin.patch(
        "/api/v1/site",
        json={"home_page_id": replacement["id"], "revision": cleared_site["revision"]},
    )
    assert selected.status_code == 200, selected.text
    _publish_current(
        admin,
        session_factory,
        settings,
        tmp_path,
        key="m4-home-replacement",
    )
    home = client.get("/public/v1/home")
    assert home.status_code == 200
    assert home.json()["title"] == "替代首页"


def test_deleting_ordinary_page_preserves_reserved_path_and_redirects(
    authenticated: Callable[[str], TestClient],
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
        json={"name": "保留路径", "slug": "reserved"},
    ).json()
    page = author.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "普通页面",
            "slug": "before-rename",
        },
    ).json()
    assert author.post(f"/api/v1/pages/{page['id']}/submit-review").status_code == 200
    assert reviewer.post(f"/api/v1/pages/{page['id']}/approve").status_code == 200
    _publish_current(admin, session_factory, settings, tmp_path, key="m4-delete-initial")

    renamed = author.patch(
        f"/api/v1/pages/{page['id']}",
        json={"slug": "after-rename", "revision": 1},
    )
    assert renamed.status_code == 200
    assert author.post(f"/api/v1/pages/{page['id']}/submit-review").status_code == 200
    assert reviewer.post(f"/api/v1/pages/{page['id']}/approve").status_code == 200
    _publish_current(admin, session_factory, settings, tmp_path, key="m4-delete-renamed")
    assert editor.post(f"/api/v1/pages/{page['id']}/unpublish").status_code == 200
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        removal = worker.claim_next_release_job(db, worker_settings, worker_id="page-delete")
        assert removal is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, removal, worker_settings) is True
    assert author.delete(f"/api/v1/pages/{page['id']}").status_code == 204

    with session_factory() as db:
        registry = db.scalar(
            select(ContentPath).where(
                ContentPath.site_id == settings.site_id,
                ContentPath.resource_type == "page",
                ContentPath.resource_id == uuid.UUID(page["id"]),
            )
        )
        redirect = db.scalar(
            select(Redirect).where(
                Redirect.site_id == settings.site_id,
                Redirect.source_type == "page",
                Redirect.source_id == uuid.UUID(page["id"]),
            )
        )
        assert registry is not None
        assert registry.path == "/reserved/after-rename"
        assert redirect is not None
        assert (redirect.from_path, redirect.to_path) == (
            "/reserved/before-rename",
            "/reserved/after-rename",
        )

    duplicate = author.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "复用已删除 slug",
            "slug": "after-rename",
        },
    )
    assert duplicate.status_code == 409


def test_clearing_home_explicitly_restores_page_channel_path(
    authenticated: Callable[[str], TestClient],
    client: TestClient,
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
) -> None:
    _create_published_content(
        authenticated("editor"),
        authenticated("author"),
        authenticated("reviewer"),
        authenticated("admin"),
        session_factory,
        settings,
        tmp_path,
    )
    admin = authenticated("admin")
    cleared = admin.patch(
        "/api/v1/site",
        json={"home_page_id": None, "revision": 2},
    )
    assert cleared.status_code == 200
    assert cleared.json()["home_page_id"] is None
    _publish_current(admin, session_factory, settings, tmp_path, key="m4-home-cleared")

    assert client.get("/public/v1/home").status_code == 404
    restored = client.get("/public/v1/pages/public-page")
    assert restored.status_code == 200
    assert restored.json()["path"] == "/news/public-page"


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

    reused = author.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "复用旧路径",
            "slug": "old-path",
        },
    ).json()
    assert author.post(f"/api/v1/pages/{reused['id']}/submit-review").status_code == 200
    assert reviewer.post(f"/api/v1/pages/{reused['id']}/approve").status_code == 200
    _publish_current(
        admin,
        session_factory,
        settings,
        tmp_path,
        key="m4-redirect-reused",
    )
    assert client.get("/public/v1/redirects").json() == {"items": []}
    assert client.get("/public/v1/pages/old-path").status_code == 200


def test_public_article_sanitizes_tampered_snapshot_html(
    authenticated: Callable[[str], TestClient],
    client: TestClient,
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
) -> None:
    content = _create_published_content(
        authenticated("editor"),
        authenticated("author"),
        authenticated("reviewer"),
        authenticated("admin"),
        session_factory,
        settings,
        tmp_path,
    )
    with session_factory() as db:
        item = db.scalar(
            select(ReleaseItem).where(
                ReleaseItem.site_id == settings.site_id,
                ReleaseItem.resource_id == uuid.UUID(content["article"]["id"]),
            )
        )
        assert item is not None
        snapshot = dict(item.snapshot)
        snapshot["body_html"] = (
            "<p>安全正文</p><script>alert(1)</script>"
            '<img src="https://cms.example.test/a.png" onerror="alert(2)">'
        )
        item.snapshot = snapshot
        db.commit()

    article = client.get("/public/v1/articles/public-article")
    assert article.status_code == 200
    body = article.json()["body_html"]
    assert "<p>安全正文</p>" in body
    assert "<script" not in body
    assert "onerror" not in body


def test_preview_route_headers_binding_rate_limit_and_no_token_logging(
    authenticated: Callable[[str], TestClient],
    client: TestClient,
    app: FastAPI,
    settings: Settings,
    session_factory: sessionmaker[Session],
    caplog: pytest.LogCaptureFixture,
) -> None:
    with session_factory() as db:
        clear_shared_runtime(db)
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
        update={
            "preview_rate_limit": 1,
            "preview_rate_window_seconds": 60,
            "public_rate_limit": 1,
            "public_rate_window_seconds": 60,
            "trust_proxy_headers": True,
        }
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

    with session_factory() as db:
        clear_shared_runtime(db)
    wrong_resource = client.get(
        f"/preview/page/{uuid.uuid4()}",
        headers={"X-Preview-Token": token},
    )
    assert wrong_resource.status_code == 401

    with session_factory() as db:
        clear_shared_runtime(db)
    assert client.get("/public/v1/site").status_code == 404
    limited_public = client.get("/public/v1/channels")
    assert limited_public.status_code == 429
    with session_factory() as db:
        public_limits = db.scalars(
            select(SharedRateLimit).where(SharedRateLimit.scope == "public")
        ).all()
    assert len(public_limits) == 1
    assert public_limits[0].count == 2

    with session_factory() as db:
        clear_shared_runtime(db)
    assert (
        client.get(
            "/public/v1/site",
            headers={"X-Forwarded-For": "203.0.113.1"},
        ).status_code
        == 404
    )
    assert (
        client.get(
            "/public/v1/site",
            headers={"X-Forwarded-For": "203.0.113.2"},
        ).status_code
        == 404
    )
    assert (
        client.get(
            "/public/v1/site",
            headers={"X-Forwarded-For": "203.0.113.1"},
        ).status_code
        == 429
    )


def test_public_reads_fall_back_to_previous_active_release_during_stage(
    authenticated: Callable[[str], TestClient],
    client: TestClient,
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
) -> None:
    _create_published_content(
        authenticated("editor"),
        authenticated("author"),
        authenticated("reviewer"),
        authenticated("admin"),
        session_factory,
        settings,
        tmp_path,
    )
    candidate = (
        authenticated("admin")
        .post(
            "/api/v1/publishing/releases",
            headers={"Idempotency-Key": "m4-stage-window"},
            json={"note": "stage window"},
        )
        .json()
    )
    with session_factory() as db:
        release = db.get(Release, (settings.site_id, uuid.UUID(candidate["id"])))
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == settings.site_id,
                PublishSlot.slot_key == "default",
            )
        )
        assert release is not None and slot is not None
        release.status = "running"
        release.activation_state = "pending"
        slot.current_release_id = release.id
        db.commit()
    during_stage = client.get("/public/v1/home")
    assert during_stage.status_code == 200
    assert during_stage.json()["path"] == "/"
    assert during_stage.json()["title"] == "公开页面"


def test_sitemap_excludes_noindex_and_old_snapshot_cover_is_compatible(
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
        json={"name": "隐藏", "slug": "hidden"},
    ).json()
    hidden = author.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "隐藏页",
            "slug": "hidden-page",
            "seo": {"noindex": True},
        },
    ).json()
    article = author.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "旧快照文章",
            "slug": "legacy-cover",
            "summary": "旧快照",
            "body_html": "<p>正文</p>",
        },
    ).json()
    for collection, item in (("pages", hidden), ("articles", article)):
        assert author.post(f"/api/v1/{collection}/{item['id']}/submit-review").status_code == 200
        assert reviewer.post(f"/api/v1/{collection}/{item['id']}/approve").status_code == 200
    _publish_current(admin, session_factory, settings, tmp_path, key="m4-noindex")

    with session_factory() as db:
        item = db.scalar(
            select(ReleaseItem).where(
                ReleaseItem.site_id == settings.site_id,
                ReleaseItem.resource_id == uuid.UUID(article["id"]),
            )
        )
        assert item is not None
        snapshot = dict(item.snapshot)
        snapshot.pop("cover_url", None)
        item.snapshot = snapshot
        release = db.get(Release, (settings.site_id, item.release_id))
        assert release is not None
        manifest = dict(release.snapshot_manifest)
        legacy_site = dict(manifest["site"])
        legacy_site["channels"] = []
        manifest["site"] = legacy_site
        release.snapshot_manifest = manifest
        db.commit()
    sitemap = client.get("/public/v1/sitemap")
    assert all(not entry["loc"].endswith("/hidden-page") for entry in sitemap.json()["entries"])
    assert client.get("/public/v1/pages/hidden-page").status_code == 200
    legacy = client.get("/public/v1/articles/legacy-cover")
    assert legacy.status_code == 200
    assert legacy.json()["cover_url"] is None
    derived_channels = client.get("/public/v1/channels")
    assert derived_channels.status_code == 200
    assert derived_channels.json()[0]["path"] == "/hidden"
    legacy_listing = client.get("/public/v1/articles?channel=%2Fhidden")
    assert [item["slug"] for item in legacy_listing.json()["items"]] == ["legacy-cover"]


def test_redirect_validation_and_reverse_rename_remove_cycle(
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    with pytest.raises(ValidationError):
        RedirectView.model_validate({"from_path": "//evil", "to_path": "/safe", "status_code": 301})
    with pytest.raises(ValidationError):
        RedirectView.model_validate(
            {"from_path": "/a/../b", "to_path": "/safe", "status_code": 301}
        )

    resource_id = uuid.uuid4()
    with session_factory() as db:
        _upsert_redirect(
            db,
            seeded.site_id,
            "/alpha",
            "/beta",
            "page",
            resource_id,
        )
        _upsert_redirect(
            db,
            seeded.site_id,
            "/beta",
            "/alpha",
            "page",
            resource_id,
        )
        db.commit()
        rows = db.scalars(select(Redirect).where(Redirect.site_id == seeded.site_id)).all()
    assert [(row.from_path, row.to_path) for row in rows] == [("/beta", "/alpha")]


def test_public_content_fixture_contains_renderable_home_and_article() -> None:
    fixture = json.loads(
        (Path(__file__).parent / "fixtures" / "public" / "content.json").read_text(encoding="utf-8")
    )
    pages = [item for item in fixture["items"] if item["resource_type"] == "page"]
    articles = [item for item in fixture["items"] if item["resource_type"] == "article"]

    assert any(page["path"] == "/" for page in pages)
    assert articles[0]["path"] == "/news/release-ready"
    assert fixture["sitemap"]["entries"][0]["loc"] == "https://cms.example.test/"
