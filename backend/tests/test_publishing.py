"""M3 发布批次、预览、Worker 与回滚行为测试。"""

from __future__ import annotations

import hashlib
import json
import os
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import cast

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.cms.publishing import service as publishing_service
from app.cms.publishing import worker
from app.cms.publishing.renderer import RenderArtifact, SimpleTemplateRenderer
from app.config import Settings
from app.errors import ApiError
from app.models import (
    Article,
    IdempotencyKey,
    JobRun,
    OutboxEvent,
    Page,
    PreviewToken,
    PublishSlot,
    Release,
    ReleaseArtifact,
    ReleaseItem,
    Site,
    User,
)
from app.security.service import Actor
from tests.conftest import SeedData


class _RecordingCacheInvalidator:
    def __init__(self) -> None:
        self.releases: list[tuple[uuid.UUID, uuid.UUID]] = []

    def invalidate(self, site_id: uuid.UUID, release_id: uuid.UUID) -> None:
        self.releases.append((site_id, release_id))


def _create_approved_page(
    client: TestClient,
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    *,
    slug: str,
) -> str:
    channel = client.post(
        "/api/v1/channels",
        json={"name": slug, "slug": slug},
    ).json()
    page = client.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": f"Page {slug}",
            "slug": f"page-{slug}",
        },
    ).json()
    with session_factory() as db:
        row = db.get(Page, (seeded.site_id, uuid.UUID(page["id"])))
        assert row is not None
        row.status = "approved"
        row.approved_revision_id = row.current_revision_id
        row.approved_at = datetime.now(UTC)
        db.commit()
    return str(page["id"])


def _create_approved_article(
    client: TestClient,
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    *,
    slug: str,
) -> str:
    channel = client.post(
        "/api/v1/channels",
        json={"name": slug, "slug": slug},
    ).json()
    tag = client.post(
        "/api/v1/tags",
        json={"name": f"Tag {slug}", "slug": f"tag-{slug}"},
    ).json()
    article = client.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": f"Article {slug}",
            "slug": f"article-{slug}",
            "summary": "Published article summary",
            "body_html": "<p>Published article body</p>",
            "tag_ids": [tag["id"]],
        },
    ).json()
    with session_factory() as db:
        row = db.get(Article, (seeded.site_id, uuid.UUID(article["id"])))
        assert row is not None
        row.status = "approved"
        row.approved_revision_id = row.current_revision_id
        row.approved_at = datetime.now(UTC)
        db.commit()
    return str(article["id"])


def _create_release(
    client: TestClient,
    *,
    key: str,
    note: str | None = None,
) -> dict[str, object]:
    response = client.post(
        "/api/v1/publishing/releases",
        headers={"Idempotency-Key": key},
        json={"note": note},
    )
    assert response.status_code == 202, response.text
    return cast(dict[str, object], response.json())


def test_release_create_is_atomic_and_idempotent(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    editor = authenticated("editor")
    first_page_id = _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="release-a",
    )
    second_page_id = _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="release-b",
    )

    missing_key = editor.post("/api/v1/publishing/releases", json={})
    assert missing_key.status_code == 422

    created = _create_release(editor, key="release-key-atomic", note="Initial release")
    assert created["status"] == "queued"
    assert created["item_count"] == 2

    duplicate = _create_release(editor, key="release-key-atomic", note="Initial release")
    assert duplicate["id"] == created["id"]

    conflict = editor.post(
        "/api/v1/publishing/releases",
        headers={"Idempotency-Key": "release-key-atomic"},
        json={"note": "Different payload"},
    )
    assert conflict.status_code == 409
    assert conflict.json()["error"]["details"]["reason"] == "IDEMPOTENCY_CONFLICT"

    with session_factory() as db:
        assert db.scalar(select(func.count()).select_from(Release)) == 1
        assert db.scalar(select(func.count()).select_from(ReleaseItem)) == 2
        assert db.scalar(select(func.count()).select_from(JobRun)) == 1
        assert db.scalar(select(func.count()).select_from(OutboxEvent)) == 1
        release = db.get(Release, (seeded.site_id, uuid.UUID(str(created["id"]))))
        assert release is not None
        items = db.scalars(
            select(ReleaseItem)
            .where(ReleaseItem.site_id == seeded.site_id)
            .order_by(ReleaseItem.resource_id)
        ).all()
        assert {str(item.resource_id) for item in items} == {
            first_page_id,
            second_page_id,
        }
        assert all(item.snapshot["revision_id"] == str(item.revision_id) for item in items)


