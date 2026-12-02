"""发布 Worker：租约领取、SSG 构建、CAS 激活和过期恢复。"""

from __future__ import annotations

import hashlib
import os
import shutil
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, Protocol, cast

from sqlalchemy import select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session, sessionmaker

from app.cms.publishing.renderer import RenderArtifact, SimpleTemplateRenderer, StaticRenderer
from app.config import Settings, get_settings
from app.db import get_session_factory
from app.models import (
    Article,
    JobRun,
    OutboxEvent,
    Page,
    PublishSlot,
    Release,
    ReleaseArtifact,
    ReleaseItem,
)


def _now() -> datetime:
    return datetime.now(UTC)


class CacheInvalidator(Protocol):
    def invalidate(self, site_id: uuid.UUID, release_id: uuid.UUID) -> None: ...


class NoopCacheInvalidator:
    def invalidate(self, site_id: uuid.UUID, release_id: uuid.UUID) -> None:
        del site_id, release_id


@dataclass(frozen=True)
class ReleaseJobClaim:
    site_id: uuid.UUID
    job_id: uuid.UUID
    release_id: uuid.UUID
    generation: int
    attempt: int
    expected_release_version: int
    lease_until: datetime


def claim_next_release_job(
    db: Session,
    settings: Settings,
    *,
    worker_id: str,
    now: datetime | None = None,
) -> ReleaseJobClaim | None:
    current = now or _now()
    job = db.scalar(
        select(JobRun)
        .where(
            JobRun.kind == "release_build",
            JobRun.status == "pending",
        )
        .order_by(JobRun.created_at, JobRun.id)
        .with_for_update(skip_locked=True)
    )
    if job is None:
        return None
    release = db.scalar(
        select(Release)
        .where(
            Release.site_id == job.site_id,
            Release.id == job.resource_id,
        )
        .with_for_update()
    )
    if release is None:
        job.status = "failed"
        job.last_error = "RELEASE_NOT_FOUND"
        db.commit()
        return None
    job.status = "running"
    job.attempt += 1
    job.lease_owner = worker_id
    job.lease_until = current + timedelta(seconds=settings.release_lease_seconds)
    job.lease_generation += 1
    job.started_at = current
    release.status = "running"
    release.started_at = current
    release.error = None
    outbox = db.scalar(
        select(OutboxEvent)
        .where(
            OutboxEvent.site_id == release.site_id,
            OutboxEvent.aggregate_type == "release",
            OutboxEvent.aggregate_id == release.id,
            OutboxEvent.status == "pending",
        )
        .order_by(OutboxEvent.created_at)
        .with_for_update()
    )
    if outbox is not None:
        outbox.status = "claimed"
        outbox.claimed_at = current
        outbox.attempt += 1
    db.commit()
    return ReleaseJobClaim(
        site_id=job.site_id,
        job_id=job.id,
        release_id=release.id,
        generation=job.lease_generation,
        attempt=job.attempt,
        expected_release_version=release.version,
        lease_until=cast_datetime(job.lease_until),
    )


def cast_datetime(value: datetime | None) -> datetime:
    if value is None:
        raise RuntimeError("claim 缺少 lease_until")
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def recover_expired_release_jobs(
    db: Session,
    *,
    now: datetime | None = None,
) -> int:
    current = now or _now()
    jobs = db.scalars(
        select(JobRun)
        .where(
            JobRun.kind == "release_build",
            JobRun.status == "running",
            JobRun.lease_until.is_not(None),
            JobRun.lease_until <= current,
        )
        .with_for_update()
    ).all()
    for job in jobs:
        job.status = "pending"
        job.lease_owner = None
        job.lease_until = None
        job.last_error = "LEASE_EXPIRED"
        release = db.scalar(
            select(Release)
            .where(
                Release.site_id == job.site_id,
                Release.id == job.resource_id,
            )
            .with_for_update()
        )
        if release is not None:
            release.status = "queued"
            release.started_at = None
        events = db.scalars(
            select(OutboxEvent).where(
                OutboxEvent.site_id == job.site_id,
                OutboxEvent.aggregate_type == "release",
                OutboxEvent.aggregate_id == job.resource_id,
                OutboxEvent.status == "claimed",
            )
        ).all()
        for event in events:
            event.status = "pending"
            event.claimed_at = None
    db.commit()
    return len(jobs)


