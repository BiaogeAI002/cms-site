"""统一请求审计上下文、审计写入与保留清理。"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from fastapi import Request
from sqlalchemy import delete, select, tuple_
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response

from app.config import Settings
from app.models import AuditLog


@dataclass(frozen=True)
class AuditRequestFields:
    client_ip: str | None = None
    user_agent: str | None = None


_request_fields: ContextVar[AuditRequestFields | None] = ContextVar(
    "audit_request_fields",
    default=None,
)
_request_id: ContextVar[str] = ContextVar("audit_request_id", default="")


def client_ip(settings: Settings, request: Request) -> str:
    """仅在可信代理模式读取转发链首项，避免客户端伪造来源地址。"""
    value = request.client.host if request.client else "unknown"
    if settings.trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            value = forwarded.split(",", 1)[0].strip() or value
    return value[:64]


@contextmanager
def audit_request_context(
    *,
    client_ip_value: str | None,
    user_agent_value: str | None,
) -> Iterator[None]:
    token = _request_fields.set(
        AuditRequestFields(
            client_ip=client_ip_value[:64] if client_ip_value else None,
            user_agent=user_agent_value[:512] if user_agent_value else None,
        )
    )
    try:
        yield
    finally:
        _request_fields.reset(token)


def set_current_request_id(request_id: str) -> None:
    _request_id.set(request_id)


def current_request_id() -> str:
    return _request_id.get()


def current_audit_fields() -> AuditRequestFields:
    return _request_fields.get() or AuditRequestFields()


class AuditContextMiddleware(BaseHTTPMiddleware):
    """把已归一化的 IP 与 User-Agent 绑定到当前请求上下文。"""

    def __init__(self, app: Any, *, settings: Settings) -> None:
        super().__init__(app)
        self.settings = settings

    async def dispatch(
        self,
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        with audit_request_context(
            client_ip_value=client_ip(self.settings, request),
            user_agent_value=request.headers.get("user-agent"),
        ):
            return await call_next(request)


def add_audit_event(
    db: Session,
    *,
    site_id: uuid.UUID,
    actor_membership_id: uuid.UUID | None,
    actor_role: str | None = None,
    action: str,
    resource_type: str,
    resource_id: uuid.UUID | None,
    request_id: str | None = None,
    diff: dict[str, Any] | None = None,
    from_state: str | None = None,
    to_state: str | None = None,
) -> AuditLog:
    fields = current_audit_fields()
    row = AuditLog(
        site_id=site_id,
        actor_membership_id=actor_membership_id,
        actor_role=actor_role,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        from_state=from_state,
        to_state=to_state,
        redacted_diff=diff or {},
        request_id=request_id or current_request_id(),
        client_ip=fields.client_ip,
        user_agent=fields.user_agent,
    )
    db.add(row)
    return row


def purge_audit_logs(
    db: Session,
    *,
    retention_days: int,
    now: datetime | None = None,
    batch_size: int = 1000,
) -> int:
    """删除超过保留窗口的审计；合规下限固定为 180 天。"""
    if retention_days < 180:
        raise ValueError("审计保留期不得少于 180 天")
    if batch_size < 1:
        raise ValueError("审计清理批次必须大于 0")
    current = now or datetime.now(UTC)
    cutoff = current - timedelta(days=retention_days)
    deleted = 0
    while True:
        keys = db.execute(
            select(AuditLog.site_id, AuditLog.id)
            .where(AuditLog.occurred_at < cutoff)
            .limit(batch_size)
        ).all()
        if not keys:
            break
        result = db.execute(delete(AuditLog).where(tuple_(AuditLog.site_id, AuditLog.id).in_(keys)))
        db.commit()
        deleted += int(cast(CursorResult[Any], result).rowcount or 0)
        if len(keys) < batch_size:
            break
    return deleted