def test_release_list_get_and_rollback_target_validation(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    editor = authenticated("editor")
    _create_approved_page(editor, session_factory, seeded, slug="release-list")
    created = _create_release(editor, key="release-key-list", note="Listed")

    listed = editor.get("/api/v1/publishing/releases?status=queued")
    assert listed.status_code == 200
    assert [item["id"] for item in listed.json()["items"]] == [created["id"]]
    fetched = editor.get(f"/api/v1/publishing/releases/{created['id']}")
    assert fetched.status_code == 200
    assert fetched.json()["note"] == "Listed"

    not_succeeded = editor.post(
        "/api/v1/publishing/rollback",
        headers={"Idempotency-Key": "rollback-key-not-succeeded"},
        json={"target_release_id": created["id"]},
    )
    assert not_succeeded.status_code == 412
    assert not_succeeded.json()["error"]["details"]["reason"] == "TARGET_RELEASE_NOT_SUCCEEDED"

    missing = editor.post(
        "/api/v1/publishing/rollback",
        headers={"Idempotency-Key": "rollback-key-missing"},
        json={"target_release_id": str(uuid.uuid4())},
    )
    assert missing.status_code == 404


def test_release_worker_activates_once_and_switches_current_pointer(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    page_id = _create_approved_page(editor, session_factory, seeded, slug="worker-page")
    created = _create_release(editor, key="release-key-worker")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    cache = _RecordingCacheInvalidator()

    with session_factory() as db:
        claim = worker.claim_next_release_job(
            db,
            worker_settings,
            worker_id="worker-a",
        )
        assert claim is not None
        assert claim.release_id == uuid.UUID(str(created["id"]))
        assert claim.generation == 1

    with session_factory() as db:
        assert (
            worker.process_claimed_release(
                db,
                claim,
                worker_settings,
                renderer=SimpleTemplateRenderer(),
                cache_invalidator=cache,
            )
            is True
        )
    assert cache.releases == [(seeded.site_id, claim.release_id)]

    with session_factory() as db:
        release = db.get(Release, (seeded.site_id, claim.release_id))
        assert release is not None
        assert release.status == "succeeded"
        assert release.activation_state == "active"
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == seeded.site_id,
                PublishSlot.slot_key == "default",
            )
        )
        assert slot is not None
        assert slot.current_release_id == release.id
        assert slot.version == 2
        artifact_rows = db.scalars(
            select(ReleaseArtifact).where(
                ReleaseArtifact.site_id == seeded.site_id,
                ReleaseArtifact.release_id == release.id,
            )
        ).all()
        assert len(artifact_rows) >= 5
        page = db.get(Page, (seeded.site_id, uuid.UUID(page_id)))
        assert page is not None
        assert page.status == "published"
        assert page.published_revision_id == page.current_revision_id

    current = worker_settings.release_root / "current"
    assert current.is_symlink()
    assert release.artifact_root is not None
    assert current.resolve() == (worker_settings.release_root / release.artifact_root).resolve()
    assert (current / "worker-page" / "page-worker-page" / "index.html").is_file()
    for artifact_row in artifact_rows:
        stored = worker_settings.release_root / release.artifact_root / artifact_row.url_path
        assert stored.is_file()
        assert hashlib.sha256(stored.read_bytes()).digest() == artifact_row.sha256
        assert stored.stat().st_size == artifact_row.size_bytes

    with session_factory() as db:
        assert worker.process_claimed_release(db, claim, worker_settings) is False
        artifact_count = db.scalar(select(func.count()).select_from(ReleaseArtifact))
        assert artifact_count is not None
        assert artifact_count >= 5
        replayed_job = db.get(JobRun, (seeded.site_id, claim.job_id))
        replayed_release = db.get(Release, (seeded.site_id, claim.release_id))
        assert replayed_job is not None and replayed_job.status == "succeeded"
        assert replayed_release is not None and replayed_release.status == "succeeded"


def test_pointer_failure_stays_unknown_until_reconciled(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    editor = authenticated("editor")
    page_id = _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="pointer-reconcile",
    )
    created = _create_release(editor, key="release-key-pointer-reconcile")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert claim is not None

    def fail_symlink(*args: object, **kwargs: object) -> None:
        del args, kwargs
        raise OSError("pointer unavailable")

    with monkeypatch.context() as patch:
        patch.setattr(os, "symlink", fail_symlink)
        with session_factory() as db:
            assert worker.process_claimed_release(db, claim, worker_settings) is False

    with session_factory() as db:
        release = db.get(Release, (seeded.site_id, uuid.UUID(str(created["id"]))))
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == seeded.site_id,
                PublishSlot.slot_key == "default",
            )
        )
        assert release is not None
        assert release.status == "running"
        assert release.activation_state == "unknown"
        assert slot is not None and slot.current_release_id == release.id
        page = db.get(Page, (seeded.site_id, uuid.UUID(page_id)))
        assert page is not None and page.status == "approved"

    assert not (worker_settings.release_root / "current").exists()
    with session_factory() as db:
        assert worker.reconcile_unknown_activations(db, worker_settings) == 1

    with session_factory() as db:
        release = db.get(Release, (seeded.site_id, uuid.UUID(str(created["id"]))))
        job = db.get(JobRun, (seeded.site_id, claim.job_id))
        page = db.get(Page, (seeded.site_id, uuid.UUID(page_id)))
        assert release is not None
        assert release.status == "succeeded"
        assert release.activation_state == "active"
        assert job is not None and job.status == "succeeded"
        assert page is not None and page.status == "published"
    assert (worker_settings.release_root / "current").is_symlink()


def test_active_commit_failure_reconciles_after_pointer_switch(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    editor = authenticated("editor")
    page_id = _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="active-reconcile",
    )
    created = _create_release(editor, key="release-key-active-reconcile")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert claim is not None

    def fail_active_commit(
        db: Session,
        site_id: uuid.UUID,
        release: Release,
        finished: datetime,
    ) -> None:
        del db, site_id, release, finished
        raise RuntimeError("active update failed")

    with monkeypatch.context() as patch:
        patch.setattr(worker, "_publish_content", fail_active_commit)
        with session_factory() as db:
            assert worker.process_claimed_release(db, claim, worker_settings) is False

    with session_factory() as db:
        release = db.get(Release, (seeded.site_id, uuid.UUID(str(created["id"]))))
        assert release is not None
        assert release.status == "running"
        assert release.activation_state == "unknown"
    assert (worker_settings.release_root / "current").is_symlink()

    with session_factory() as db:
        assert worker.reconcile_unknown_activations(db, worker_settings) == 1
    with session_factory() as db:
        release = db.get(Release, (seeded.site_id, uuid.UUID(str(created["id"]))))
        page = db.get(Page, (seeded.site_id, uuid.UUID(page_id)))
        assert release is not None and release.status == "succeeded"
        assert release.activation_state == "active"
        assert page is not None and page.status == "published"