def _write_artifacts(root: Path, artifacts: list[RenderArtifact]) -> None:
    for artifact in artifacts:
        relative = Path(artifact.url_path)
        # 可插拔渲染器不得通过绝对路径或 .. 将文件写出发布目录。
        if relative.is_absolute() or ".." in relative.parts:
            raise ValueError("artifact path escapes release directory")
        target = root / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(artifact.content)


def _mark_failure(
    db: Session,
    claim: ReleaseJobClaim,
    message: str,
) -> None:
    db.rollback()
    job = db.scalar(
        select(JobRun).where(
            JobRun.site_id == claim.site_id,
            JobRun.id == claim.job_id,
        )
    )
    release = db.scalar(
        select(Release).where(
            Release.site_id == claim.site_id,
            Release.id == claim.release_id,
        )
    )
    # 重放或租约丢失的调用不能把已成功任务降级为失败。
    if job is None or job.lease_generation != claim.generation or job.status != "running":
        db.rollback()
        return
    job.status = "failed"
    job.last_error = message[:1000]
    job.finished_at = _now()
    job.lease_until = None
    if (
        release is not None
        and release.version == claim.expected_release_version
        and release.status == "running"
    ):
        release.status = "failed"
        release.error = message[:2000]
        release.finished_at = _now()
        release.activation_state = "failed"
    events = db.scalars(
        select(OutboxEvent).where(
            OutboxEvent.site_id == claim.site_id,
            OutboxEvent.aggregate_type == "release",
            OutboxEvent.aggregate_id == claim.release_id,
            OutboxEvent.status == "claimed",
        )
    ).all()
    for event in events:
        event.status = "failed"
        event.last_error = message[:1000]
    db.commit()


def _activate(
    db: Session,
    claim: ReleaseJobClaim,
    *,
    artifact_root: str,
    artifacts: list[RenderArtifact],
) -> datetime:
    release = db.scalar(
        select(Release)
        .where(
            Release.site_id == claim.site_id,
            Release.id == claim.release_id,
        )
        .with_for_update()
    )
    job = db.scalar(
        select(JobRun)
        .where(
            JobRun.site_id == claim.site_id,
            JobRun.id == claim.job_id,
        )
        .with_for_update()
    )
    if (
        release is None
        or job is None
        or job.lease_generation != claim.generation
        or job.status != "running"
        or release.version != claim.expected_release_version
    ):
        raise ApiErrorLike("WORKER_LEASE_LOST")
    # 仅允许持有同一租约代际且基于最新 slot version 的构建激活线上指针。
    slot_result = cast(
        CursorResult[Any],
        db.execute(
            update(PublishSlot)
            .where(
                PublishSlot.site_id == claim.site_id,
                PublishSlot.slot_key == "default",
                PublishSlot.version == release.base_slot_version,
            )
            .values(
                current_release_id=release.id,
                version=PublishSlot.version + 1,
                updated_at=_now(),
            )
        ),
    )
    if slot_result.rowcount != 1:
        raise ApiErrorLike("STALE_RELEASE")
    finished = _now()
    release.status = "succeeded"
    release.finished_at = finished
    release.artifact_root = artifact_root
    release.activation_state = "active"
    release.error = None
    job.status = "succeeded"
    job.finished_at = finished
    job.lease_until = None
    for artifact in artifacts:
        content_hash = hashlib.sha256(artifact.content).digest()
        db.add(
            ReleaseArtifact(
                site_id=claim.site_id,
                release_id=release.id,
                artifact_type=artifact.artifact_type,
                url_path=artifact.url_path[:255],
                storage_key=f"{claim.generation}/{artifact.url_path}"[:255],
                sha256=content_hash,
                size_bytes=len(artifact.content),
            )
        )
    items = db.scalars(
        select(ReleaseItem).where(
            ReleaseItem.site_id == claim.site_id,
            ReleaseItem.release_id == release.id,
        )
    ).all()
    included: set[tuple[str, uuid.UUID]] = set()
    for item in items:
        included.add((item.resource_type, item.resource_id))
        if item.resource_type == "page":
            page = db.scalar(
                select(Page).where(
                    Page.site_id == claim.site_id,
                    Page.id == item.resource_id,
                )
            )
            if page is not None:
                page.published_revision_id = item.revision_id
                page.published_revision = item.revision_number
                page.published_at = page.published_at or finished
                if page.current_revision_id == item.revision_id:
                    page.status = "published"
        else:
            article = db.scalar(
                select(Article).where(
                    Article.site_id == claim.site_id,
                    Article.id == item.resource_id,
                )
            )
            if article is not None:
                article.published_revision_id = item.revision_id
                article.published_revision = item.revision_number
                article.published_at = article.published_at or finished
                if article.current_revision_id == item.revision_id:
                    article.status = "published"
    if release.trigger == "rollback":
        pages = db.scalars(
            select(Page).where(
                Page.site_id == claim.site_id,
                Page.published_revision_id.is_not(None),
            )
        ).all()
        for page in pages:
            if ("page", page.id) not in included:
                page.status = "offline"
        articles = db.scalars(
            select(Article).where(
                Article.site_id == claim.site_id,
                Article.published_revision_id.is_not(None),
            )
        ).all()
        for article in articles:
            if ("article", article.id) not in included:
                article.status = "offline"
    events = db.scalars(
        select(OutboxEvent).where(
            OutboxEvent.site_id == claim.site_id,
            OutboxEvent.aggregate_type == "release",
            OutboxEvent.aggregate_id == release.id,
        )
    ).all()
    for event in events:
        event.status = "published"
        event.published_at = finished
        event.last_error = None
    db.commit()
    return finished


