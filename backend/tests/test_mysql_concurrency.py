"""使用真实 MySQL 验证发布 CAS 与租约接管的并发边界。"""

from __future__ import annotations

import os
import threading
import time
import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session, sessionmaker

from app.cms.publishing import service as publishing_service
from app.cms.publishing import worker
from app.cms.publishing.renderer import RenderArtifact, SimpleTemplateRenderer
from app.config import Settings
from app.db import Base
from app.errors import ApiError, ErrorCode
from app.models import (
    Channel,
    ContentPath,
    JobRun,
    Page,
    PageRevision,
    PublishSlot,
    Release,
    ReleaseArtifact,
    Site,
    SiteMembership,
    SiteNavigation,
    User,
)
from app.schemas import ReleaseCreateRequest
from app.security.service import Actor
from app.shared_runtime import (
    consume_rate_limit,
    read_public_cache,
    write_public_cache,
)

MYSQL_URL = os.environ.get("CMS_TEST_MYSQL_URL")
pytestmark = [
    pytest.mark.mysql,
    pytest.mark.skipif(
        not MYSQL_URL,
        reason="CMS_TEST_MYSQL_URL 未设置；真实并发门禁由 mysql-migrations job 执行",
    ),
]


@pytest.fixture()
def mysql_engine() -> Iterator[Engine]:
    assert MYSQL_URL is not None
    engine = create_engine(MYSQL_URL, pool_pre_ping=True)
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    try:
        yield engine
    finally:
        Base.metadata.drop_all(engine)
        engine.dispose()


@pytest.fixture()
def mysql_context(
    mysql_engine: Engine,
    tmp_path: Path,
) -> tuple[sessionmaker[Session], Actor, Settings, uuid.UUID]:
    assert MYSQL_URL is not None
    sessions = sessionmaker(bind=mysql_engine, autoflush=False, expire_on_commit=False)
    site_id = uuid.uuid4()
    user_id = uuid.uuid4()
    membership_id = uuid.uuid4()
    now = datetime.now(UTC)
    with sessions() as db:
        db.add(
            Site(
                id=site_id,
                name="Concurrent CMS",
                domain=f"{site_id.hex}.example.test",
                locale="zh-CN",
                seo_defaults={},
                organization={},
            )
        )
        db.flush()
        db.add(
            User(
                id=user_id,
                email=f"{user_id.hex}@example.test",
                password_hash="not-used",
                display_name="Concurrency Worker",
            )
        )
        db.flush()
        db.add(
            SiteMembership(
                site_id=site_id,
                id=membership_id,
                user_id=user_id,
                role="editor",
            )
        )
        db.add(SiteNavigation(site_id=site_id, items=[], revision=1))
        db.commit()
    actor = Actor(
        site_id=site_id,
        session_id=uuid.uuid4(),
        membership_id=membership_id,
        user_id=user_id,
        role="editor",
        email=f"{user_id.hex}@example.test",
        display_name="Concurrency Worker",
        user_created_at=now,
        expires_at=now + timedelta(hours=1),
        csrf_hash=b"c" * 32,
    )
    settings = Settings(
        env="test",
        secret_key="test-secret-key-with-at-least-thirty-two-bytes",
        database_url=MYSQL_URL,
        release_root=tmp_path / "releases",
        _env_file=None,  # type: ignore[call-arg]
    )
    return sessions, actor, settings, site_id


def _add_approved_page(
    db: Session,
    site_id: uuid.UUID,
    actor: Actor,
    *,
    slug: str,
) -> uuid.UUID:
    channel_id = uuid.uuid4()
    page_id = uuid.uuid4()
    db.add(
        Channel(
            site_id=site_id,
            id=channel_id,
            name=slug,
            slug=slug,
            path=f"/{slug}",
        )
    )
    db.add(
        Page(
            site_id=site_id,
            id=page_id,
            status="approved",
            revision=1,
            owner_id=actor.membership_id,
        )
    )
    db.flush()
    revision = PageRevision(
        site_id=site_id,
        page_id=page_id,
        revision_number=1,
        channel_id=channel_id,
        title=f"Page {slug}",
        slug=f"page-{slug}",
        blocks=[],
        seo={},
        content_hash=b"0" * 32,
        created_by=actor.membership_id,
    )
    db.add(revision)
    db.flush()
    page = db.get(Page, (site_id, page_id))
    assert page is not None
    page.current_revision_id = revision.id
    page.approved_revision_id = revision.id
    page.approved_at = datetime.now(UTC)
    db.add(
        ContentPath(
            site_id=site_id,
            resource_type="page",
            resource_id=page_id,
            slug=f"page-{slug}",
            path=f"/{slug}/page-{slug}",
        )
    )
    db.flush()
    return page_id


