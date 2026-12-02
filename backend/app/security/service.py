"""认证、会话和 CSRF 领域服务。"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import uuid
from collections import deque
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from threading import Lock

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.audit import add_audit_event
from app.config import Settings
from app.errors import ApiError, ErrorCode
from app.models import LoginThrottle, SiteMembership, User, UserSession
from app.security.passwords import hash_password, needs_rehash, verify_password

_rate_limit_lock = Lock()
_ip_attempts: dict[tuple[uuid.UUID, str], deque[datetime]] = {}
_global_attempts: dict[uuid.UUID, deque[datetime]] = {}


@dataclass(frozen=True)
class Actor:
    """可信会话派生出的当前操作者上下文。"""

    site_id: uuid.UUID
    session_id: uuid.UUID
    membership_id: uuid.UUID
    user_id: uuid.UUID
    role: str
    email: str
    display_name: str
    user_created_at: datetime
    expires_at: datetime
    csrf_hash: bytes


@dataclass(frozen=True)
class LoginResult:
    """登录成功后返回给 HTTP 层的一次性令牌。"""

    actor: Actor
    session_token: str
    csrf_token: str


def normalize_email(email: str) -> str:
    return email.strip().lower()


def _digest(value: str) -> bytes:
    return hashlib.sha256(value.encode("utf-8")).digest()


def _as_utc(value: datetime) -> datetime:
    """SQLite 测试驱动返回无时区时间；统一补成 UTC 后参与业务计算。"""
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def reset_auth_rate_limits() -> None:
    """清空进程内滑动窗口；供测试与明确的管理操作使用。"""
    with _rate_limit_lock:
        _ip_attempts.clear()
        _global_attempts.clear()


def _consume_attempt_rates(settings: Settings, request_ip: str, now: datetime) -> None:
    """在昂贵密码哈希前限制单 IP 与全局登录尝试速率。"""

    def prune(bucket: deque[datetime]) -> None:
        while bucket and now - bucket[0] >= timedelta(seconds=settings.login_rate_window_seconds):
            bucket.popleft()

    def consume(bucket: deque[datetime], limit: int) -> None:
        prune(bucket)
        if len(bucket) >= limit:
            raise ApiError(429, ErrorCode.RATE_LIMITED)
        bucket.append(now)

    with _rate_limit_lock:
        for key, bucket in list(_ip_attempts.items()):
            prune(bucket)
            if not bucket:
                del _ip_attempts[key]
        for site_id, bucket in list(_global_attempts.items()):
            prune(bucket)
            if not bucket:
                del _global_attempts[site_id]
        ip_bucket = _ip_attempts.setdefault((settings.site_id, request_ip), deque())
        global_bucket = _global_attempts.setdefault(settings.site_id, deque())
        consume(ip_bucket, settings.login_ip_rate_limit)
        consume(global_bucket, settings.login_global_rate_limit)


def csrf_token_for_session(session_id: uuid.UUID, secret_key: str) -> str:
    """从服务端密钥和会话 ID 派生可重新展示但不可伪造的 CSRF 令牌。"""
    digest = hmac.new(secret_key.encode("utf-8"), session_id.bytes, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def _actor_from_columns(
    session: UserSession,
    membership: SiteMembership,
    user: User,
) -> Actor:
    return Actor(
        site_id=session.site_id,
        session_id=session.id,
        membership_id=membership.id,
        user_id=user.id,
        role=membership.role,
        email=user.email,
        display_name=user.display_name,
        user_created_at=user.created_at,
        expires_at=session.expires_at,
        csrf_hash=session.csrf_hash,
    )


def authenticate_session(db: Session, site_id: uuid.UUID, raw_token: str | None) -> Actor:
    """校验会话 Cookie；缺失、过期、撤销和跨站点均统一返回 401。"""
    if not raw_token:
        raise ApiError(401, ErrorCode.UNAUTHENTICATED)
    stmt = (
        select(UserSession, SiteMembership, User)
        .join(
            SiteMembership,
            (SiteMembership.site_id == UserSession.site_id)
            & (SiteMembership.id == UserSession.membership_id),
        )
        .join(User, User.id == SiteMembership.user_id)
        .where(
            UserSession.site_id == site_id,
            UserSession.token_hash == _digest(raw_token),
            UserSession.status == "active",
            UserSession.expires_at > datetime.now(UTC),
            SiteMembership.is_active.is_(True),
            SiteMembership.deleted_at.is_(None),
            User.is_active.is_(True),
            User.deleted_at.is_(None),
        )
    )
    row = db.execute(stmt).one_or_none()
    if row is None:
        raise ApiError(401, ErrorCode.UNAUTHENTICATED)
    session, membership, user = row
    return _actor_from_columns(session, membership, user)


def verify_csrf(actor: Actor, provided: str | None, settings: Settings) -> None:
    """验证与当前会话绑定的 CSRF 令牌。"""
    expected = csrf_token_for_session(actor.session_id, settings.secret_key)
    if (
        not provided
        or not hmac.compare_digest(provided, expected)
        or not hmac.compare_digest(_digest(provided), actor.csrf_hash)
    ):
        raise ApiError(
            403,
            ErrorCode.FORBIDDEN,
            details={"reason": "CSRF_INVALID"},
        )


def _write_audit(
    db: Session,
    *,
    site_id: uuid.UUID,
    actor_membership_id: uuid.UUID | None,
    actor_role: str | None,
    action: str,
    resource_type: str,
    resource_id: uuid.UUID | None,
    request_id: str,
    diff: dict[str, object],
) -> None:
    add_audit_event(
        db,
        site_id=site_id,
        actor_membership_id=actor_membership_id,
        actor_role=actor_role,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        diff=diff,
        request_id=request_id,
    )


def _login_user(db: Session, site_id: uuid.UUID, email: str) -> tuple[User, SiteMembership] | None:
    stmt = (
        select(User, SiteMembership)
        .join(SiteMembership, SiteMembership.user_id == User.id)
        .where(
            SiteMembership.site_id == site_id,
            User.email == normalize_email(email),
            User.is_active.is_(True),
            User.deleted_at.is_(None),
            SiteMembership.is_active.is_(True),
            SiteMembership.deleted_at.is_(None),
        )
    )
    row = db.execute(stmt).one_or_none()
    if row is None:
        return None
    return row[0], row[1]


def _get_throttle(db: Session, site_id: uuid.UUID, email_hash: bytes) -> LoginThrottle | None:
    return db.scalar(
        select(LoginThrottle)
        .where(
            LoginThrottle.site_id == site_id,
            LoginThrottle.email_hash == email_hash,
        )
        .with_for_update()
    )


def login(
    db: Session,
    *,
    settings: Settings,
    email: str,
    password: str,
    request_ip: str,
    request_id: str,
    existing_session_token: str | None,
) -> LoginResult:
    """执行统一失败响应的登录、限速与令牌轮换。"""
    now = datetime.now(UTC)
    _consume_attempt_rates(settings, request_ip, now)
    normalized = normalize_email(email)
    email_hash = _digest(f"{request_ip}|{normalized}")
    throttle = _get_throttle(db, settings.site_id, email_hash)
    if throttle and throttle.blocked_until and _as_utc(throttle.blocked_until) > now:
        raise ApiError(429, ErrorCode.RATE_LIMITED)
    if throttle and now - _as_utc(throttle.window_started_at) >= timedelta(
        seconds=settings.login_rate_window_seconds
    ):
        throttle.failure_count = 0
        throttle.window_started_at = now
        throttle.blocked_until = None

    found = _login_user(db, settings.site_id, normalized)
    user: User | None = None
    membership: SiteMembership | None = None
    if found is not None:
        user, membership = found
    valid = verify_password(password, user.password_hash if user else None)
    if not valid or user is None or membership is None:
        if throttle is None:
            throttle = LoginThrottle(
                site_id=settings.site_id,
                email_hash=email_hash,
                failure_count=0,
                window_started_at=now,
            )
            db.add(throttle)
        throttle.failure_count += 1
        if throttle.failure_count > settings.login_rate_limit:
            throttle.blocked_until = now + timedelta(seconds=settings.login_rate_window_seconds)
        _write_audit(
            db,
            site_id=settings.site_id,
            actor_membership_id=None,
            actor_role=None,
            action="auth.login_failed",
            resource_type="session",
            resource_id=None,
            request_id=request_id,
            diff={"reason": "invalid_credentials"},
        )
        db.commit()
        if throttle.blocked_until and throttle.blocked_until > now:
            raise ApiError(429, ErrorCode.RATE_LIMITED)
        raise ApiError(401, ErrorCode.UNAUTHENTICATED)

    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
    if existing_session_token:
        prior = db.scalar(
            select(UserSession).where(
                UserSession.site_id == settings.site_id,
                UserSession.token_hash == _digest(existing_session_token),
            )
        )
        if prior is not None:
            prior.status = "revoked"
            prior.revoked_at = now

    raw_token = secrets.token_urlsafe(32)
    session_id = uuid.uuid4()
    session = UserSession(
        site_id=settings.site_id,
        id=session_id,
        membership_id=membership.id,
        token_hash=_digest(raw_token),
        csrf_hash=b"",
        status="active",
        issued_at=now,
        last_seen_at=now,
        expires_at=now + timedelta(seconds=settings.session_ttl_seconds),
    )
    session.csrf_hash = _digest(csrf_token_for_session(session_id, settings.secret_key))
    db.add(session)
    if throttle is not None:
        db.delete(throttle)
    _write_audit(
        db,
        site_id=settings.site_id,
        actor_membership_id=membership.id,
        actor_role=membership.role,
        action="auth.login_succeeded",
        resource_type="session",
        resource_id=session.id,
        request_id=request_id,
        diff={"role": membership.role},
    )
    db.commit()
    db.refresh(session)
    actor = _actor_from_columns(session, membership, user)
    return LoginResult(
        actor=actor,
        session_token=raw_token,
        csrf_token=csrf_token_for_session(session.id, settings.secret_key),
    )


def logout(db: Session, actor: Actor, request_id: str) -> None:
    """撤销当前会话，后续 Cookie 重放统一返回 401。"""
    session = db.scalar(
        select(UserSession).where(
            UserSession.site_id == actor.site_id,
            UserSession.id == actor.session_id,
        )
    )
    if session is not None:
        session.status = "revoked"
        session.revoked_at = datetime.now(UTC)
    _write_audit(
        db,
        site_id=actor.site_id,
        actor_membership_id=actor.membership_id,
        actor_role=actor.role,
        action="auth.logout",
        resource_type="session",
        resource_id=actor.session_id,
        request_id=request_id,
        diff={},
    )
    db.commit()


def clear_login_throttles(db: Session) -> None:
    """测试或运维显式重置限速状态。"""
    db.execute(delete(LoginThrottle))
    db.commit()
