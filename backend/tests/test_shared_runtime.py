"""共享限流与公开缓存的多会话行为测试。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.errors import ApiError, ErrorCode
from app.models import SharedPublicCache, SharedRateLimit
from app.shared_runtime import (
    clear_shared_runtime,
    consume_rate_limit,
    read_public_cache,
    write_public_cache,
)
from tests.conftest import SeedData


def test_rate_limit_counter_is_shared_across_sessions(
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    now = datetime(2026, 12, 2, 8, 0, tzinfo=UTC)
    with session_factory() as db_a:
        consume_rate_limit(
            db_a,
            seeded.site_id,
            "public",
            "203.0.113.7",
            limit=2,
            window_seconds=60,
            now=now,
        )
    with session_factory() as db_b:
        consume_rate_limit(
            db_b,
            seeded.site_id,
            "public",
            "203.0.113.7",
            limit=2,
            window_seconds=60,
            now=now,
        )
        with pytest.raises(ApiError) as raised:
            consume_rate_limit(
                db_b,
                seeded.site_id,
                "public",
                "203.0.113.7",
                limit=2,
                window_seconds=60,
                now=now,
            )
    assert raised.value.code is ErrorCode.RATE_LIMITED
    with session_factory() as db:
        count = db.scalar(select(func.count()).select_from(SharedRateLimit))
    assert count == 1


def test_rate_limit_starts_a_new_shared_window_after_expiry(
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    now = datetime(2026, 12, 2, 8, 0, tzinfo=UTC)
    with session_factory() as db:
        consume_rate_limit(
            db,
            seeded.site_id,
            "preview",
            "198.51.100.9",
            limit=1,
            window_seconds=60,
            now=now,
        )
        consume_rate_limit(
            db,
            seeded.site_id,
            "preview",
            "198.51.100.9",
            limit=1,
            window_seconds=60,
            now=now + timedelta(seconds=61),
        )
    with session_factory() as db:
        rows = db.scalars(select(SharedRateLimit)).all()
    assert len(rows) == 2
    assert rows[0].window_started_at != rows[1].window_started_at


def test_public_cache_is_visible_across_sessions_and_expires(
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    now = datetime(2026, 12, 2, 8, 0, tzinfo=UTC)
    release_id = uuid.uuid4()
    key = f"{seeded.site_id}:{release_id}:home"
    with session_factory() as db:
        write_public_cache(
            db,
            seeded.site_id,
            key,
            {"title": "Shared"},
            ttl_seconds=5,
            now=now,
        )
    with session_factory() as db:
        assert read_public_cache(db, key, now=now) == {"title": "Shared"}
        assert read_public_cache(db, key, now=now + timedelta(seconds=6)) is None
    with session_factory() as db:
        count = db.scalar(select(func.count()).select_from(SharedPublicCache))
    assert count == 0


def test_long_public_cache_keys_are_hashed_without_collision(
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    now = datetime(2026, 12, 2, 8, 0, tzinfo=UTC)
    prefix = "search:" + "x" * 300
    first_key = prefix + ":first"
    second_key = prefix + ":second"
    with session_factory() as db:
        write_public_cache(
            db,
            seeded.site_id,
            first_key,
            {"value": 1},
            ttl_seconds=60,
            now=now,
        )
        write_public_cache(
            db,
            seeded.site_id,
            second_key,
            {"value": 2},
            ttl_seconds=60,
            now=now,
        )
    with session_factory() as db:
        assert read_public_cache(db, first_key, now=now) == {"value": 1}
        assert read_public_cache(db, second_key, now=now) == {"value": 2}
        stored_keys = db.scalars(select(SharedPublicCache.cache_key)).all()
    assert len(stored_keys) == 2
    assert all(len(key) == 64 for key in stored_keys)


def test_clear_shared_runtime_removes_limits_and_cache(
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    now = datetime(2026, 12, 2, 8, 0, tzinfo=UTC)
    with session_factory() as db:
        consume_rate_limit(
            db,
            seeded.site_id,
            "public",
            "203.0.113.8",
            limit=1,
            window_seconds=60,
            now=now,
        )
        write_public_cache(
            db,
            seeded.site_id,
            "cache-key",
            {"ok": True},
            ttl_seconds=60,
            now=now,
        )
        clear_shared_runtime(db)

    with session_factory() as db:
        assert db.scalar(select(func.count()).select_from(SharedRateLimit)) == 0
        assert db.scalar(select(func.count()).select_from(SharedPublicCache)) == 0