def _create_release(
    db: Session,
    actor: Actor,
    *,
    key: str,
) -> Release:
    view = publishing_service.create_release(
        db,
        actor,
        ReleaseCreateRequest(note=key),
        key,
        str(uuid.uuid4()),
    )
    release = db.get(Release, (actor.site_id, uuid.UUID(view.id)))
    assert release is not None
    return release


class _BarrierRenderer:
    def __init__(self, barrier: threading.Barrier) -> None:
        self.barrier = barrier
        self.renderer = SimpleTemplateRenderer()

    def render(
        self,
        *,
        release_id: str,
        site: dict[str, object],
        items: list[dict[str, object]],
    ) -> list[RenderArtifact]:
        self.barrier.wait(timeout=10)
        return self.renderer.render(
            release_id=release_id,
            site=site,
            items=items,
        )


def test_real_mysql_slot_cas_allows_one_artifact_generation(
    mysql_context: tuple[sessionmaker[Session], Actor, Settings, uuid.UUID],
) -> None:
    sessions, actor, settings, site_id = mysql_context
    with sessions() as db:
        _add_approved_page(db, site_id, actor, slug="cas-one")
        first = _create_release(db, actor, key="mysql-cas-first")
        _add_approved_page(db, site_id, actor, slug="cas-two")
        second = _create_release(db, actor, key="mysql-cas-second")
        db.commit()
        first_id, second_id = first.id, second.id

    claims: list[worker.ReleaseJobClaim] = []
    with sessions() as db:
        first_claim = worker.claim_next_release_job(db, settings, worker_id="mysql-worker-a")
        assert first_claim is not None
        claims.append(first_claim)
    with sessions() as db:
        second_claim = worker.claim_next_release_job(db, settings, worker_id="mysql-worker-b")
        assert second_claim is not None
        claims.append(second_claim)
    assert {claim.release_id for claim in claims} == {first_id, second_id}

    barrier = threading.Barrier(2)
    renderer = _BarrierRenderer(barrier)

    def process(claim: worker.ReleaseJobClaim) -> bool:
        with sessions() as db:
            return worker.process_claimed_release(
                db,
                claim,
                settings,
                renderer=renderer,
            )

    with ThreadPoolExecutor(max_workers=2) as executor:
        outcomes = list(executor.map(process, claims))
    assert sorted(outcomes) == [False, True]

    with sessions() as db:
        releases = db.scalars(
            select(Release).where(
                Release.site_id == site_id,
                Release.id.in_([first_id, second_id]),
            )
        ).all()
        winners = [release for release in releases if release.status == "succeeded"]
        losers = [release for release in releases if release.status == "failed"]
        assert len(winners) == 1 and len(losers) == 1
        winner = winners[0]
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == site_id,
                PublishSlot.slot_key == "default",
            )
        )
        assert slot is not None and slot.current_release_id == winner.id
        counts = dict(
            db.execute(
                select(ReleaseArtifact.release_id, func.count())
                .where(ReleaseArtifact.site_id == site_id)
                .group_by(ReleaseArtifact.release_id)
            ).all()
        )
        assert counts.get(winner.id, 0) >= 5
        assert counts.get(losers[0].id, 0) == 0
    assert (settings.release_root / "current").resolve() == (
        settings.release_root / str(winner.artifact_root)
    ).resolve()