def test_unrecoverable_unknown_activation_restores_previous_slot(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    editor = authenticated("editor")
    first_page_id = _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="reconcile-slot-first",
    )
    first = _create_release(editor, key="reconcile-slot-first")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        first_claim = worker.claim_next_release_job(
            db,
            worker_settings,
            worker_id="worker-first",
        )
        assert first_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, first_claim, worker_settings) is True

    _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="reconcile-slot-unknown",
    )
    _create_release(editor, key="reconcile-slot-unknown")
    with session_factory() as db:
        unknown_claim = worker.claim_next_release_job(
            db,
            worker_settings,
            worker_id="worker-unknown",
        )
        assert unknown_claim is not None

    original_verify = worker._verify_files
    verify_calls = 0

    def fail_confirmation(
        root: Path,
        artifacts: list[tuple[str, bytes, int]],
    ) -> None:
        nonlocal verify_calls
        verify_calls += 1
        if verify_calls == 2:
            raise ValueError("confirm verification failed")
        original_verify(root, artifacts)

    with monkeypatch.context() as patch:
        patch.setattr(worker, "_verify_files", fail_confirmation)
        with session_factory() as db:
            assert worker.process_claimed_release(db, unknown_claim, worker_settings) is False

    with session_factory() as db:
        release = db.get(Release, (seeded.site_id, unknown_claim.release_id))
        assert release is not None and release.activation_state == "unknown"
        assert release.artifact_root is not None
        artifact = db.scalar(
            select(ReleaseArtifact).where(
                ReleaseArtifact.site_id == seeded.site_id,
                ReleaseArtifact.release_id == release.id,
            )
        )
        assert artifact is not None
        (worker_settings.release_root / release.artifact_root / artifact.url_path).unlink()

    with session_factory() as db:
        worker.reconcile_unknown_activations(db, worker_settings)
    with session_factory() as db:
        release = db.get(Release, (seeded.site_id, unknown_claim.release_id))
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == seeded.site_id,
                PublishSlot.slot_key == "default",
            )
        )
        first_page = db.get(Page, (seeded.site_id, uuid.UUID(first_page_id)))
        assert release is not None and release.activation_state == "failed"
        assert slot is not None and slot.current_release_id == uuid.UUID(str(first["id"]))
        assert first_page is not None and first_page.status == "published"


def test_article_release_freezes_tags_body_and_renders_artifact(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    article_id = _create_approved_article(
        editor,
        session_factory,
        seeded,
        slug="published-article",
    )
    created = _create_release(editor, key="release-key-article")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, claim, worker_settings) is True

    with session_factory() as db:
        release = db.get(Release, (seeded.site_id, uuid.UUID(str(created["id"]))))
        assert release is not None
        item = db.scalar(
            select(ReleaseItem).where(
                ReleaseItem.site_id == seeded.site_id,
                ReleaseItem.release_id == release.id,
            )
        )
        assert item is not None
        assert item.resource_id == uuid.UUID(article_id)
        assert item.snapshot["body_html"] == "<p>Published article body</p>"
        assert item.snapshot["tags"] == [
            {
                "id": item.snapshot["tags"][0]["id"],
                "name": "Tag published-article",
                "slug": "tag-published-article",
            }
        ]
        article = db.get(Article, (seeded.site_id, uuid.UUID(article_id)))
        assert article is not None
        assert article.status == "published"

    html = (
        worker_settings.release_root
        / "current"
        / "published-article"
        / "article-published-article"
        / "index.html"
    ).read_text(encoding="utf-8")
    assert "Published article body" in html
    assert "Article published-article" in html


def test_simple_renderer_covers_all_builtin_block_types() -> None:
    blocks = [
        {
            "type": "hero_banner",
            "config": {
                "title": "Hero",
                "subtitle": "Subtitle",
                "image_url": "/media/hero.png",
                "image_alt": "Hero alt",
                "cta_label": "Start",
                "cta_href": "/start",
            },
        },
        {
            "type": "rich_text",
            "config": {
                "blocks": [
                    {"kind": "heading", "text": "Heading"},
                    {"kind": "paragraph", "text": "Paragraph"},
                    {"kind": "list_item", "text": "List item"},
                    {"kind": "ignored", "text": "Fallback paragraph"},
                    "ignored",
                ]
            },
        },
        {
            "type": "image",
            "config": {
                "src": "/media/image.png",
                "alt": "Image alt",
                "caption": "Caption",
                "href": "/image-target",
            },
        },
        {
            "type": "list",
            "config": {"title": "Latest", "empty_text": "No articles"},
        },
        {
            "type": "navigation",
            "config": {
                "brand": "CMS",
                "items": [
                    {"label": "Home", "href": "/"},
                    "ignored",
                ],
            },
        },
        {
            "type": "footer",
            "config": {
                "copyright": "Copyright",
                "links": [
                    {"label": "Privacy", "href": "/privacy"},
                    "ignored",
                ],
            },
        },
        {"type": "unknown", "config": {}},
        "ignored",
    ]
    renderer = SimpleTemplateRenderer()
    artifacts = renderer.render(
        release_id="release-1",
        site={
            "domain": "cms.example.test",
            "seo_defaults": {"default_description": "Default description"},
        },
        items=[
            {
                "resource_type": "page",
                "resource_id": str(uuid.uuid4()),
                "revision_id": str(uuid.uuid4()),
                "path": "/home",
                "snapshot": {
                    "resource_type": "page",
                    "title": "Home",
                    "path": "/home",
                    "blocks": blocks,
                    "seo": {"noindex": False},
                    "updated_at": "2026-12-02T00:00:00+00:00",
                },
            }
        ],
    )
    by_type = {artifact.artifact_type: artifact for artifact in artifacts}
    home = by_type["html"].content.decode("utf-8")
    assert 'data-block="hero_banner"' in home
    assert '<a href="/start">Start</a>' in home
    assert 'data-block="rich_text"' in home
    assert "<ul><li>List item</li></ul>" in home
    assert '<a href="/image-target">' in home
    assert 'data-block="list"' in home
    assert 'data-block="navigation"' in home
    assert 'data-block="footer"' in home
    assert 'data-block="unknown"' not in home
    assert "<loc>https://cms.example.test/home</loc>" in by_type["sitemap"].content.decode("utf-8")
    assert "Disallow: /preview/" in by_type["robots"].content.decode("utf-8")
    assert by_type["redirects"].content == b"[]"
    assert '"release_id": "release-1"' in by_type["manifest"].content.decode("utf-8")


