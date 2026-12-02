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

from sqlalchemy import delete, select, update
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
        _repair_slot_after_failed_activation(db, release)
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


class ApiErrorLike(Exception):
    pass


class StaleActivation(Exception):
    pass


def _lock_release_and_job(
    db: Session,
    claim: ReleaseJobClaim,
) -> tuple[Release, JobRun]:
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
    return release, job


def _lock_publish_slot(db: Session, site_id: uuid.UUID) -> PublishSlot:
    slot = db.scalar(
        select(PublishSlot)
        .where(
            PublishSlot.site_id == site_id,
            PublishSlot.slot_key == "default",
        )
        .with_for_update()
    )
    if slot is None:
        raise ApiErrorLike("PUBLISH_SLOT_MISSING")
    return slot


def _assert_release_items_available(db: Session, release: Release) -> None:
    items = db.scalars(
        select(ReleaseItem).where(
            ReleaseItem.site_id == release.site_id,
            ReleaseItem.release_id == release.id,
        )
    ).all()
    for item in items:
        if item.resource_type == "page":
            page = db.scalar(
                select(Page)
                .where(
                    Page.site_id == release.site_id,
                    Page.id == item.resource_id,
                )
                .with_for_update()
            )
            if page is None or page.deleted_at is not None:
                raise StaleActivation("RELEASE_ITEM_DELETED")
            if release.trigger != "rollback" and page.status == "offline":
                raise StaleActivation("RELEASE_ITEM_OFFLINE")
        else:
            article = db.scalar(
                select(Article)
                .where(
                    Article.site_id == release.site_id,
                    Article.id == item.resource_id,
                )
                .with_for_update()
            )
            if article is None or article.deleted_at is not None:
                raise StaleActivation("RELEASE_ITEM_DELETED")
            if release.trigger != "rollback" and article.status == "offline":
                raise StaleActivation("RELEASE_ITEM_OFFLINE")


def _verify_files(
    root: Path,
    artifacts: list[tuple[str, bytes, int]],
) -> None:
    for url_path, expected_hash, expected_size in artifacts:
        stored = root / url_path
        if not stored.is_file():
            raise ValueError(f"缺少发布产物 {url_path}")
        content = stored.read_bytes()
        if len(content) != expected_size:
            raise ValueError(f"发布产物大小不匹配 {url_path}")
        if hashlib.sha256(content).digest() != expected_hash:
            raise ValueError(f"发布产物哈希不匹配 {url_path}")


def _switch_current_pointer(release_root: Path, final_dir: Path) -> None:
    current = release_root / "current"
    temporary_link = release_root / f".current-{uuid.uuid4().hex}"
    try:
        os.symlink(final_dir, temporary_link, target_is_directory=True)
        os.replace(temporary_link, current)
    except OSError:
        temporary_link.unlink(missing_ok=True)
        raise
    if current.resolve() != final_dir.resolve():
        raise OSError("current 指针校验失败")


def _stage_activation(
    db: Session,
    claim: ReleaseJobClaim,
    *,
    artifact_root: str,
    artifacts: list[RenderArtifact],
) -> None:
    slot = _lock_publish_slot(db, claim.site_id)
    release, _ = _lock_release_and_job(db, claim)
    _assert_release_items_available(db, release)
    # 数据库 CAS 是激活提交点；成功后仍保持 running/pending，等待文件指针确认。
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
    if slot_result.rowcount != 1 and slot.current_release_id != release.id:
        raise StaleActivation("STALE_RELEASE")
    release.artifact_root = artifact_root
    release.activation_state = "pending"
    release.error = None
    db.execute(
        delete(ReleaseArtifact).where(
            ReleaseArtifact.site_id == claim.site_id,
            ReleaseArtifact.release_id == release.id,
        )
    )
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
    db.commit()


def _publish_content(
    db: Session,
    site_id: uuid.UUID,
    release: Release,
    finished: datetime,
) -> None:
    items = db.scalars(
        select(ReleaseItem).where(
            ReleaseItem.site_id == site_id,
            ReleaseItem.release_id == release.id,
        )
    ).all()
    included: set[tuple[str, uuid.UUID]] = set()
    for item in items:
        included.add((item.resource_type, item.resource_id))
        if item.resource_type == "page":
            page = db.scalar(
                select(Page).where(
                    Page.site_id == site_id,
                    Page.id == item.resource_id,
                    Page.deleted_at.is_(None),
                )
            )
            if page is not None:
                page.published_revision_id = item.revision_id
                page.published_revision = item.revision_number
                page.published_at = page.published_at or finished
                if page.current_revision_id == item.revision_id and (
                    release.trigger == "rollback" or page.status != "offline"
                ):
                    page.status = "published"
        else:
            article = db.scalar(
                select(Article).where(
                    Article.site_id == site_id,
                    Article.id == item.resource_id,
                    Article.deleted_at.is_(None),
                )
            )
            if article is not None:
                article.published_revision_id = item.revision_id
                article.published_revision = item.revision_number
                article.published_at = article.published_at or finished
                if article.current_revision_id == item.revision_id and (
                    release.trigger == "rollback" or article.status != "offline"
                ):
                    article.status = "published"
    if release.trigger == "rollback":
        pages = db.scalars(
            select(Page).where(
                Page.site_id == site_id,
                Page.published_revision_id.is_not(None),
            )
        ).all()
        for page in pages:
            if ("page", page.id) not in included:
                page.status = "offline"
        articles = db.scalars(
            select(Article).where(
                Article.site_id == site_id,
                Article.published_revision_id.is_not(None),
            )
        ).all()
        for article in articles:
            if ("article", article.id) not in included:
                article.status = "offline"


