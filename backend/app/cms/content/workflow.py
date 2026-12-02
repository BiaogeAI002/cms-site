"""页面与文章审核工作流：提交、通过、驳回和撤回。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy.orm import Session

from app.cms.content import service as content_service
from app.errors import ApiError, ErrorCode
from app.schemas import ArticleDetail, PageDetail
from app.security.service import Actor


def _now() -> datetime:
    return datetime.now(UTC)


def _invalid_transition(current: str, action: str) -> ApiError:
    return ApiError(
        409,
        ErrorCode.CONFLICT,
        details={"reason": "INVALID_STATUS_TRANSITION", "status": current, "action": action},
    )


def _audit_review(
    db: Session,
    actor: Actor,
    *,
    action: str,
    resource_type: str,
    resource_id: uuid.UUID,
    from_state: str,
    to_state: str,
    comment: str | None,
    request_id: str,
) -> None:
    diff: dict[str, Any] = {}
    if comment:
        diff["comment"] = comment
    content_service._audit(
        db,
        actor,
        request_id,
        action,
        resource_type,
        resource_id,
        diff,
        from_state=from_state,
        to_state=to_state,
    )


def _assert_four_eyes(
    actor: Actor,
    *,
    owner_id: uuid.UUID,
    submitted_by: uuid.UUID | None,
    revision_created_by: uuid.UUID,
) -> None:
    if actor.membership_id in {owner_id, submitted_by, revision_created_by}:
        raise ApiError(
            403,
            ErrorCode.FORBIDDEN,
            details={"reason": "SELF_REVIEW_FORBIDDEN"},
        )


def submit_page_review(
    db: Session,
    actor: Actor,
    page_id: uuid.UUID,
    comment: str | None,
    request_id: str,
) -> PageDetail:
    page, revision, registry = content_service._page_row(
        db,
        actor.site_id,
        page_id,
        for_update=True,
    )
    content_service._enforce_owner(actor, page.owner_id)
    if page.status == "pending_review":
        return content_service._page_detail(page, revision, registry)
    if page.status not in {"draft", "offline"}:
        raise _invalid_transition(page.status, "submit_review")
    previous = page.status
    page.status = "pending_review"
    page.last_submitted_by = actor.membership_id
    page.last_submitted_at = _now()
    page.updated_at = _now()
    _audit_review(
        db,
        actor,
        action="page.submitted_review",
        resource_type="page",
        resource_id=page.id,
        from_state=previous,
        to_state=page.status,
        comment=comment,
        request_id=request_id,
    )
    db.commit()
    return content_service._page_detail(page, revision, registry)


def approve_page_review(
    db: Session,
    actor: Actor,
    page_id: uuid.UUID,
    comment: str | None,
    request_id: str,
) -> PageDetail:
    page, revision, registry = content_service._page_row(
        db,
        actor.site_id,
        page_id,
        for_update=True,
    )
    if page.status != "pending_review":
        raise _invalid_transition(page.status, "approve")
    _assert_four_eyes(
        actor,
        owner_id=page.owner_id,
        submitted_by=page.last_submitted_by,
        revision_created_by=revision.created_by,
    )
    page.status = "approved"
    page.approved_revision_id = revision.id
    page.approved_by = actor.membership_id
    page.approved_at = _now()
    page.updated_at = _now()
    _audit_review(
        db,
        actor,
        action="page.approved",
        resource_type="page",
        resource_id=page.id,
        from_state="pending_review",
        to_state=page.status,
        comment=comment,
        request_id=request_id,
    )
    db.commit()
    return content_service._page_detail(page, revision, registry)


def reject_page_review(
    db: Session,
    actor: Actor,
    page_id: uuid.UUID,
    comment: str | None,
    request_id: str,
) -> PageDetail:
    page, revision, registry = content_service._page_row(
        db,
        actor.site_id,
        page_id,
        for_update=True,
    )
    if page.status != "pending_review":
        raise _invalid_transition(page.status, "reject")
    _assert_four_eyes(
        actor,
        owner_id=page.owner_id,
        submitted_by=page.last_submitted_by,
        revision_created_by=revision.created_by,
    )
    page.status = "draft"
    page.approved_revision_id = None
    page.approved_by = None
    page.approved_at = None
    page.updated_at = _now()
    _audit_review(
        db,
        actor,
        action="page.rejected",
        resource_type="page",
        resource_id=page.id,
        from_state="pending_review",
        to_state=page.status,
        comment=comment,
        request_id=request_id,
    )
    db.commit()
    return content_service._page_detail(page, revision, registry)


def withdraw_page_review(
    db: Session,
    actor: Actor,
    page_id: uuid.UUID,
    comment: str | None,
    request_id: str,
) -> PageDetail:
    page, revision, registry = content_service._page_row(
        db,
        actor.site_id,
        page_id,
        for_update=True,
    )
    content_service._enforce_owner(actor, page.owner_id)
    if page.status != "pending_review":
        raise _invalid_transition(page.status, "withdraw")
    page.status = "draft"
    page.last_submitted_by = None
    page.last_submitted_at = None
    page.updated_at = _now()
    _audit_review(
        db,
        actor,
        action="page.withdrawn",
        resource_type="page",
        resource_id=page.id,
        from_state="pending_review",
        to_state=page.status,
        comment=comment,
        request_id=request_id,
    )
    db.commit()
    return content_service._page_detail(page, revision, registry)


def submit_article_review(
    db: Session,
    actor: Actor,
    article_id: uuid.UUID,
    comment: str | None,
    request_id: str,
) -> ArticleDetail:
    article, revision, registry, author = content_service._article_row(
        db,
        actor.site_id,
        article_id,
        for_update=True,
    )
    content_service._enforce_owner(actor, article.author_id)
    if article.status == "pending_review":
        return content_service._article_detail(db, article, revision, registry, author)
    if article.status not in {"draft", "offline"}:
        raise _invalid_transition(article.status, "submit_review")
    previous = article.status
    article.status = "pending_review"
    article.last_submitted_by = actor.membership_id
    article.last_submitted_at = _now()
    article.updated_at = _now()
    _audit_review(
        db,
        actor,
        action="article.submitted_review",
        resource_type="article",
        resource_id=article.id,
        from_state=previous,
        to_state=article.status,
        comment=comment,
        request_id=request_id,
    )
    db.commit()
    return content_service._article_detail(db, article, revision, registry, author)


def approve_article_review(
    db: Session,
    actor: Actor,
    article_id: uuid.UUID,
    comment: str | None,
    request_id: str,
) -> ArticleDetail:
    article, revision, registry, author = content_service._article_row(
        db,
        actor.site_id,
        article_id,
        for_update=True,
    )
    if article.status != "pending_review":
        raise _invalid_transition(article.status, "approve")
    _assert_four_eyes(
        actor,
        owner_id=article.author_id,
        submitted_by=article.last_submitted_by,
        revision_created_by=revision.created_by,
    )
    article.status = "approved"
    article.approved_revision_id = revision.id
    article.approved_by = actor.membership_id
    article.approved_at = _now()
    article.updated_at = _now()
    _audit_review(
        db,
        actor,
        action="article.approved",
        resource_type="article",
        resource_id=article.id,
        from_state="pending_review",
        to_state=article.status,
        comment=comment,
        request_id=request_id,
    )
    db.commit()
    return content_service._article_detail(db, article, revision, registry, author)


def reject_article_review(
    db: Session,
    actor: Actor,
    article_id: uuid.UUID,
    comment: str | None,
    request_id: str,
) -> ArticleDetail:
    article, revision, registry, author = content_service._article_row(
        db,
        actor.site_id,
        article_id,
        for_update=True,
    )
    if article.status != "pending_review":
        raise _invalid_transition(article.status, "reject")
    _assert_four_eyes(
        actor,
        owner_id=article.author_id,
        submitted_by=article.last_submitted_by,
        revision_created_by=revision.created_by,
    )
    article.status = "draft"
    article.approved_revision_id = None
    article.approved_by = None
    article.approved_at = None
    article.updated_at = _now()
    _audit_review(
        db,
        actor,
        action="article.rejected",
        resource_type="article",
        resource_id=article.id,
        from_state="pending_review",
        to_state=article.status,
        comment=comment,
        request_id=request_id,
    )
    db.commit()
    return content_service._article_detail(db, article, revision, registry, author)


def withdraw_article_review(
    db: Session,
    actor: Actor,
    article_id: uuid.UUID,
    comment: str | None,
    request_id: str,
) -> ArticleDetail:
    article, revision, registry, author = content_service._article_row(
        db,
        actor.site_id,
        article_id,
        for_update=True,
    )
    content_service._enforce_owner(actor, article.author_id)
    if article.status != "pending_review":
        raise _invalid_transition(article.status, "withdraw")
    article.status = "draft"
    article.last_submitted_by = None
    article.last_submitted_at = None
    article.updated_at = _now()
    _audit_review(
        db,
        actor,
        action="article.withdrawn",
        resource_type="article",
        resource_id=article.id,
        from_state="pending_review",
        to_state=article.status,
        comment=comment,
        request_id=request_id,
    )
    db.commit()
    return content_service._article_detail(db, article, revision, registry, author)