def test_static_renderer_sanitizes_tampered_article_snapshots() -> None:
    artifacts = SimpleTemplateRenderer().render(
        release_id="release-xss",
        site={"domain": "cms.example.test"},
        items=[
            {
                "resource_type": "article",
                "resource_id": str(uuid.uuid4()),
                "revision_id": str(uuid.uuid4()),
                "path": "/news/xss",
                "snapshot": {
                    "resource_type": "article",
                    "resource_id": str(uuid.uuid4()),
                    "revision_id": str(uuid.uuid4()),
                    "revision_number": 1,
                    "channel_id": str(uuid.uuid4()),
                    "title": "XSS",
                    "slug": "xss",
                    "path": "/news/xss",
                    "summary": "safe",
                    "body_html": (
                        "<p>safe</p><script>alert(1)</script>"
                        '<img src="https://cms.example.test/a.png" onerror="alert(2)">'
                    ),
                    "cover_url": None,
                    "author_name": "Author",
                    "seo": {"noindex": False},
                    "tags": [
                        {
                            "id": str(uuid.uuid4()),
                            "name": "Tag",
                            "slug": "tag",
                        }
                    ],
                    "published_at": "2026-12-02T00:00:00+00:00",
                    "updated_at": "2026-12-02T00:00:00+00:00",
                },
            }
        ],
    )
    by_type = {artifact.artifact_type: artifact for artifact in artifacts}
    static_html = by_type["html"].content.decode("utf-8")
    page_data = json.loads(by_type["page-data"].content)
    content = json.loads(by_type["content"].content)
    assert "<p>safe</p>" in static_html
    assert "<script" not in static_html
    assert "onerror" not in static_html
    assert "<script" not in page_data["article"]["bodyHtml"]
    assert "onerror" not in page_data["article"]["bodyHtml"]
    assert "<script" not in content["items"][0]["body_html"]
    assert "onerror" not in content["items"][0]["body_html"]
    assert "id" not in content["items"][0]["tags"][0]


def test_static_renderer_registers_page_data_with_list_and_channel_data() -> None:
    channel_id = str(uuid.uuid4())
    artifacts = SimpleTemplateRenderer().render(
        release_id="release-page-data",
        site={
            "domain": "cms.example.test",
            "channels": [
                {
                    "id": channel_id,
                    "name": "News",
                    "slug": "news",
                    "path": "/news",
                    "description": "Updates",
                    "children": [],
                }
            ],
        },
        items=[
            {
                "resource_type": "page",
                "resource_id": str(uuid.uuid4()),
                "revision_id": str(uuid.uuid4()),
                "path": "/",
                "snapshot": {
                    "resource_type": "page",
                    "title": "Home",
                    "slug": "home",
                    "path": "/",
                    "blocks": [
                        {
                            "id": "latest",
                            "type": "list",
                            "schema_version": "1.0",
                            "config": {"title": "Latest", "empty_text": "None"},
                            "slots": {},
                        }
                    ],
                    "seo": {"noindex": False},
                    "published_at": "2026-12-02T00:00:00+00:00",
                    "updated_at": "2026-12-02T00:00:00+00:00",
                },
            },
            {
                "resource_type": "article",
                "resource_id": str(uuid.uuid4()),
                "revision_id": str(uuid.uuid4()),
                "path": "/news/latest",
                "snapshot": {
                    "resource_type": "article",
                    "title": "Latest",
                    "slug": "latest",
                    "path": "/news/latest",
                    "channel_id": channel_id,
                    "summary": "Summary",
                    "body_html": "<p>Body</p>",
                    "cover_url": None,
                    "author_name": "Author",
                    "seo": {"noindex": False},
                    "tags": [],
                    "published_at": "2026-12-02T00:00:00+00:00",
                    "updated_at": "2026-12-02T00:00:00+00:00",
                },
            },
        ],
    )
    by_path = {artifact.url_path: artifact for artifact in artifacts}
    home_data = json.loads(by_path["page-data.json"].content)
    channel_data = json.loads(by_path["news/page-data.json"].content)
    assert home_data["data"]["latest"]["items"] == [
        {"title": "Latest", "description": "Summary", "href": "/news/latest"}
    ]
    assert channel_data["kind"] == "channel"
    assert channel_data["channel"]["path"] == "/news"
    assert channel_data["articles"][0]["path"] == "/news/latest"


class _FailingRenderer:
    def render(
        self,
        *,
        release_id: str,
        site: dict[str, object],
        items: list[dict[str, object]],
    ) -> list[RenderArtifact]:
        del release_id, site, items
        raise RuntimeError("render failed")


def test_worker_rejects_artifact_paths_outside_release_root(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        worker._write_artifacts(
            tmp_path,
            [
                RenderArtifact(
                    url_path="../escaped.html",
                    artifact_type="html",
                    content=b"unsafe",
                )
            ],
        )
    assert not (tmp_path.parent / "escaped.html").exists()


def test_release_worker_failure_preserves_online_release(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    _create_approved_page(editor, session_factory, seeded, slug="failure-page")
    first = _create_release(editor, key="release-key-success")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})

    with session_factory() as db:
        first_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert first_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, first_claim, worker_settings) is True

    second = _create_release(editor, key="release-key-failure")
    with session_factory() as db:
        failing_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-b")
        assert failing_claim is not None
        assert failing_claim.release_id == uuid.UUID(str(second["id"]))
    with session_factory() as db:
        assert (
            worker.process_claimed_release(
                db,
                failing_claim,
                worker_settings,
                renderer=_FailingRenderer(),
            )
            is False
        )

    with session_factory() as db:
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == seeded.site_id,
                PublishSlot.slot_key == "default",
            )
        )
        assert slot is not None
        assert slot.current_release_id == uuid.UUID(str(first["id"]))
        failed = db.get(Release, (seeded.site_id, failing_claim.release_id))
        assert failed is not None
        assert failed.status == "failed"
        assert failed.activation_state == "failed"
        assert "render failed" in (failed.error or "")
        failed_event = db.scalar(
            select(OutboxEvent).where(
                OutboxEvent.site_id == seeded.site_id,
                OutboxEvent.aggregate_id == failing_claim.release_id,
            )
        )
        assert failed_event is not None and failed_event.status == "failed"