def _publish_events(
    db: Session,
    site_id: uuid.UUID,
    release_id: uuid.UUID,
    finished: datetime,
) -> None:
    events = db.scalars(
        select(OutboxEvent).where(
            OutboxEvent.site_id == site_id,
            OutboxEvent.aggregate_type == "release",
            OutboxEvent.aggregate_id == release_id,
        )
    ).all()
    for event in events:
        event.status = "published"
        event.published_at = finished
        event.last_error = None


def _repair_slot_after_failed_activation(db: Session, release: Release) -> None:
    slot = db.scalar(
        select(PublishSlot)
        .where(
            PublishSlot.site_id == release.site_id,
            PublishSlot.slot_key == "default",
        )
        .with_for_update()
    )
    if slot is None or slot.current_release_id != release.id:
        return
    previous = db.scalar(
        select(Release)
        .where(
            Release.site_id == release.site_id,
            Release.id != release.id,
            Release.status == "succeeded",
            Release.activation_state == "active",
        )
        .order_by(Release.finished_at.desc(), Release.created_at.desc(), Release.id.desc())
    )
    slot.current_release_id = previous.id if previous is not None else None
    slot.updated_at = _now()


def _release_artifacts(
    db: Session,
    site_id: uuid.UUID,
    release_id: uuid.UUID,
) -> list[ReleaseArtifact]:
    return list(
        db.scalars(
            select(ReleaseArtifact).where(
                ReleaseArtifact.site_id == site_id,
                ReleaseArtifact.release_id == release_id,
            )
        ).all()
    )


def _rollback_artifacts(
    db: Session,
    release: Release,
    settings: Settings,
) -> list[RenderArtifact]:
    if release.target_release_id is None:
        raise ValueError("回滚批次缺少目标 release")
    target = db.scalar(
        select(Release).where(
            Release.site_id == release.site_id,
            Release.id == release.target_release_id,
            Release.status == "succeeded",
        )
    )
    if target is None or target.artifact_root is None:
        raise ValueError("回滚目标批次不可用")
    rows = _release_artifacts(db, release.site_id, target.id)
    if not rows:
        raise ValueError("回滚目标产物记录缺失")
    target_root = settings.release_root / target.artifact_root
    artifacts: list[RenderArtifact] = []
    for row in rows:
        stored = target_root / row.url_path
        content = stored.read_bytes()
        if len(content) != row.size_bytes or hashlib.sha256(content).digest() != row.sha256:
            raise ValueError(f"回滚目标产物校验失败 {row.url_path}")
        artifacts.append(
            RenderArtifact(
                url_path=row.url_path,
                artifact_type=row.artifact_type,
                content=content,
            )
        )
    return artifacts


def _confirm_activation(
    db: Session,
    claim: ReleaseJobClaim,
    settings: Settings,
) -> datetime:
    slot = _lock_publish_slot(db, claim.site_id)
    release, job = _lock_release_and_job(db, claim)
    if slot.current_release_id != release.id:
        raise StaleActivation("STALE_ACTIVATION")
    if slot.version != release.base_slot_version + 1:
        raise StaleActivation("STALE_ACTIVATION_VERSION")
    _assert_release_items_available(db, release)
    if release.artifact_root is None:
        raise ApiErrorLike("ARTIFACT_ROOT_MISSING")
    artifact_rows = _release_artifacts(db, claim.site_id, release.id)
    if not artifact_rows:
        raise ApiErrorLike("ARTIFACTS_MISSING")
    final_dir = settings.release_root / release.artifact_root
    _verify_files(
        final_dir,
        [(artifact.url_path, artifact.sha256, artifact.size_bytes) for artifact in artifact_rows],
    )
    _switch_current_pointer(settings.release_root, final_dir)
    finished = _now()
    release.status = "succeeded"
    release.finished_at = finished
    release.activation_state = "active"
    release.error = None
    job.status = "succeeded"
    job.finished_at = finished
    job.lease_until = None
    _publish_content(db, claim.site_id, release, finished)
    _publish_events(db, claim.site_id, release.id, finished)
    db.commit()
    return finished


