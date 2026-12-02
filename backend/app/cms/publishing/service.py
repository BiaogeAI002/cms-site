"""发布批次、快照、预览与回滚领域服务。"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, cast

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import add_audit_event, current_request_id
from app.cms.content import service as content_service
from app.cms.publishing.renderer import SimpleTemplateRenderer
from app.config import Settings, get_settings
from app.errors import ApiError, ErrorCode
from app.models import (
    Article,
    ArticleRevision,
    ArticleRevisionTag,
    Channel,
    ContentPath,
    IdempotencyKey,
    JobRun,
    Media,
    Page,
    PageRevision,
    PreviewToken,
    PublishSlot,
    Redirect,
    Release,
    ReleaseItem,
    Site,
    SiteMembership,
    SiteNavigation,
    Tag,
    User,
)
from app.schemas import (
    ArticleDetail,
    PageDetail,
    Pagination,
    PreviewLink,
    ReleaseCreateRequest,
    ReleaseList,
    ReleaseStatus,
    ReleaseTrigger,
    ReleaseView,
    RollbackRequest,
    UserRef,
)
from app.security.service import Actor

DEFAULT_SLOT = "default"


def _now() -> datetime:
    return datetime.now(UTC)


def _hash_bytes(value: bytes) -> bytes:
    return hashlib.sha256(value).digest()


def _hash_json(value: object) -> bytes:
    return _hash_bytes(
        json.dumps(
            value,
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
    )


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _as_utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _ensure_slot(db: Session, site_id: uuid.UUID) -> PublishSlot:
    slot = db.scalar(
        select(PublishSlot)
        .where(
            PublishSlot.site_id == site_id,
            PublishSlot.slot_key == DEFAULT_SLOT,
        )
        .with_for_update()
    )
    if slot is None:
        slot = PublishSlot(
            site_id=site_id,
            slot_key=DEFAULT_SLOT,
            version=1,
        )
        db.add(slot)
        db.flush()
    return slot


def _site_snapshot(db: Session, site_id: uuid.UUID) -> dict[str, Any]:
    site = db.scalar(select(Site).where(Site.id == site_id))
    if site is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    navigation = db.scalar(select(SiteNavigation).where(SiteNavigation.site_id == site_id))
    channels = db.scalars(
        select(Channel)
        .where(
            Channel.site_id == site_id,
            Channel.deleted_at.is_(None),
            Channel.status == "enabled",
        )
        .order_by(Channel.parent_id, Channel.sort_order, Channel.id)
    ).all()
    by_parent: dict[uuid.UUID | None, list[Channel]] = {}
    for channel in channels:
        by_parent.setdefault(channel.parent_id, []).append(channel)

    def channel_node(channel: Channel) -> dict[str, Any]:
        return {
            "id": str(channel.id),
            "name": channel.name,
            "slug": channel.slug,
            "path": channel.path,
            "description": channel.description,
            "children": [channel_node(child) for child in by_parent.get(channel.id, [])],
        }

    redirects = db.scalars(
        select(Redirect)
        .where(
            Redirect.site_id == site_id,
            Redirect.active.is_(True),
        )
        .order_by(Redirect.from_path)
    ).all()
    content_paths = set(
        db.scalars(select(ContentPath.path).where(ContentPath.site_id == site_id)).all()
    )
    channel_paths = {channel.path for channel in channels}
    public_paths = content_paths | channel_paths
    redirect_from_paths = {redirect.from_path for redirect in redirects}
    for redirect in redirects:
        if redirect.from_path in public_paths or redirect.to_path in redirect_from_paths:
            raise ApiError(
                409,
                ErrorCode.CONFLICT,
                details={"reason": "REDIRECT_PATH_INVALID"},
            )
        if redirect.to_path not in public_paths:
            raise ApiError(
                409,
                ErrorCode.CONFLICT,
                details={"reason": "REDIRECT_TARGET_INVALID"},
            )
    return {
        "id": str(site.id),
        "name": site.name,
        "domain": site.domain,
        "locale": site.locale,
        "seo_defaults": site.seo_defaults,
        "organization": site.organization,
        "navigation": {
            "items": navigation.items if navigation else [],
            "revision": navigation.revision if navigation else 1,
        },
        "channels": [channel_node(channel) for channel in by_parent.get(None, [])],
        "redirects": [
            {
                "from_path": redirect.from_path,
                "to_path": redirect.to_path,
                "status_code": redirect.status_code,
            }
            for redirect in redirects
        ],
        "updated_at": _iso(site.updated_at),
    }


def _page_snapshot(
    page: Page,
    revision: PageRevision,
    path: str,
    published_at: datetime | None,
) -> dict[str, Any]:
    return {
        "resource_type": "page",
        "resource_id": str(page.id),
        "revision_id": str(revision.id),
        "revision_number": revision.revision_number,
        "channel_id": str(revision.channel_id),
        "title": revision.title,
        "slug": revision.slug,
        "path": path,
        "blocks": revision.blocks,
        "seo": revision.seo,
        "published_at": _iso(published_at or _now()),
        "updated_at": _iso(page.updated_at),
    }


def _article_snapshot(
    db: Session,
    article: Article,
    revision: ArticleRevision,
    path: str,
    published_at: datetime | None,
    settings: Settings,
) -> dict[str, Any]:
    tags = db.execute(
        select(Tag)
        .join(
            ArticleRevisionTag,
            (ArticleRevisionTag.site_id == Tag.site_id) & (ArticleRevisionTag.tag_id == Tag.id),
        )
        .where(
            ArticleRevisionTag.site_id == article.site_id,
            ArticleRevisionTag.article_revision_id == revision.id,
            Tag.deleted_at.is_(None),
        )
        .order_by(ArticleRevisionTag.sort_order)
    ).scalars()
    author_name = db.scalar(
        select(User.display_name)
        .join(SiteMembership, SiteMembership.user_id == User.id)
        .where(
            SiteMembership.site_id == article.site_id,
            SiteMembership.id == article.author_id,
        )
    )
    cover_url = None
    if revision.cover_media_id:
        media = db.scalar(
            select(Media).where(
                Media.site_id == article.site_id,
                Media.id == revision.cover_media_id,
                Media.deleted_at.is_(None),
            )
        )
        if media is not None:
            cover_url = f"{settings.media_base_url.rstrip('/')}/{media.storage_key}"
    return {
        "resource_type": "article",
        "resource_id": str(article.id),
        "revision_id": str(revision.id),
        "revision_number": revision.revision_number,
        "channel_id": str(revision.channel_id),
        "title": revision.title,
        "slug": revision.slug,
        "path": path,
        "summary": revision.summary,
        "body_html": revision.body_html,
        "cover_media_id": str(revision.cover_media_id) if revision.cover_media_id else None,
        "cover_url": cover_url,
        "author_name": author_name,
        "seo": revision.seo,
        "tags": [{"id": str(tag.id), "name": tag.name, "slug": tag.slug} for tag in tags],
        "published_at": _iso(published_at or _now()),
        "updated_at": _iso(article.updated_at),
    }


def _approved_snapshots(
    db: Session, site_id: uuid.UUID, settings: Settings
) -> dict[tuple[str, str], tuple[dict[str, Any], uuid.UUID]]:
    snapshots: dict[tuple[str, str], tuple[dict[str, Any], uuid.UUID]] = {}
    page_rows = db.execute(
        select(Page, PageRevision, ContentPath)
        .join(
            PageRevision,
            (PageRevision.site_id == Page.site_id) & (PageRevision.id == Page.current_revision_id),
        )
        .join(
            ContentPath,
            (ContentPath.site_id == Page.site_id)
            & (ContentPath.resource_type == "page")
            & (ContentPath.resource_id == Page.id),
        )
        .where(
            Page.site_id == site_id,
            Page.deleted_at.is_(None),
            Page.status == "approved",
            Page.approved_revision_id == Page.current_revision_id,
        )
    ).all()
    for page, page_revision, registry in page_rows:
        snapshot = _page_snapshot(page, page_revision, registry.path, page.published_at)
        snapshots[("page", str(page.id))] = (snapshot, page.id)
    article_rows = db.execute(
        select(Article, ArticleRevision, ContentPath)
        .join(
            ArticleRevision,
            (ArticleRevision.site_id == Article.site_id)
            & (ArticleRevision.id == Article.current_revision_id),
        )
        .join(
            ContentPath,
            (ContentPath.site_id == Article.site_id)
            & (ContentPath.resource_type == "article")
            & (ContentPath.resource_id == Article.id),
        )
        .where(
            Article.site_id == site_id,
            Article.deleted_at.is_(None),
            Article.status == "approved",
            Article.approved_revision_id == Article.current_revision_id,
        )
    ).all()
    for article, article_revision, registry in article_rows:
        snapshot = _article_snapshot(
            db,
            article,
            article_revision,
            registry.path,
            article.published_at,
            settings,
        )
        snapshots[("article", str(article.id))] = (snapshot, article.id)
    return snapshots


def _release_items(
    db: Session, site_id: uuid.UUID, release_id: uuid.UUID
) -> dict[tuple[str, str], tuple[dict[str, Any], uuid.UUID]]:
    rows = db.scalars(
        select(ReleaseItem).where(
            ReleaseItem.site_id == site_id,
            ReleaseItem.release_id == release_id,
        )
    ).all()
    return {
        (row.resource_type, str(row.resource_id)): (row.snapshot, row.resource_id) for row in rows
    }


def _filter_publishable_snapshots(
    db: Session,
    site_id: uuid.UUID,
    snapshots: dict[tuple[str, str], tuple[dict[str, Any], uuid.UUID]],
) -> dict[tuple[str, str], tuple[dict[str, Any], uuid.UUID]]:
    page_ids = [
        resource_id
        for (resource_type, _), (_, resource_id) in snapshots.items()
        if resource_type == "page"
    ]
    article_ids = [
        resource_id
        for (resource_type, _), (_, resource_id) in snapshots.items()
        if resource_type == "article"
    ]
    publishable_pages = set(
        db.scalars(
            select(Page.id).where(
                Page.site_id == site_id,
                Page.id.in_(page_ids),
                Page.deleted_at.is_(None),
                Page.status != "offline",
            )
        ).all()
    )
    publishable_articles = set(
        db.scalars(
            select(Article.id).where(
                Article.site_id == site_id,
                Article.id.in_(article_ids),
                Article.deleted_at.is_(None),
                Article.status != "offline",
            )
        ).all()
    )
    return {
        key: value
        for key, value in snapshots.items()
        if value[1] in (publishable_pages if key[0] == "page" else publishable_articles)
    }


def _manifest(
    *,
    note: str | None,
    site: dict[str, Any],
    snapshots: dict[tuple[str, str], tuple[dict[str, Any], uuid.UUID]],
) -> dict[str, Any]:
    ordered = [
        snapshot
        for snapshot, _ in sorted(
            snapshots.values(),
            key=lambda item: (item[0]["path"], item[0]["resource_type"]),
        )
    ]
    return {
        "note": note,
        "site": site,
        "items": [
            {
                "resource_type": item["resource_type"],
                "resource_id": item["resource_id"],
                "revision_id": item["revision_id"],
                "path": item["path"],
            }
            for item in ordered
        ],
    }


def _snapshot_content(
    db: Session,
    actor: Actor,
    *,
    trigger: ReleaseTrigger,
    slot: PublishSlot,
    note: str | None,
    target_release: Release | None = None,
    excluded: tuple[str, uuid.UUID] | None = None,
    settings: Settings | None = None,
) -> tuple[
    dict[tuple[str, str], tuple[dict[str, Any], uuid.UUID]],
    dict[str, Any],
]:
    if trigger == "rollback":
        if target_release is None:
            raise ApiError(404, ErrorCode.NOT_FOUND)
        snapshots = _release_items(db, actor.site_id, target_release.id)
    else:
        snapshots = {}
        if slot.current_release_id:
            snapshots = _filter_publishable_snapshots(
                db,
                actor.site_id,
                _release_items(db, actor.site_id, slot.current_release_id),
            )
        if trigger == "manual":
            snapshots.update(_approved_snapshots(db, actor.site_id, settings or get_settings()))
        if excluded is not None:
            snapshots.pop((excluded[0], str(excluded[1])), None)

    site = (
        cast(dict[str, Any], target_release.snapshot_manifest.get("site", {}))
        if trigger == "rollback" and target_release is not None
        else _site_snapshot(db, actor.site_id)
    )
    manifest = _manifest(note=note, site=site, snapshots=snapshots)
    return snapshots, manifest


def _insert_queued_release(
    db: Session,
    actor: Actor,
    *,
    trigger: ReleaseTrigger,
    note: str | None,
    snapshots: dict[tuple[str, str], tuple[dict[str, Any], uuid.UUID]],
    manifest: dict[str, Any],
    slot: PublishSlot,
    target_release_id: uuid.UUID | None,
    request_id: str,
) -> Release:
    # 发布批次、冻结项、任务、outbox 和审计由调用方在同一事务提交。
    release = Release(
        site_id=actor.site_id,
        status="queued",
        trigger=trigger,
        target_release_id=target_release_id,
        base_slot_version=slot.version,
        note=note,
        item_count=len(snapshots),
        snapshot_manifest=manifest,
        snapshot_hash=_hash_json(manifest),
        activation_state="pending",
        created_by=actor.membership_id,
        version=1,
    )
    db.add(release)
    db.flush()
    for snapshot, resource_id in snapshots.values():
        db.add(
            ReleaseItem(
                site_id=actor.site_id,
                release_id=release.id,
                resource_type=snapshot["resource_type"],
                resource_id=resource_id,
                revision_id=uuid.UUID(snapshot["revision_id"]),
                revision_number=int(snapshot["revision_number"]),
                path=snapshot["path"],
                snapshot=snapshot,
                content_hash=_hash_json(snapshot),
            )
        )
    db.add(
        JobRun(
            site_id=actor.site_id,
            kind="release_build",
            resource_type="release",
            resource_id=release.id,
            status="pending",
            idempotency_key=f"release:{release.id}:v{release.version}",
            expected_resource_version=release.version,
        )
    )
    db.add(_outbox_release(actor.site_id, release, f"release:{release.id}:v{release.version}"))
    add_audit_event(
        db,
        site_id=actor.site_id,
        actor_membership_id=actor.membership_id,
        actor_role=actor.role,
        action=f"release.{trigger}_queued",
        resource_type="release",
        resource_id=release.id,
        diff={"item_count": release.item_count},
        request_id=request_id,
    )
    return release


def _outbox_release(site_id: uuid.UUID, release: Release, dedupe_key: str) -> Any:
    from app.models import OutboxEvent

    return OutboxEvent(
        site_id=site_id,
        event_type="release.requested",
        aggregate_type="release",
        aggregate_id=release.id,
        dedupe_key=dedupe_key,
        payload={
            "release_id": str(release.id),
            "version": release.version,
            "trigger": release.trigger,
        },
        status="pending",
    )


def _release_view(db: Session, release: Release) -> ReleaseView:
    created_by = db.scalar(
        select(User)
        .join(SiteMembership, SiteMembership.user_id == User.id)
        .where(
            SiteMembership.site_id == release.site_id,
            SiteMembership.id == release.created_by,
        )
    )
    if created_by is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return ReleaseView(
        id=str(release.id),
        site_id=str(release.site_id),
        status=cast(ReleaseStatus, release.status),
        trigger=cast(ReleaseTrigger, release.trigger),
        target_release_id=str(release.target_release_id) if release.target_release_id else None,
        note=release.note,
        item_count=release.item_count,
        created_by=UserRef(id=str(created_by.id), display_name=created_by.display_name),
        created_at=release.created_at,
        started_at=release.started_at,
        finished_at=release.finished_at,
        error=release.error,
    )


def _idempotent_release(
    db: Session,
    actor: Actor,
    operation: str,
    key: str,
    request_hash: bytes,
    now: datetime,
) -> Release | None:
    row = db.scalar(
        select(IdempotencyKey).where(
            IdempotencyKey.site_id == actor.site_id,
            IdempotencyKey.actor_membership_id == actor.membership_id,
            IdempotencyKey.operation == operation,
            IdempotencyKey.idempotency_key == key,
        )
    )
    if row is None:
        return None
    if _as_utc(row.expires_at) <= now:
        db.delete(row)
        db.flush()
        return None
    if not hmac.compare_digest(row.request_hash, request_hash):
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "IDEMPOTENCY_CONFLICT"})
    release = db.scalar(
        select(Release).where(
            Release.site_id == actor.site_id,
            Release.id == row.resource_id,
        )
    )
    if release is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return release


def _record_idempotency(
    db: Session,
    actor: Actor,
    *,
    operation: str,
    key: str,
    request_hash: bytes,
    release: Release,
    now: datetime,
) -> None:
    db.add(
        IdempotencyKey(
            site_id=actor.site_id,
            actor_membership_id=actor.membership_id,
            operation=operation,
            idempotency_key=key,
            request_hash=request_hash,
            resource_id=release.id,
            response_status=202,
            expires_at=now + timedelta(hours=24),
        )
    )


def _commit_idempotent_command(
    db: Session,
    actor: Actor,
    *,
    operation: str,
    key: str,
    request_hash: bytes,
    now: datetime,
) -> Release | None:
    try:
        db.commit()
        return None
    except IntegrityError as exc:
        db.rollback()
        existing = _idempotent_release(
            db,
            actor,
            operation,
            key,
            request_hash,
            now,
        )
        if existing is not None:
            return existing
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={"reason": "IDEMPOTENCY_RACE"},
        ) from exc


def _assert_rollback_target_restorable(
    db: Session,
    site_id: uuid.UUID,
    target: Release,
) -> None:
    items = db.scalars(
        select(ReleaseItem).where(
            ReleaseItem.site_id == site_id,
            ReleaseItem.release_id == target.id,
        )
    ).all()
    for item in items:
        if item.resource_type == "page":
            page = db.scalar(
                select(Page).where(
                    Page.site_id == site_id,
                    Page.id == item.resource_id,
                )
            )
            if page is None or page.deleted_at is not None:
                raise ApiError(
                    409,
                    ErrorCode.CONFLICT,
                    details={"reason": "TARGET_RELEASE_HAS_DELETED_CONTENT"},
                )
        else:
            article = db.scalar(
                select(Article).where(
                    Article.site_id == site_id,
                    Article.id == item.resource_id,
                )
            )
            if article is None or article.deleted_at is not None:
                raise ApiError(
                    409,
                    ErrorCode.CONFLICT,
                    details={"reason": "TARGET_RELEASE_HAS_DELETED_CONTENT"},
                )


def create_release(
    db: Session,
    actor: Actor,
    request: ReleaseCreateRequest,
    idempotency_key: str,
    request_id: str,
    settings: Settings | None = None,
) -> ReleaseView:
    now = _now()
    payload_hash = _hash_json({"operation": "release.create", "note": request.note})
    existing = _idempotent_release(db, actor, "release.create", idempotency_key, payload_hash, now)
    if existing is not None:
        return _release_view(db, existing)
    slot = _ensure_slot(db, actor.site_id)
    snapshots, manifest = _snapshot_content(
        db,
        actor,
        trigger="manual",
        slot=slot,
        note=request.note,
        settings=settings,
    )
    release = _insert_queued_release(
        db,
        actor,
        trigger="manual",
        note=request.note,
        snapshots=snapshots,
        manifest=manifest,
        slot=slot,
        target_release_id=None,
        request_id=request_id,
    )
    _record_idempotency(
        db,
        actor,
        operation="release.create",
        key=idempotency_key,
        request_hash=payload_hash,
        release=release,
        now=now,
    )
    committed = _commit_idempotent_command(
        db,
        actor,
        operation="release.create",
        key=idempotency_key,
        request_hash=payload_hash,
        now=now,
    )
    return _release_view(db, committed if committed is not None else release)


def list_releases(
    db: Session,
    actor: Actor,
    *,
    status: str | None,
    page: int,
    page_size: int,
) -> ReleaseList:
    filters = [Release.site_id == actor.site_id]
    if status:
        filters.append(Release.status == status)
    total = db.scalar(select(func.count()).select_from(Release).where(*filters)) or 0
    rows = db.scalars(
        select(Release)
        .where(*filters)
        .order_by(Release.created_at.desc(), Release.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return ReleaseList(
        items=[_release_view(db, row) for row in rows],
        pagination=Pagination(
            page=page,
            page_size=page_size,
            total=total,
            total_pages=(total + page_size - 1) // page_size,
        ),
    )


def get_release(db: Session, actor: Actor, release_id: uuid.UUID) -> ReleaseView:
    release = db.scalar(
        select(Release).where(
            Release.site_id == actor.site_id,
            Release.id == release_id,
        )
    )
    if release is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return _release_view(db, release)


def retry_release(
    db: Session,
    actor: Actor,
    release_id: uuid.UUID,
    request_id: str,
) -> ReleaseView:
    release = db.scalar(
        select(Release)
        .where(
            Release.site_id == actor.site_id,
            Release.id == release_id,
        )
        .with_for_update()
    )
    if release is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    if release.status != "failed":
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "RELEASE_NOT_FAILED"})
    slot = _ensure_slot(db, actor.site_id)
    release.status = "queued"
    release.version += 1
    release.base_slot_version = slot.version
    release.started_at = None
    release.finished_at = None
    release.error = None
    release.activation_state = "pending"
    db.add(
        JobRun(
            site_id=actor.site_id,
            kind="release_build",
            resource_type="release",
            resource_id=release.id,
            status="pending",
            idempotency_key=f"release:{release.id}:v{release.version}",
            expected_resource_version=release.version,
        )
    )
    db.add(_outbox_release(actor.site_id, release, f"release:{release.id}:v{release.version}"))
    add_audit_event(
        db,
        site_id=actor.site_id,
        actor_membership_id=actor.membership_id,
        actor_role=actor.role,
        action="release.retried",
        resource_type="release",
        resource_id=release.id,
        diff={"version": release.version},
        request_id=request_id,
    )
    db.commit()
    return _release_view(db, release)


def rollback_release(
    db: Session,
    actor: Actor,
    request: RollbackRequest,
    idempotency_key: str,
    request_id: str,
    settings: Settings | None = None,
) -> ReleaseView:
    now = _now()
    payload_hash = _hash_json(
        {
            "operation": "release.rollback",
            "target_release_id": str(request.target_release_id),
            "note": request.note,
        }
    )
    existing = _idempotent_release(
        db, actor, "release.rollback", idempotency_key, payload_hash, now
    )
    if existing is not None:
        return _release_view(db, existing)
    target = db.scalar(
        select(Release).where(
            Release.site_id == actor.site_id,
            Release.id == request.target_release_id,
        )
    )
    if target is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    if target.status != "succeeded":
        raise ApiError(
            412,
            ErrorCode.PRECONDITION_FAILED,
            details={"reason": "TARGET_RELEASE_NOT_SUCCEEDED"},
        )
    _assert_rollback_target_restorable(db, actor.site_id, target)
    slot = _ensure_slot(db, actor.site_id)
    snapshots, manifest = _snapshot_content(
        db,
        actor,
        trigger="rollback",
        slot=slot,
        note=request.note,
        target_release=target,
        settings=settings,
    )
    release = _insert_queued_release(
        db,
        actor,
        trigger="rollback",
        note=request.note,
        snapshots=snapshots,
        manifest=manifest,
        slot=slot,
        target_release_id=target.id,
        request_id=request_id,
    )
    _record_idempotency(
        db,
        actor,
        operation="release.rollback",
        key=idempotency_key,
        request_hash=payload_hash,
        release=release,
        now=now,
    )
    committed = _commit_idempotent_command(
        db,
        actor,
        operation="release.rollback",
        key=idempotency_key,
        request_hash=payload_hash,
        now=now,
    )
    return _release_view(db, committed if committed is not None else release)


def unpublish_page(
    db: Session,
    actor: Actor,
    page_id: uuid.UUID,
    note: str | None,
    request_id: str,
) -> PageDetail:
    slot = _ensure_slot(db, actor.site_id)
    page, revision, registry = content_service._page_row(
        db,
        actor.site_id,
        page_id,
        for_update=True,
    )
    if page.published_revision_id is None or page.status == "offline":
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "CONTENT_NOT_PUBLISHED"})
    snapshots = {}
    if slot.current_release_id:
        snapshots = _filter_publishable_snapshots(
            db,
            actor.site_id,
            _release_items(db, actor.site_id, slot.current_release_id),
        )
    snapshots.pop(("page", str(page.id)), None)
    slot.version += 1
    page.status = "offline"
    page.updated_at = _now()
    content_service._revoke_preview_tokens(db, actor.site_id, "page", page.id)
    manifest = _manifest(
        note=note,
        site=_site_snapshot(db, actor.site_id),
        snapshots=snapshots,
    )
    _insert_queued_release(
        db,
        actor,
        trigger="unpublish",
        note=note,
        snapshots=snapshots,
        manifest=manifest,
        slot=slot,
        target_release_id=None,
        request_id=request_id,
    )
    db.commit()
    return content_service._page_detail(page, revision, registry)


def unpublish_article(
    db: Session,
    actor: Actor,
    article_id: uuid.UUID,
    note: str | None,
    request_id: str,
) -> ArticleDetail:
    slot = _ensure_slot(db, actor.site_id)
    article, revision, registry, author = content_service._article_row(
        db, actor.site_id, article_id, for_update=True
    )
    if article.published_revision_id is None or article.status == "offline":
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "CONTENT_NOT_PUBLISHED"})
    snapshots = {}
    if slot.current_release_id:
        snapshots = _filter_publishable_snapshots(
            db,
            actor.site_id,
            _release_items(db, actor.site_id, slot.current_release_id),
        )
    snapshots.pop(("article", str(article.id)), None)
    slot.version += 1
    article.status = "offline"
    article.updated_at = _now()
    content_service._revoke_preview_tokens(db, actor.site_id, "article", article.id)
    manifest = _manifest(
        note=note,
        site=_site_snapshot(db, actor.site_id),
        snapshots=snapshots,
    )
    _insert_queued_release(
        db,
        actor,
        trigger="unpublish",
        note=note,
        snapshots=snapshots,
        manifest=manifest,
        slot=slot,
        target_release_id=None,
        request_id=request_id,
    )
    db.commit()
    return content_service._article_detail(db, article, revision, registry, author)


def _preview_token(
    settings: Settings,
    *,
    resource_type: str,
    resource_id: uuid.UUID,
    resource_revision_id: uuid.UUID,
    expires_at: datetime,
) -> str:
    payload = (
        f"{settings.site_id}:{resource_type}:{resource_id}:"
        f"{resource_revision_id}:{int(expires_at.timestamp())}:{uuid.uuid4().hex}"
    )
    signature = hmac.new(
        settings.secret_key.encode("utf-8"),
        payload.encode("utf-8"),
        hashlib.sha256,
    ).digest()
    return (
        base64.urlsafe_b64encode(payload.encode("utf-8")).decode("ascii").rstrip("=")
        + "."
        + base64.urlsafe_b64encode(signature).decode("ascii").rstrip("=")
    )


def create_page_preview(
    db: Session,
    actor: Actor,
    page_id: uuid.UUID,
    settings: Settings,
) -> PreviewLink:
    page, revision, _ = content_service._page_row(db, actor.site_id, page_id)
    content_service._enforce_owner(actor, page.owner_id)
    return _create_preview(
        db,
        actor,
        settings,
        "page",
        page.id,
        revision.id,
        revision.revision_number,
    )


def create_article_preview(
    db: Session,
    actor: Actor,
    article_id: uuid.UUID,
    settings: Settings,
) -> PreviewLink:
    article, revision, _, _ = content_service._article_row(db, actor.site_id, article_id)
    content_service._enforce_owner(actor, article.author_id)
    return _create_preview(
        db,
        actor,
        settings,
        "article",
        article.id,
        revision.id,
        revision.revision_number,
    )


def _create_preview(
    db: Session,
    actor: Actor,
    settings: Settings,
    resource_type: Literal["page", "article"],
    resource_id: uuid.UUID,
    resource_revision_id: uuid.UUID,
    revision_number: int,
) -> PreviewLink:
    expires_at = _now() + timedelta(seconds=settings.preview_token_ttl_seconds)
    token = _preview_token(
        settings,
        resource_type=resource_type,
        resource_id=resource_id,
        resource_revision_id=resource_revision_id,
        expires_at=expires_at,
    )
    db.add(
        PreviewToken(
            site_id=actor.site_id,
            resource_type=resource_type,
            resource_id=resource_id,
            resource_revision_id=resource_revision_id,
            revision_number=revision_number,
            token_hash=_hash_bytes(token.encode("utf-8")),
            expires_at=expires_at,
            created_by=actor.membership_id,
        )
    )
    add_audit_event(
        db,
        site_id=actor.site_id,
        actor_membership_id=actor.membership_id,
        actor_role=actor.role,
        action="preview.created",
        resource_type=resource_type,
        resource_id=resource_id,
        request_id=current_request_id(),
        diff={
            "revision_number": revision_number,
            "expires_at": expires_at.isoformat(),
        },
    )
    db.commit()
    return PreviewLink(
        url=f"{settings.preview_base_url.rstrip('/')}/{resource_type}/{resource_id}",
        token=token,
        expires_at=expires_at,
        resource_type=resource_type,
        resource_id=str(resource_id),
    )


def _verify_preview_token(
    db: Session,
    settings: Settings,
    token: str,
) -> PreviewToken:
    try:
        encoded_payload, encoded_signature = token.split(".", 1)
        payload = base64.urlsafe_b64decode(
            encoded_payload + "=" * (-len(encoded_payload) % 4)
        ).decode("utf-8")
        signature = base64.urlsafe_b64decode(
            encoded_signature + "=" * (-len(encoded_signature) % 4)
        )
        (
            site_id,
            resource_type,
            resource_id,
            resource_revision_id,
            expires_text,
            _nonce,
        ) = payload.split(":", 5)
        expected = hmac.new(
            settings.secret_key.encode("utf-8"),
            payload.encode("utf-8"),
            hashlib.sha256,
        ).digest()
        if (
            not hmac.compare_digest(signature, expected)
            or uuid.UUID(site_id) != settings.site_id
            or int(expires_text) < int(_now().timestamp())
        ):
            raise ValueError
    except (ValueError, UnicodeDecodeError, binascii.Error) as exc:
        raise ApiError(
            401, ErrorCode.UNAUTHENTICATED, details={"reason": "PREVIEW_INVALID"}
        ) from exc
    # 数据库摘要绑定资源、修订和过期时间，令牌即使签名有效也必须命中未撤销记录。
    row = db.scalar(
        select(PreviewToken).where(
            PreviewToken.site_id == settings.site_id,
            PreviewToken.token_hash == _hash_bytes(token.encode("utf-8")),
            PreviewToken.resource_type == resource_type,
            PreviewToken.resource_id == uuid.UUID(resource_id),
            PreviewToken.resource_revision_id == uuid.UUID(resource_revision_id),
            PreviewToken.expires_at > _now(),
            PreviewToken.revoked_at.is_(None),
        )
    )
    if row is None:
        raise ApiError(401, ErrorCode.UNAUTHENTICATED, details={"reason": "PREVIEW_INVALID"})
    return row


def resolve_preview_html(
    db: Session,
    settings: Settings,
    token: str,
    *,
    expected_resource_type: str | None = None,
    expected_resource_id: uuid.UUID | None = None,
) -> bytes:
    preview = _verify_preview_token(db, settings, token)
    if (expected_resource_type is not None and preview.resource_type != expected_resource_type) or (
        expected_resource_id is not None and preview.resource_id != expected_resource_id
    ):
        raise ApiError(
            401,
            ErrorCode.UNAUTHENTICATED,
            details={"reason": "PREVIEW_INVALID"},
        )
    site = _site_snapshot(db, settings.site_id)
    if preview.resource_type == "page":
        page_row = db.execute(
            select(Page, PageRevision, ContentPath)
            .join(
                PageRevision,
                (PageRevision.site_id == Page.site_id)
                & (PageRevision.id == preview.resource_revision_id),
            )
            .join(
                ContentPath,
                (ContentPath.site_id == Page.site_id)
                & (ContentPath.resource_type == "page")
                & (ContentPath.resource_id == Page.id),
            )
            .where(
                Page.site_id == settings.site_id,
                Page.id == preview.resource_id,
                Page.deleted_at.is_(None),
            )
        ).one_or_none()
        if page_row is None:
            raise ApiError(
                401,
                ErrorCode.UNAUTHENTICATED,
                details={"reason": "PREVIEW_INVALID"},
            )
        page, page_revision, registry = page_row
        snapshot = _page_snapshot(
            page,
            page_revision,
            registry.path,
            page.published_at,
        )
    else:
        article_row = db.execute(
            select(Article, ArticleRevision, ContentPath)
            .join(
                ArticleRevision,
                (ArticleRevision.site_id == Article.site_id)
                & (ArticleRevision.id == preview.resource_revision_id),
            )
            .join(
                ContentPath,
                (ContentPath.site_id == Article.site_id)
                & (ContentPath.resource_type == "article")
                & (ContentPath.resource_id == Article.id),
            )
            .where(
                Article.site_id == settings.site_id,
                Article.id == preview.resource_id,
                Article.deleted_at.is_(None),
            )
        ).one_or_none()
        if article_row is None:
            raise ApiError(
                401,
                ErrorCode.UNAUTHENTICATED,
                details={"reason": "PREVIEW_INVALID"},
            )
        article, article_revision, registry = article_row
        snapshot = _article_snapshot(
            db,
            article,
            article_revision,
            registry.path,
            article.published_at,
            settings,
        )
    if preview.resource_type == "article":
        snapshot["body_html"] = content_service.sanitize_html(str(snapshot.get("body_html", "")))
    html = SimpleTemplateRenderer().render_preview(site=site, snapshot=snapshot)
    preview_role = db.scalar(
        select(SiteMembership.role).where(
            SiteMembership.site_id == settings.site_id,
            SiteMembership.id == preview.created_by,
        )
    )
    add_audit_event(
        db,
        site_id=settings.site_id,
        actor_membership_id=preview.created_by,
        actor_role=preview_role,
        action="preview.accessed",
        resource_type=preview.resource_type,
        resource_id=preview.resource_id,
        request_id=current_request_id(),
        diff={"path": snapshot["path"]},
    )
    db.commit()
    return html