def test_release_idempotency_key_expires_after_twenty_four_hours(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    editor = authenticated("editor")
    _create_approved_page(editor, session_factory, seeded, slug="expiry-page")
    first = _create_release(editor, key="release-key-expiry", note="First")
    with session_factory() as db:
        key_row = db.scalar(
            select(IdempotencyKey).where(
                IdempotencyKey.site_id == seeded.site_id,
                IdempotencyKey.idempotency_key == "release-key-expiry",
            )
        )
        assert key_row is not None
        key_row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        db.commit()

    second = _create_release(editor, key="release-key-expiry", note="First")
    assert second["id"] != first["id"]
    with session_factory() as db:
        assert db.scalar(select(func.count()).select_from(Release)) == 2


def test_concurrent_release_loses_slot_cas_without_replacing_current(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    _create_approved_page(editor, session_factory, seeded, slug="cas-page")
    first = _create_release(editor, key="release-key-cas-first")
    second = _create_release(editor, key="release-key-cas-second")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})

    claims: list[worker.ReleaseJobClaim] = []
    for worker_id in ("worker-a", "worker-b"):
        with session_factory() as db:
            claim = worker.claim_next_release_job(
                db,
                worker_settings,
                worker_id=worker_id,
            )
            assert claim is not None
            claims.append(claim)

    with session_factory() as db:
        assert worker.process_claimed_release(db, claims[0], worker_settings) is True
        assert worker.process_claimed_release(db, claims[1], worker_settings) is False

    with session_factory() as db:
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == seeded.site_id,
                PublishSlot.slot_key == "default",
            )
        )
        assert slot is not None
        assert slot.current_release_id == uuid.UUID(str(first["id"]))
        stale = db.get(Release, (seeded.site_id, uuid.UUID(str(second["id"]))))
        assert stale is not None
        assert stale.status == "failed"
        assert stale.activation_state == "failed"


def test_expired_worker_lease_is_recovered_for_a_new_generation(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    _create_approved_page(editor, session_factory, seeded, slug="lease-page")
    created = _create_release(editor, key="release-key-lease")
    worker_settings = settings.model_copy(
        update={
            "release_root": tmp_path / "releases",
            "release_lease_seconds": 10,
        }
    )
    started = datetime.now(UTC)
    with session_factory() as db:
        first = worker.claim_next_release_job(
            db,
            worker_settings,
            worker_id="worker-a",
            now=started,
        )
        assert first is not None
        assert first.generation == 1

    with session_factory() as db:
        assert (
            worker.recover_expired_release_jobs(
                db,
                now=started + timedelta(seconds=11),
            )
            == 1
        )
    with session_factory() as db:
        recovered = worker.claim_next_release_job(
            db,
            worker_settings,
            worker_id="worker-b",
            now=started + timedelta(seconds=12),
        )
        assert recovered is not None
        assert recovered.release_id == uuid.UUID(str(created["id"]))
        assert recovered.generation == 2
        assert recovered.attempt == 2
        job = db.get(JobRun, (seeded.site_id, recovered.job_id))
        assert job is not None
        assert job.status == "running"
        assert job.lease_owner == "worker-b"


def test_page_preview_is_hashed_isolated_noindex_and_revoked_on_edit(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Preview", "slug": "preview-channel"},
    ).json()
    page = editor.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "Preview page",
            "slug": "preview-page",
        },
    ).json()

    response = editor.post(f"/api/v1/pages/{page['id']}/preview")
    assert response.status_code == 201, response.text
    preview = response.json()
    token = preview["token"]
    assert preview["resource_type"] == "page"
    assert preview["resource_id"] == page["id"]

    with session_factory() as db:
        row = db.scalar(
            select(PreviewToken).where(
                PreviewToken.site_id == seeded.site_id,
                PreviewToken.resource_id == uuid.UUID(page["id"]),
            )
        )
        assert row is not None
        assert row.token_hash != token.encode("utf-8")
        page_row = db.get(Page, (seeded.site_id, uuid.UUID(page["id"])))
        assert page_row is not None
        assert row.resource_revision_id == page_row.current_revision_id
        assert row.revision_number == page_row.revision
        html = publishing_service.resolve_preview_html(db, settings, token)
    assert b"<title>Preview: Preview page</title>" in html
    assert b'content="noindex,nofollow"' in html

    _create_release(editor, key="release-key-preview-draft")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        release_claim = worker.claim_next_release_job(
            db, worker_settings, worker_id="preview-worker"
        )
        assert release_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, release_claim, worker_settings) is True
    sitemap = (worker_settings.release_root / "current" / "sitemap.xml").read_text(encoding="utf-8")
    assert "page-preview-page" not in sitemap

    tampered = token[:-1] + ("A" if token[-1] != "A" else "B")
    with session_factory() as db, pytest.raises(ApiError) as invalid:
        publishing_service.resolve_preview_html(db, settings, tampered)
    assert invalid.value.status_code == 401

    updated = editor.patch(
        f"/api/v1/pages/{page['id']}",
        json={"title": "Edited preview", "revision": 1},
    )
    assert updated.status_code == 200, updated.text
    with session_factory() as db, pytest.raises(ApiError) as revoked:
        publishing_service.resolve_preview_html(db, settings, token)
    assert revoked.value.status_code == 401


def test_preview_expiry_and_cross_site_signature_are_rejected(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Preview expiry", "slug": "preview-expiry"},
    ).json()
    page = editor.post(
        "/api/v1/pages",
        json={
            "channel_id": channel["id"],
            "title": "Expiring page",
            "slug": "expiring-page",
        },
    ).json()
    token = editor.post(f"/api/v1/pages/{page['id']}/preview").json()["token"]

    other_site_settings = settings.model_copy(update={"site_id": seeded.other_site_id})
    with session_factory() as db, pytest.raises(ApiError):
        publishing_service.resolve_preview_html(db, other_site_settings, token)

    with session_factory() as db:
        row = db.scalar(
            select(PreviewToken).where(
                PreviewToken.site_id == seeded.site_id,
                PreviewToken.resource_id == uuid.UUID(page["id"]),
            )
        )
        assert row is not None
        row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        db.commit()
    with session_factory() as db, pytest.raises(ApiError) as expired:
        publishing_service.resolve_preview_html(db, settings, token)
    assert expired.value.status_code == 401


@pytest.mark.parametrize(
    "token",
    [
        "",
        "not-a-token",
        "!!!!.!!!!",
        "eyJ2YWx1ZSI=.%%%",
    ],
)
def test_malformed_preview_tokens_are_rejected(
    session_factory: sessionmaker[Session],
    settings: Settings,
    token: str,
) -> None:
    with session_factory() as db, pytest.raises(ApiError) as invalid:
        publishing_service.resolve_preview_html(db, settings, token)
    assert invalid.value.status_code == 401