class ApiErrorLike(Exception):
    pass


def process_claimed_release(
    db: Session,
    claim: ReleaseJobClaim,
    settings: Settings,
    *,
    renderer: StaticRenderer | None = None,
    cache_invalidator: CacheInvalidator | None = None,
) -> bool:
    selected_renderer = renderer or SimpleTemplateRenderer()
    cache = cache_invalidator or NoopCacheInvalidator()
    release = db.scalar(
        select(Release).where(
            Release.site_id == claim.site_id,
            Release.id == claim.release_id,
        )
    )
    if release is None:
        _mark_failure(db, claim, "RELEASE_NOT_FOUND")
        return False
    items = db.scalars(
        select(ReleaseItem)
        .where(
            ReleaseItem.site_id == claim.site_id,
            ReleaseItem.release_id == claim.release_id,
        )
        .order_by(ReleaseItem.path)
    ).all()
    item_data = [
        {
            "resource_type": item.resource_type,
            "resource_id": str(item.resource_id),
            "revision_id": str(item.revision_id),
            "path": item.path,
            "snapshot": item.snapshot,
        }
        for item in items
    ]
    site = release.snapshot_manifest.get("site", {})
    db.rollback()
    artifact_root = f"{release.id}/attempt-{claim.attempt}-generation-{claim.generation}"
    final_dir = settings.release_root / artifact_root
    temp_dir = settings.release_root / f".tmp-{release.id}-{uuid.uuid4().hex}"
    try:
        artifacts = selected_renderer.render(
            release_id=str(release.id),
            site=site,
            items=item_data,
        )
        temp_dir.mkdir(parents=True, exist_ok=False)
        _write_artifacts(temp_dir, artifacts)
        final_dir.parent.mkdir(parents=True, exist_ok=True)
        if final_dir.exists():
            shutil.rmtree(temp_dir, ignore_errors=True)
        else:
            os.replace(temp_dir, final_dir)
        _activate(
            db,
            claim,
            artifact_root=artifact_root,
            artifacts=artifacts,
        )
    except Exception as exc:
        shutil.rmtree(temp_dir, ignore_errors=True)
        _mark_failure(db, claim, f"{type(exc).__name__}: {exc}")
        return False

    current = settings.release_root / "current"
    temporary_link = settings.release_root / f".current-{uuid.uuid4().hex}"
    try:
        os.symlink(final_dir, temporary_link, target_is_directory=True)
        os.replace(temporary_link, current)
    except OSError as exc:
        db.execute(
            update(Release)
            .where(
                Release.site_id == claim.site_id,
                Release.id == claim.release_id,
            )
            .values(activation_state="unknown", error=f"POINTER_SYNC_FAILED: {exc}"[:2000])
        )
        db.commit()
        return False
    cache.invalidate(claim.site_id, claim.release_id)
    return True


def process_next_release(
    session_factory: sessionmaker[Session],
    settings: Settings,
    *,
    worker_id: str = "release-worker",
    renderer: StaticRenderer | None = None,
    cache_invalidator: CacheInvalidator | None = None,
) -> bool:
    with session_factory() as db:
        claim = claim_next_release_job(db, settings, worker_id=worker_id)
    if claim is None:
        return False
    with session_factory() as db:
        return process_claimed_release(
            db,
            claim,
            settings,
            renderer=renderer,
            cache_invalidator=cache_invalidator,
        )


def main() -> int:
    settings = get_settings()
    factory = get_session_factory()
    processed = 0
    while process_next_release(factory, settings):
        processed += 1
    print(f"processed={processed}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