def _mark_activation_unknown(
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
    if job is not None and job.lease_generation == claim.generation:
        job.status = "failed"
        job.last_error = message[:1000]
        job.finished_at = _now()
        job.lease_until = None
    if (
        release is not None
        and release.version == claim.expected_release_version
        and release.status == "running"
    ):
        release.activation_state = "unknown"
        release.error = message[:2000]
        release.finished_at = None
    for event in db.scalars(
        select(OutboxEvent).where(
            OutboxEvent.site_id == claim.site_id,
            OutboxEvent.aggregate_type == "release",
            OutboxEvent.aggregate_id == claim.release_id,
            OutboxEvent.status == "claimed",
        )
    ).all():
        event.last_error = message[:1000]
    db.commit()


def reconcile_unknown_activations(
    db: Session,
    settings: Settings,
) -> int:
    releases = db.scalars(
        select(Release)
        .where(Release.activation_state == "unknown")
        .order_by(Release.created_at, Release.id)
    ).all()
    repaired = 0
    for release in releases:
        release_id = release.id
        slot = _lock_publish_slot(db, release.site_id)
        locked_release = db.scalar(
            select(Release)
            .where(
                Release.site_id == release.site_id,
                Release.id == release_id,
            )
            .with_for_update()
        )
        if locked_release is None:
            db.rollback()
            continue
        release = locked_release
        artifacts = _release_artifacts(db, release.site_id, release.id)
        job = db.scalar(
            select(JobRun)
            .where(
                JobRun.site_id == release.site_id,
                JobRun.resource_id == release.id,
                JobRun.expected_resource_version == release.version,
            )
            .order_by(JobRun.created_at.desc(), JobRun.id.desc())
            .with_for_update()
        )
        if slot.current_release_id != release.id or release.artifact_root is None or not artifacts:
            release.status = "failed"
            release.activation_state = "failed"
            release.error = "RECONCILE_STALE_OR_INCOMPLETE"
            release.finished_at = _now()
            _repair_slot_after_failed_activation(db, release)
            if job is not None:
                job.status = "failed"
                job.last_error = release.error
                job.lease_until = None
                job.finished_at = _now()
            db.commit()
            continue
        _assert_release_items_available(db, release)
        final_dir = settings.release_root / release.artifact_root
        try:
            _verify_files(
                final_dir,
                [
                    (artifact.url_path, artifact.sha256, artifact.size_bytes)
                    for artifact in artifacts
                ],
            )
            _switch_current_pointer(settings.release_root, final_dir)
        except (OSError, ValueError) as exc:
            # 产物无法校验或指针无法落位时，该批次不可能再完成；回退 slot 并终止未知状态。
            release.status = "failed"
            release.activation_state = "failed"
            release.error = f"RECONCILE_FAILED: {exc}"[:2000]
            release.finished_at = _now()
            _repair_slot_after_failed_activation(db, release)
            if job is not None:
                job.status = "failed"
                job.last_error = release.error
                job.lease_until = None
                job.finished_at = _now()
            for event in db.scalars(
                select(OutboxEvent).where(
                    OutboxEvent.site_id == release.site_id,
                    OutboxEvent.aggregate_type == "release",
                    OutboxEvent.aggregate_id == release.id,
                    OutboxEvent.status == "claimed",
                )
            ).all():
                event.status = "failed"
                event.last_error = release.error
            db.commit()
            repaired += 1
            continue
        finished = _now()
        release.status = "succeeded"
        release.activation_state = "active"
        release.error = None
        release.finished_at = finished
        if job is not None:
            job.status = "succeeded"
            job.last_error = None
            job.lease_until = None
            job.finished_at = finished
        _publish_content(db, release.site_id, release, finished)
        _publish_events(db, release.site_id, release.id, finished)
        db.commit()
        repaired += 1
    return repaired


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
        artifacts = (
            _rollback_artifacts(db, release, settings)
            if release.trigger == "rollback"
            else selected_renderer.render(
                release_id=str(release.id),
                site=site,
                items=item_data,
            )
        )
        temp_dir.mkdir(parents=True, exist_ok=False)
        _write_artifacts(temp_dir, artifacts)
        final_dir.parent.mkdir(parents=True, exist_ok=True)
        if final_dir.exists():
            shutil.rmtree(temp_dir, ignore_errors=True)
        else:
            os.replace(temp_dir, final_dir)
        _verify_files(
            final_dir,
            [
                (
                    artifact.url_path,
                    hashlib.sha256(artifact.content).digest(),
                    len(artifact.content),
                )
                for artifact in artifacts
            ],
        )
    except Exception as exc:
        shutil.rmtree(temp_dir, ignore_errors=True)
        _mark_failure(db, claim, f"{type(exc).__name__}: {exc}")
        return False

    try:
        _stage_activation(
            db,
            claim,
            artifact_root=artifact_root,
            artifacts=artifacts,
        )
    except Exception as exc:
        _mark_failure(db, claim, f"{type(exc).__name__}: {exc}")
        return False

    try:
        _confirm_activation(db, claim, settings)
    except StaleActivation as exc:
        _mark_failure(db, claim, f"{type(exc).__name__}: {exc}")
        return False
    except Exception as exc:
        _mark_activation_unknown(db, claim, f"{type(exc).__name__}: {exc}")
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
        recover_expired_release_jobs(db)
        reconcile_unknown_activations(db, settings)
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