def test_article_preview_renders_current_revision(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    settings: Settings,
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Article preview", "slug": "article-preview"},
    ).json()
    article = editor.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Preview article",
            "slug": "preview-article",
            "summary": "Summary",
            "body_html": "<p>Private draft body</p>",
        },
    ).json()
    response = editor.post(f"/api/v1/articles/{article['id']}/preview")
    assert response.status_code == 201, response.text
    token = response.json()["token"]
    with session_factory() as db:
        html = publishing_service.resolve_preview_html(db, settings, token)
    assert b"Private draft body" in html
    assert b'content="noindex,nofollow"' in html


def test_unpublish_queues_release_with_frozen_item_manifest(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    removed_page_id = _create_approved_page(
        editor, session_factory, seeded, slug="unpublish-remove"
    )
    kept_page_id = _create_approved_page(editor, session_factory, seeded, slug="unpublish-keep")
    _create_release(editor, key="release-key-unpublish-first")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, claim, worker_settings) is True

    response = editor.post(
        f"/api/v1/pages/{removed_page_id}/unpublish",
        json={"comment": "Retire page"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "offline"

    with session_factory() as db:
        queued = db.scalar(
            select(Release).where(
                Release.site_id == seeded.site_id,
                Release.trigger == "unpublish",
                Release.status == "queued",
            )
        )
        assert queued is not None
        assert queued.item_count == 1
        assert queued.snapshot_manifest["items"] == [
            {
                "resource_type": "page",
                "resource_id": kept_page_id,
                "revision_id": queued.snapshot_manifest["items"][0]["revision_id"],
                "path": "/unpublish-keep/page-unpublish-keep",
            }
        ]
        items = db.scalars(
            select(ReleaseItem).where(
                ReleaseItem.site_id == seeded.site_id,
                ReleaseItem.release_id == queued.id,
            )
        ).all()
        assert {str(item.resource_id) for item in items} == {kept_page_id}

    duplicate = editor.post(
        f"/api/v1/pages/{removed_page_id}/unpublish",
        json={"comment": "Retire again"},
    )
    assert duplicate.status_code == 409

    queue_claim: worker.ReleaseJobClaim | None = None
    with session_factory() as db:
        queue_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-b")
        assert queue_claim is not None
        assert queue_claim.release_id == queued.id
    with session_factory() as db:
        assert worker.process_claimed_release(db, queue_claim, worker_settings) is True
    with session_factory() as db:
        removed = db.get(Page, (seeded.site_id, uuid.UUID(removed_page_id)))
        kept = db.get(Page, (seeded.site_id, uuid.UUID(kept_page_id)))
        assert removed is not None and removed.status == "offline"
        assert kept is not None and kept.status == "published"
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == seeded.site_id,
                PublishSlot.slot_key == "default",
            )
        )
        assert slot is not None
        assert slot.current_release_id == queued.id
    sitemap = (worker_settings.release_root / "current" / "sitemap.xml").read_text(encoding="utf-8")
    assert "page-unpublish-remove" not in sitemap
    assert "page-unpublish-keep" in sitemap


def test_failed_unpublish_and_concurrent_manual_release_cannot_revive_offline_page(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    removed_page_id = _create_approved_page(editor, session_factory, seeded, slug="offline-remove")
    kept_page_id = _create_approved_page(editor, session_factory, seeded, slug="offline-keep")
    _create_release(editor, key="release-key-offline-first")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, claim, worker_settings) is True

    unpublish = editor.post(f"/api/v1/pages/{removed_page_id}/unpublish")
    assert unpublish.status_code == 200
    manual = _create_release(editor, key="release-key-offline-manual")
    with session_factory() as db:
        manual_item_ids = set(
            db.scalars(
                select(ReleaseItem.resource_id).where(
                    ReleaseItem.site_id == seeded.site_id,
                    ReleaseItem.release_id == uuid.UUID(str(manual["id"])),
                )
            ).all()
        )
        assert manual_item_ids == {uuid.UUID(kept_page_id)}

    with session_factory() as db:
        unpublish_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-b")
        assert unpublish_claim is not None
    with session_factory() as db:
        assert (
            worker.process_claimed_release(
                db,
                unpublish_claim,
                worker_settings,
                renderer=_FailingRenderer(),
            )
            is False
        )
    with session_factory() as db:
        manual_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-c")
        assert manual_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, manual_claim, worker_settings) is True

    with session_factory() as db:
        removed = db.get(Page, (seeded.site_id, uuid.UUID(removed_page_id)))
        kept = db.get(Page, (seeded.site_id, uuid.UUID(kept_page_id)))
        assert removed is not None and removed.status == "offline"
        assert kept is not None and kept.status == "published"
    sitemap = (worker_settings.release_root / "current" / "sitemap.xml").read_text(encoding="utf-8")
    assert "page-offline-remove" not in sitemap
    assert "page-offline-keep" in sitemap


def test_inflight_manual_release_fails_after_page_unpublished(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    page_id = _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="inflight-offline",
    )
    _create_release(editor, key="release-key-inflight-initial")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        initial_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert initial_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, initial_claim, worker_settings) is True

    manual = _create_release(editor, key="release-key-inflight-manual")
    with session_factory() as db:
        manual_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-b")
        assert manual_claim is not None
        assert manual_claim.release_id == uuid.UUID(str(manual["id"]))
    unpublished = editor.post(f"/api/v1/pages/{page_id}/unpublish")
    assert unpublished.status_code == 200
    with session_factory() as db:
        assert worker.process_claimed_release(db, manual_claim, worker_settings) is False
    with session_factory() as db:
        failed = db.get(Release, (seeded.site_id, manual_claim.release_id))
        assert failed is not None and failed.status == "failed"

    with session_factory() as db:
        unpublish_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-c")
        assert unpublish_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, unpublish_claim, worker_settings) is True
    sitemap = (worker_settings.release_root / "current" / "sitemap.xml").read_text(encoding="utf-8")
    assert "page-inflight-offline" not in sitemap
    with session_factory() as db:
        page = db.get(Page, (seeded.site_id, uuid.UUID(page_id)))
        assert page is not None and page.status == "offline"


