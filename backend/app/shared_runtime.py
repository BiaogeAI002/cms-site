"""数据库共享的限流计数与公开读取缓存。"""

from __future__ import annotations

import hashlib
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.dialects.mysql import insert as mysql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.errors import ApiError, ErrorCode
from app.models import SharedPublicCache, SharedRateLimit


def _as_utc(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _bucket_key(subject: str) -> str:
    return hashlib.sha256(subject.encode("utf-8")).hexdigest()


def _cache_key(cache_key: str) -> str:
    return hashlib.sha256(cache_key.encode("utf-8")).hexdigest()


def _upsert_rate_limit(
    db: Session,
    *,
    site_id: uuid.UUID,
    scope: str,
    bucket_key: str,
    window_started_at: datetime,
    count_delta: int,
    now: datetime,
) -> None:
    values = {
        "site_id": site_id,
        "scope": scope,
        "bucket_key": bucket_key,
        "window_started_at": window_started_at,
        "count": count_delta,
        "updated_at": now,
    }
    dialect = db.get_bind().dialect.name
    if dialect == "mysql":
        db.execute(
            mysql_insert(SharedRateLimit)
            .values(**values)
            .on_duplicate_key_update(
                count=SharedRateLimit.count + count_delta,
                updated_at=now,
            )
        )
    elif dialect == "sqlite":
        db.execute(
            sqlite_insert(SharedRateLimit)
            .values(**values)
            .on_conflict_do_update(
                index_elements=[
                    SharedRateLimit.site_id,
                    SharedRateLimit.scope,
                    SharedRateLimit.bucket_key,
                    SharedRateLimit.window_started_at,
                ],
                set_={
                    "count": SharedRateLimit.count + count_delta,
                    "updated_at": now,
                },
            )
        )
    else:
        raise RuntimeError(f"不支持的共享限流数据库：{dialect}")


def consume_rate_limit(
    db: Session,
    site_id: uuid.UUID,
    scope: str,
    subject: str,
    *,
    limit: int,
    window_seconds: int,
    now: datetime | None = None,
) -> None:
    """原子增加共享窗口计数；超过阈值时仍持久化本次拒绝。"""
    current = _as_utc(now or datetime.now(UTC))
    window_start = datetime.fromtimestamp(
        int(current.timestamp()) // window_seconds * window_seconds,
        tz=UTC,
    )
    key = _bucket_key(subject)
    _upsert_rate_limit(
        db,
        site_id=site_id,
        scope=scope,
        bucket_key=key,
        window_started_at=window_start,
        count_delta=1,
        now=current,
    )
    db.execute(
        delete(SharedRateLimit).where(
            SharedRateLimit.site_id == site_id,
            SharedRateLimit.scope == scope,
            SharedRateLimit.window_started_at
            < current - timedelta(seconds=max(window_seconds * 2, 60)),
        )
    )
    count = db.scalar(
        select(SharedRateLimit.count).where(
            SharedRateLimit.site_id == site_id,
            SharedRateLimit.scope == scope,
            SharedRateLimit.bucket_key == key,
            SharedRateLimit.window_started_at == window_start,
        )
    )
    db.commit()
    if count is None or count > limit:
        raise ApiError(429, ErrorCode.RATE_LIMITED)


def read_public_cache(
    db: Session,
    cache_key: str,
    *,
    now: datetime | None = None,
) -> Any | None:
    current = _as_utc(now or datetime.now(UTC))
    storage_key = _cache_key(cache_key)
    row = db.scalar(
        select(SharedPublicCache).where(
            SharedPublicCache.cache_key == storage_key,
            SharedPublicCache.expires_at > current,
        )
    )
    if row is not None:
        return row.payload
    expired = db.scalar(
        select(SharedPublicCache).where(
            SharedPublicCache.cache_key == storage_key,
            SharedPublicCache.expires_at <= current,
        )
    )
    if expired is not None:
        db.delete(expired)
        db.commit()
    return None


def write_public_cache(
    db: Session,
    site_id: uuid.UUID,
    cache_key: str,
    payload: Any,
    *,
    ttl_seconds: int,
    now: datetime | None = None,
) -> None:
    current = _as_utc(now or datetime.now(UTC))
    storage_key = _cache_key(cache_key)
    expires_at = current + timedelta(seconds=ttl_seconds)
    values = {
        "site_id": site_id,
        "cache_key": storage_key,
        "payload": payload,
        "expires_at": expires_at,
        "updated_at": current,
    }
    dialect = db.get_bind().dialect.name
    if dialect == "mysql":
        db.execute(
            mysql_insert(SharedPublicCache)
            .values(**values)
            .on_duplicate_key_update(
                payload=payload,
                expires_at=expires_at,
                updated_at=current,
            )
        )
    elif dialect == "sqlite":
        db.execute(
            sqlite_insert(SharedPublicCache)
            .values(**values)
            .on_conflict_do_update(
                index_elements=[SharedPublicCache.site_id, SharedPublicCache.cache_key],
                set_={
                    "payload": payload,
                    "expires_at": expires_at,
                    "updated_at": current,
                },
            )
        )
    else:
        raise RuntimeError(f"不支持的共享缓存数据库：{dialect}")
    db.execute(delete(SharedPublicCache).where(SharedPublicCache.expires_at <= current))
    db.commit()


def clear_shared_runtime(db: Session) -> None:
    """测试与运维显式清空共享限流和缓存。"""
    db.execute(delete(SharedRateLimit))
    db.execute(delete(SharedPublicCache))
    db.commit()