def test_real_mysql_takeover_rejects_stale_generation(
    mysql_context: tuple[sessionmaker[Session], Actor, Settings, uuid.UUID],
) -> None:
    sessions, actor, settings, site_id = mysql_context
    with sessions() as db:
        _add_approved_page(db, site_id, actor, slug="lease-takeover")
        release = _create_release(db, actor, key="mysql-lease-takeover")
        release_id = release.id
    lease_settings = settings.model_copy(update={"release_lease_seconds": 2})
    started = datetime.now(UTC)
    with sessions() as db:
        stale_claim = worker.claim_next_release_job(
            db,
            lease_settings,
            worker_id="stale-worker",
            now=started,
        )
        assert stale_claim is not None and stale_claim.generation == 1
    with sessions() as db:
        assert (
            worker.recover_expired_release_jobs(
                db,
                now=started + timedelta(seconds=3),
            )
            == 1
        )
    with sessions() as db:
        takeover = worker.claim_next_release_job(
            db,
            lease_settings,
            worker_id="takeover-worker",
            now=started + timedelta(seconds=4),
        )
        assert takeover is not None
        assert takeover.release_id == release_id
        assert takeover.generation == 2
    with sessions() as db:
        assert worker.process_claimed_release(db, takeover, lease_settings) is True
    with sessions() as db:
        assert worker.process_claimed_release(db, stale_claim, lease_settings) is False

    with sessions() as db:
        completed_release = db.get(Release, (site_id, release_id))
        job = db.get(JobRun, (site_id, takeover.job_id))
        assert completed_release is not None
        assert completed_release.status == "succeeded"
        assert completed_release.activation_state == "active"
        assert job is not None and job.status == "succeeded"
        assert (
            db.scalar(
                select(func.count())
                .select_from(ReleaseArtifact)
                .where(
                    ReleaseArtifact.site_id == site_id,
                    ReleaseArtifact.release_id == release_id,
                )
            )
            or 0
        ) >= 5


def test_real_mysql_stage_and_unpublish_use_same_lock_order(
    mysql_context: tuple[sessionmaker[Session], Actor, Settings, uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sessions, actor, settings, site_id = mysql_context
    with sessions() as db:
        page_id = _add_approved_page(db, site_id, actor, slug="lock-order")
        initial = _create_release(db, actor, key="mysql-lock-order-initial")
        db.commit()
        initial_id = initial.id
    with sessions() as db:
        initial_claim = worker.claim_next_release_job(db, settings, worker_id="worker-initial")
        assert initial_claim is not None
        assert initial_claim.release_id == initial_id
    with sessions() as db:
        assert worker.process_claimed_release(db, initial_claim, settings) is True

    with sessions() as db:
        _create_release(db, actor, key="mysql-lock-order-manual")
        db.commit()
    with sessions() as db:
        manual_claim = worker.claim_next_release_job(db, settings, worker_id="worker-manual")
        assert manual_claim is not None

    entered = threading.Event()
    proceed = threading.Event()
    original_check = worker._assert_release_items_available
    call_lock = threading.Lock()
    call_count = 0

    def gated_check(db: Session, release: Release) -> None:
        nonlocal call_count
        with call_lock:
            call_count += 1
            should_wait = call_count == 1
        if should_wait:
            entered.set()
            assert proceed.wait(timeout=10)
        original_check(db, release)

    monkeypatch.setattr(worker, "_assert_release_items_available", gated_check)
    manual_result: bool | None = None
    unpublish_error: Exception | None = None

    def process_manual() -> None:
        nonlocal manual_result
        with sessions() as db:
            manual_result = worker.process_claimed_release(
                db,
                manual_claim,
                settings,
            )

    def unpublish() -> None:
        nonlocal unpublish_error
        try:
            with sessions() as db:
                publishing_service.unpublish_page(
                    db,
                    actor,
                    page_id,
                    None,
                    str(uuid.uuid4()),
                )
        except Exception as exc:  # pragma: no cover - assertion carries the error
            unpublish_error = exc

    with ThreadPoolExecutor(max_workers=2) as executor:
        manual_future = executor.submit(process_manual)
        assert entered.wait(timeout=10)
        unpublish_future = executor.submit(unpublish)
        time.sleep(0.2)
        proceed.set()
        manual_future.result(timeout=20)
        unpublish_future.result(timeout=20)

    assert unpublish_error is None
    assert manual_result in {True, False}
    with sessions() as db:
        for _ in range(3):
            claim = worker.claim_next_release_job(
                db,
                settings,
                worker_id="worker-removal",
            )
            if claim is None:
                break
            assert worker.process_claimed_release(db, claim, settings) is True
        page = db.get(Page, (site_id, page_id))
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == site_id,
                PublishSlot.slot_key == "default",
            )
        )
        assert page is not None and page.status == "offline"
        assert slot is not None and slot.current_release_id is not None
        current_release = db.get(Release, (site_id, slot.current_release_id))
        assert current_release is not None
        assert current_release.trigger == "unpublish"
    sitemap = (settings.release_root / "current" / "sitemap.xml").read_text(encoding="utf-8")
    assert "page-lock-order" not in sitemap