def test_rollback_restores_target_snapshot_and_marks_extra_content_offline(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    first_page_id = _create_approved_page(editor, session_factory, seeded, slug="rollback-first")
    first = _create_release(editor, key="release-key-rollback-first")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        first_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert first_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, first_claim, worker_settings) is True

    with session_factory() as db:
        first_release = db.get(Release, (seeded.site_id, uuid.UUID(str(first["id"]))))
        site = db.get(Site, seeded.site_id)
        assert first_release is not None
        assert site is not None
        target_site_snapshot = first_release.snapshot_manifest["site"]
        site.name = "Changed after target release"
        db.commit()

    second_page_id = _create_approved_page(editor, session_factory, seeded, slug="rollback-second")
    _create_release(editor, key="release-key-rollback-second")
    with session_factory() as db:
        second_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-b")
        assert second_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, second_claim, worker_settings) is True

    rollback = editor.post(
        "/api/v1/publishing/rollback",
        headers={"Idempotency-Key": "rollback-key-first"},
        json={"target_release_id": first["id"], "note": "Restore initial"},
    )
    assert rollback.status_code == 202, rollback.text
    rollback_body = rollback.json()
    assert rollback_body["trigger"] == "rollback"
    assert rollback_body["target_release_id"] == first["id"]
    assert rollback_body["item_count"] == 1
    with session_factory() as db:
        rollback_release = db.get(
            Release,
            (seeded.site_id, uuid.UUID(str(rollback_body["id"]))),
        )
        assert rollback_release is not None
        assert rollback_release.snapshot_manifest["site"] == target_site_snapshot

    duplicate = editor.post(
        "/api/v1/publishing/rollback",
        headers={"Idempotency-Key": "rollback-key-first"},
        json={"target_release_id": first["id"], "note": "Restore initial"},
    )
    assert duplicate.status_code == 202
    assert duplicate.json()["id"] == rollback_body["id"]

    with session_factory() as db:
        rollback_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-c")
        assert rollback_claim is not None
        assert rollback_claim.release_id == uuid.UUID(str(rollback_body["id"]))
    with session_factory() as db:
        assert (
            worker.process_claimed_release(
                db,
                rollback_claim,
                worker_settings,
                renderer=_FailingRenderer(),
            )
            is True
        )

    with session_factory() as db:
        first_page = db.get(Page, (seeded.site_id, uuid.UUID(first_page_id)))
        second_page = db.get(Page, (seeded.site_id, uuid.UUID(second_page_id)))
        assert first_page is not None and first_page.status == "published"
        assert second_page is not None and second_page.status == "offline"
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == seeded.site_id,
                PublishSlot.slot_key == "default",
            )
        )
        assert slot is not None
        assert slot.current_release_id == uuid.UUID(str(rollback_body["id"]))
        target = db.get(Release, (seeded.site_id, uuid.UUID(str(first["id"]))))
        rollback_record = db.get(
            Release,
            (seeded.site_id, uuid.UUID(str(rollback_body["id"]))),
        )
        assert target is not None and target.artifact_root is not None
        assert rollback_record is not None and rollback_record.artifact_root is not None
    target_artifact = (
        worker_settings.release_root
        / target.artifact_root
        / "rollback-first"
        / "page-rollback-first"
        / "index.html"
    ).read_bytes()
    rollback_artifact = (
        worker_settings.release_root
        / rollback_record.artifact_root
        / "rollback-first"
        / "page-rollback-first"
        / "index.html"
    ).read_bytes()
    assert rollback_artifact == target_artifact


def test_soft_deleted_content_is_not_resurrected_by_rollback(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    page_id = _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="rollback-deleted",
    )
    first = _create_release(editor, key="release-key-rollback-deleted")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        first_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert first_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, first_claim, worker_settings) is True

    assert editor.post(f"/api/v1/pages/{page_id}/unpublish").status_code == 200
    with session_factory() as db:
        unpublish_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-b")
        assert unpublish_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, unpublish_claim, worker_settings) is True

    rollback = editor.post(
        "/api/v1/publishing/rollback",
        headers={"Idempotency-Key": "rollback-key-before-delete"},
        json={"target_release_id": first["id"]},
    )
    assert rollback.status_code == 202, rollback.text
    assert editor.delete(f"/api/v1/pages/{page_id}").status_code == 204

    with session_factory() as db:
        rollback_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-c")
        assert rollback_claim is not None
        assert rollback_claim.release_id == uuid.UUID(str(rollback.json()["id"]))
    with session_factory() as db:
        assert worker.process_claimed_release(db, rollback_claim, worker_settings) is False

    blocked = editor.post(
        "/api/v1/publishing/rollback",
        headers={"Idempotency-Key": "rollback-key-after-delete"},
        json={"target_release_id": first["id"]},
    )
    assert blocked.status_code == 409
    assert blocked.json()["error"]["details"]["reason"] == "TARGET_RELEASE_HAS_DELETED_CONTENT"
    with session_factory() as db:
        page = db.get(Page, (seeded.site_id, uuid.UUID(page_id)))
        assert page is not None
        assert page.deleted_at is not None
        assert page.status != "published"
    sitemap = (worker_settings.release_root / "current" / "sitemap.xml").read_text(encoding="utf-8")
    assert "page-rollback-deleted" not in sitemap


def test_delete_before_unpublish_worker_does_not_break_removal(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    page_id = _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="delete-before-unpublish-worker",
    )
    _create_release(editor, key="release-key-delete-before-worker")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        release_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert release_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, release_claim, worker_settings) is True

    assert editor.post(f"/api/v1/pages/{page_id}/unpublish").status_code == 200
    assert editor.delete(f"/api/v1/pages/{page_id}").status_code == 204

    with session_factory() as db:
        unpublish_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-b")
        assert unpublish_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, unpublish_claim, worker_settings) is True

    sitemap = (worker_settings.release_root / "current" / "sitemap.xml").read_text(encoding="utf-8")
    assert "page-delete-before-unpublish-worker" not in sitemap
    with session_factory() as db:
        page = db.get(Page, (seeded.site_id, uuid.UUID(page_id)))
        assert page is not None and page.deleted_at is not None


