"""审核工作流与发布端到端测试。"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from pathlib import Path
from typing import cast

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.cms.publishing import service as publishing_service
from app.cms.publishing import worker
from app.config import Settings
from app.errors import ApiError
from app.models import Article, AuditLog, Page, PreviewToken, ReleaseItem
from tests.conftest import SeedData


def _page(
    editor: TestClient,
    author: TestClient,
    *,
    slug: str,
) -> dict[str, object]:
    channel = editor.post(
        "/api/v1/channels",
        json={"name": slug, "slug": slug},
    ).json()
    return cast(
        dict[str, object],
        author.post(
            "/api/v1/pages",
            json={
                "channel_id": channel["id"],
                "title": f"Page {slug}",
                "slug": f"page-{slug}",
            },
        ).json(),
    )


def _article(
    editor: TestClient,
    author: TestClient,
    *,
    slug: str,
) -> dict[str, object]:
    channel = editor.post(
        "/api/v1/channels",
        json={"name": slug, "slug": slug},
    ).json()
    return cast(
        dict[str, object],
        author.post(
            "/api/v1/articles",
            json={
                "channel_id": channel["id"],
                "title": f"Article {slug}",
                "slug": f"article-{slug}",
                "summary": "Review article",
                "body_html": "<p>Review article body</p>",
            },
        ).json(),
    )


def _publish(
    admin: TestClient,
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
) -> None:
    response = admin.post(
        "/api/v1/publishing/releases",
        headers={"Idempotency-Key": f"review-release-{uuid.uuid4().hex}"},
        json={"note": "Review workflow publish"},
    )
    assert response.status_code == 202, response.text
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        claim = worker.claim_next_release_job(db, worker_settings, worker_id="review-worker")
        assert claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, claim, worker_settings) is True


def test_page_review_end_to_end_publishes_approved_revision(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    author = authenticated("author")
    reviewer = authenticated("reviewer")
    admin = authenticated("admin")
    page = _page(editor, author, slug="review-publish")

    submitted = author.post(
        f"/api/v1/pages/{page['id']}/submit-review",
        json={"comment": "Ready for review"},
    )
    assert submitted.status_code == 200
    assert submitted.json()["status"] == "pending_review"
    approved = reviewer.post(
        f"/api/v1/pages/{page['id']}/approve",
        json={"comment": "Looks good"},
    )
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "approved"
    with session_factory() as db:
        row = db.get(Page, (seeded.site_id, uuid.UUID(str(page["id"]))))
        assert row is not None
        assert row.approved_revision_id == row.current_revision_id
        assert row.last_submitted_by == seeded.memberships["author"]
        assert row.approved_by == seeded.memberships["reviewer"]

    _publish(admin, session_factory, settings, tmp_path)
    with session_factory() as db:
        row = db.get(Page, (seeded.site_id, uuid.UUID(str(page["id"]))))
        assert row is not None and row.status == "published"
        item = db.scalar(
            select(ReleaseItem).where(
                ReleaseItem.site_id == seeded.site_id,
                ReleaseItem.resource_id == row.id,
            )
        )
        assert item is not None
        assert item.revision_id == row.published_revision_id


def test_review_four_eyes_reject_and_withdraw(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    editor = authenticated("editor")
    author = authenticated("author")
    reviewer = authenticated("reviewer")

    rejected_page = _page(editor, author, slug="review-reject")
    assert author.post(f"/api/v1/pages/{rejected_page['id']}/submit-review").status_code == 200
    rejected = reviewer.post(
        f"/api/v1/pages/{rejected_page['id']}/reject",
        json={"comment": "Please add details"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "draft"

    withdrawn_page = _page(editor, author, slug="review-withdraw")
    assert author.post(f"/api/v1/pages/{withdrawn_page['id']}/submit-review").status_code == 200
    withdrawn = author.post(f"/api/v1/pages/{withdrawn_page['id']}/withdraw")
    assert withdrawn.status_code == 200
    assert withdrawn.json()["status"] == "draft"

    own_page = _page(editor, editor, slug="review-self")
    assert editor.post(f"/api/v1/pages/{own_page['id']}/submit-review").status_code == 200
    self_review = editor.post(f"/api/v1/pages/{own_page['id']}/approve")
    assert self_review.status_code == 403
    assert self_review.json()["error"]["details"]["reason"] == "REVIEW_SELF"

    with session_factory() as db:
        rejected_audit = db.scalars(
            select(AuditLog).where(
                AuditLog.site_id == seeded.site_id,
                AuditLog.action == "page.rejected",
                AuditLog.resource_id == uuid.UUID(str(rejected_page["id"])),
            )
        ).first()
        assert rejected_audit is not None
        assert rejected_audit.redacted_diff["comment"] == "Please add details"

    rejected_article = _article(editor, author, slug="review-article-reject")
    assert (
        author.post(f"/api/v1/articles/{rejected_article['id']}/submit-review").status_code == 200
    )
    rejected_article_response = reviewer.post(
        f"/api/v1/articles/{rejected_article['id']}/reject",
        json={"comment": "Article needs changes"},
    )
    assert rejected_article_response.status_code == 200
    assert rejected_article_response.json()["status"] == "draft"

    withdrawn_article = _article(editor, author, slug="review-article-withdraw")
    assert (
        author.post(f"/api/v1/articles/{withdrawn_article['id']}/submit-review").status_code == 200
    )
    withdrawn_article_response = author.post(f"/api/v1/articles/{withdrawn_article['id']}/withdraw")
    assert withdrawn_article_response.status_code == 200
    assert withdrawn_article_response.json()["status"] == "draft"


def test_article_review_preview_revocation_and_unpublish(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    seeded: SeedData,
    settings: Settings,
    tmp_path: Path,
) -> None:
    editor = authenticated("editor")
    author = authenticated("author")
    reviewer = authenticated("reviewer")
    admin = authenticated("admin")
    article = _article(editor, author, slug="review-article")

    first_preview = author.post(f"/api/v1/articles/{article['id']}/preview")
    assert first_preview.status_code == 201
    edited = author.patch(
        f"/api/v1/articles/{article['id']}",
        json={"title": "Edited article", "revision": 1},
    )
    assert edited.status_code == 200
    with session_factory() as db, pytest.raises(ApiError):
        publishing_service.resolve_preview_html(
            db,
            settings,
            first_preview.json()["token"],
        )

    assert author.post(f"/api/v1/articles/{article['id']}/submit-review").status_code == 200
    assert reviewer.post(f"/api/v1/articles/{article['id']}/approve").status_code == 200
    _publish(admin, session_factory, settings, tmp_path)
    with session_factory() as db:
        row = db.get(Article, (seeded.site_id, uuid.UUID(str(article["id"]))))
        assert row is not None and row.status == "published"

    published_preview = author.post(f"/api/v1/articles/{article['id']}/preview")
    assert published_preview.status_code == 201
    token = published_preview.json()["token"]
    with session_factory() as db:
        html = publishing_service.resolve_preview_html(db, settings, token)
    assert b"noindex,nofollow" in html

    unpublished = editor.post(f"/api/v1/articles/{article['id']}/unpublish")
    assert unpublished.status_code == 200
    assert unpublished.json()["status"] == "offline"
    with session_factory() as db, pytest.raises(ApiError):
        publishing_service.resolve_preview_html(db, settings, token)

    offline_preview = author.post(f"/api/v1/articles/{article['id']}/preview")
    assert offline_preview.status_code == 201
    deleted = editor.delete(f"/api/v1/articles/{article['id']}")
    assert deleted.status_code == 204
    with session_factory() as db:
        token_row = db.scalars(
            select(PreviewToken)
            .where(
                PreviewToken.site_id == seeded.site_id,
                PreviewToken.resource_id == uuid.UUID(str(article["id"])),
            )
            .order_by(PreviewToken.created_at.desc())
        ).first()
        assert token_row is not None and token_row.revoked_at is not None