def test_real_mysql_shared_rate_limit_and_cache_are_cross_session(
    mysql_context: tuple[sessionmaker[Session], Actor, Settings, uuid.UUID],
) -> None:
    sessions, _, _, site_id = mysql_context
    now = datetime(2026, 12, 2, 8, 0, tzinfo=UTC)
    barrier = threading.Barrier(12)

    def attempt() -> bool:
        with sessions() as db:
            barrier.wait(timeout=10)
            try:
                consume_rate_limit(
                    db,
                    site_id,
                    "public",
                    "203.0.113.90",
                    limit=10,
                    window_seconds=60,
                    now=now,
                )
                return True
            except ApiError as exc:
                assert exc.code is ErrorCode.RATE_LIMITED
                return False

    with ThreadPoolExecutor(max_workers=11) as executor:
        futures = [executor.submit(attempt) for _ in range(11)]
        barrier.wait(timeout=10)
        results = [future.result(timeout=20) for future in futures]
    assert results.count(True) == 10
    assert results.count(False) == 1

    cache_key = f"{site_id}:{uuid.uuid4()}:home"
    with sessions() as db:
        write_public_cache(
            db,
            site_id,
            cache_key,
            {"title": "MySQL shared"},
            ttl_seconds=30,
            now=now,
        )
    with sessions() as db:
        assert read_public_cache(db, cache_key, now=now) == {"title": "MySQL shared"}


def test_real_mysql_audit_app_account_is_append_only(
    mysql_context: tuple[sessionmaker[Session], Actor, Settings, uuid.UUID],
) -> None:
    sessions, _, _, site_id = mysql_context
    del sessions
    assert MYSQL_URL is not None
    root = create_engine(MYSQL_URL)
    parsed = make_url(MYSQL_URL)
    database = parsed.database
    assert database is not None
    username = "cms_m5_audit_app"
    password = "AuditOnlyPass123!"
    limited_url = parsed.set(username=username, password=password)
    limited = create_engine(limited_url)
    try:
        with root.begin() as db:
            db.execute(text(f"DROP USER IF EXISTS '{username}'@'%'"))
            db.execute(text(f"CREATE USER '{username}'@'%' IDENTIFIED BY '{password}'"))
            db.execute(text(f"GRANT SELECT, INSERT ON `{database}`.audit_logs TO '{username}'@'%'"))
            db.execute(
                text(
                    f"REVOKE IF EXISTS UPDATE, DELETE ON `{database}`.audit_logs "
                    f"FROM '{username}'@'%'"
                )
            )
            db.execute(
                text(
                    "INSERT INTO audit_logs "
                    "(site_id, id, action, resource_type, redacted_diff, request_id, occurred_at) "
                    "VALUES (:site_id, :id, 'test.row', 'test', '{}', 'root', UTC_TIMESTAMP(6))"
                ),
                {"site_id": site_id.bytes, "id": uuid.uuid4().bytes},
            )
        with limited.begin() as db:
            db.execute(
                text(
                    "INSERT INTO audit_logs "
                    "(site_id, id, action, resource_type, redacted_diff, request_id, occurred_at) "
                    "VALUES (:site_id, :id, 'test.append', 'test', '{}', "
                    "'limited', UTC_TIMESTAMP(6))"
                ),
                {"site_id": site_id.bytes, "id": uuid.uuid4().bytes},
            )
        with pytest.raises(DBAPIError), limited.begin() as db:
            db.execute(text("UPDATE audit_logs SET action='tampered'"))
        with pytest.raises(DBAPIError), limited.begin() as db:
            db.execute(text("DELETE FROM audit_logs"))
    finally:
        limited.dispose()
        with root.begin() as db:
            db.execute(text(f"DROP USER IF EXISTS '{username}'@'%'"))
        root.dispose()