def test_confirm_rechecks_slot_version_after_stage(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    page_id = _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="stage-confirm-barrier",
    )
    _create_release(editor, key="release-key-stage-confirm-initial")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        initial_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert initial_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, initial_claim, worker_settings) is True

    initial_target = (worker_settings.release_root / "current").resolve()
    _create_release(editor, key="release-key-stage-confirm-barrier")
    with session_factory() as db:
        claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-b")
        assert claim is not None
        release = db.get(Release, (seeded.site_id, claim.release_id))
        assert release is not None
        item = db.scalar(
            select(ReleaseItem).where(
                ReleaseItem.site_id == seeded.site_id,
                ReleaseItem.release_id == release.id,
            )
        )
        assert item is not None
        artifacts = SimpleTemplateRenderer().render(
            release_id=str(release.id),
            site=release.snapshot_manifest["site"],
            items=[
                {
                    "resource_type": item.resource_type,
                    "resource_id": str(item.resource_id),
                    "revision_id": str(item.revision_id),
                    "path": item.path,
                    "snapshot": item.snapshot,
                }
            ],
        )
        artifact_root = f"{release.id}/attempt-1-generation-1"
        final_dir = worker_settings.release_root / artifact_root
        final_dir.mkdir(parents=True)
        worker._write_artifacts(final_dir, artifacts)
        worker._stage_activation(
            db,
            claim,
            artifact_root=artifact_root,
            artifacts=artifacts,
        )

    assert editor.post(f"/api/v1/pages/{page_id}/unpublish").status_code == 200
    with session_factory() as db, pytest.raises(worker.StaleActivation):
        worker._confirm_activation(db, claim, worker_settings)
    assert (worker_settings.release_root / "current").resolve() == initial_target


def test_manual_process_fails_when_unpublish_interposes_before_confirm(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    editor = authenticated("editor")
    page_id = _create_approved_page(
        editor,
        session_factory,
        seeded,
        slug="stage-interposition",
    )
    _create_release(editor, key="release-key-interposition-initial")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        initial_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert initial_claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, initial_claim, worker_settings) is True
    initial_target = (worker_settings.release_root / "current").resolve()

    manual = _create_release(editor, key="release-key-interposition-manual")
    with session_factory() as db:
        manual_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-b")
        assert manual_claim is not None
        assert manual_claim.release_id == uuid.UUID(str(manual["id"]))

    original_confirm = worker._confirm_activation

    def interposed_confirm(
        db: Session,
        claim: worker.ReleaseJobClaim,
        current_settings: Settings,
    ) -> datetime:
        with session_factory() as action_db:
            user = action_db.get(User, seeded.users["editor"])
            assert user is not None
            now = datetime.now(UTC)
            actor = Actor(
                site_id=seeded.site_id,
                session_id=uuid.uuid4(),
                membership_id=seeded.memberships["editor"],
                user_id=user.id,
                role="editor",
                email=user.email,
                display_name=user.display_name,
                user_created_at=user.created_at,
                expires_at=now + timedelta(hours=1),
                csrf_hash=b"c" * 32,
            )
            publishing_service.unpublish_page(
                action_db,
                actor,
                uuid.UUID(page_id),
                None,
                str(uuid.uuid4()),
            )
        return original_confirm(db, claim, current_settings)

    with monkeypatch.context() as patch:
        patch.setattr(worker, "_confirm_activation", interposed_confirm)
        with session_factory() as db:
            assert worker.process_claimed_release(db, manual_claim, worker_settings) is False

    with session_factory() as db:
        failed = db.get(Release, (seeded.site_id, manual_claim.release_id))
        page = db.get(Page, (seeded.site_id, uuid.UUID(page_id)))
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == seeded.site_id,
                PublishSlot.slot_key == "default",
            )
        )
        assert failed is not None and failed.status == "failed"
        assert page is not None and page.status == "offline"
        assert slot is not None
        assert slot.current_release_id == initial_claim.release_id
    assert (worker_settings.release_root / "current").resolve() == initial_target

    with session_factory() as db:
        unpublish_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-c")
        assert unpublish_claim is not None
        assert unpublish_claim.release_id != manual_claim.release_id
    with session_factory() as db:
        assert worker.process_claimed_release(db, unpublish_claim, worker_settings) is True
    sitemap = (worker_settings.release_root / "current" / "sitemap.xml").read_text(encoding="utf-8")
    assert "page-stage-interposition" not in sitemap


def test_failed_release_can_be_retried_with_a_new_job_generation(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    _create_approved_page(editor, session_factory, seeded, slug="retry-page")
    created = _create_release(editor, key="release-key-retry")
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        failed_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-a")
        assert failed_claim is not None
    with session_factory() as db:
        assert (
            worker.process_claimed_release(
                db,
                failed_claim,
                worker_settings,
                renderer=_FailingRenderer(),
            )
            is False
        )

    retry = editor.post(f"/api/v1/publishing/releases/{created['id']}/retry")
    assert retry.status_code == 202, retry.text
    assert retry.json()["status"] == "queued"
    assert retry.json()["id"] == created["id"]
    with session_factory() as db:
        release = db.get(Release, (seeded.site_id, uuid.UUID(str(created["id"]))))
        assert release is not None
        assert release.version == 2
        jobs = db.scalars(
            select(JobRun).where(
                JobRun.site_id == seeded.site_id,
                JobRun.resource_id == release.id,
            )
        ).all()
        assert len(jobs) == 2

    with session_factory() as db:
        retry_claim = worker.claim_next_release_job(db, worker_settings, worker_id="worker-b")
        assert retry_claim is not None
        assert retry_claim.release_id == uuid.UUID(str(created["id"]))
    with session_factory() as db:
        assert worker.process_claimed_release(db, retry_claim, worker_settings) is True

    retry_succeeded = editor.post(f"/api/v1/publishing/releases/{created['id']}/retry")
    assert retry_succeeded.status_code == 409
    assert retry_succeeded.json()["error"]["details"]["reason"] == "RELEASE_NOT_FAILED"
