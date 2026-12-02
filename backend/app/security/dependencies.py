"""FastAPI 会话、CSRF 与 RBAC 依赖。"""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.audit import add_audit_event, current_request_id
from app.config import Settings, get_settings
from app.db import get_db
from app.errors import ApiError, ErrorCode
from app.security.service import Actor, authenticate_session, verify_csrf

ROLE_PERMISSIONS: dict[str, frozenset[str]] = {
    "admin": frozenset(
        {
            "site.read",
            "site.manage",
            "channel.read",
            "channel.manage",
            "content.read",
            "content.write",
            "content.review",
            "content.publish",
            "tag.manage",
            "media.read",
            "media.write",
            "block.read",
            "publish.read",
            "publish.manage",
        }
    ),
    "editor": frozenset(
        {
            "site.read",
            "channel.read",
            "channel.manage",
            "content.read",
            "content.write",
            "content.review",
            "content.publish",
            "tag.manage",
            "media.read",
            "media.write",
            "block.read",
            "publish.read",
            "publish.manage",
        }
    ),
    "author": frozenset(
        {
            "site.read",
            "channel.read",
            "content.read",
            "content.write",
            "media.read",
            "media.write",
            "block.read",
        }
    ),
    "reviewer": frozenset(
        {
            "site.read",
            "channel.read",
            "content.read",
            "content.review",
            "media.read",
            "block.read",
        }
    ),
}


def _request_token(request: Request, settings: Settings) -> str | None:
    return request.cookies.get(settings.session_cookie_name)


def require_session(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Actor:
    """所有管理端路由的默认认证守卫。"""
    actor = authenticate_session(db, settings.site_id, _request_token(request, settings))
    request.state.actor = actor
    return actor


def require_csrf(
    request: Request,
    actor: Annotated[Actor, Depends(require_session)],
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> None:
    """对管理端非安全方法统一校验与会话绑定的 CSRF 令牌。"""
    if request.method in {"GET", "HEAD", "OPTIONS"}:
        return
    try:
        verify_csrf(actor, request.headers.get("X-CSRF-Token"), settings)
    except ApiError:
        add_audit_event(
            db,
            site_id=actor.site_id,
            actor_membership_id=actor.membership_id,
            actor_role=actor.role,
            action="auth.csrf_denied",
            resource_type="session",
            resource_id=actor.session_id,
            request_id=current_request_id(),
            diff={"path": request.url.path, "method": request.method},
        )
        db.commit()
        raise


def require_permission(permission: str) -> Callable[..., Actor]:
    """构造端点级权限依赖；路由默认拒绝，不依赖前端隐藏按钮。"""

    def dependency(
        request: Request,
        actor: Annotated[Actor, Depends(require_session)],
        db: Annotated[Session, Depends(get_db)],
    ) -> Actor:
        if permission == "authenticated" or permission in ROLE_PERMISSIONS.get(
            actor.role, frozenset()
        ):
            return actor
        add_audit_event(
            db,
            site_id=actor.site_id,
            actor_membership_id=actor.membership_id,
            actor_role=actor.role,
            action="auth.permission_denied",
            resource_type="session",
            resource_id=actor.session_id,
            request_id=current_request_id(),
            diff={
                "required_permission": permission,
                "path": request.url.path,
                "method": request.method,
            },
        )
        db.commit()
        raise ApiError(
            403,
            ErrorCode.FORBIDDEN,
            details={"required_permission": permission, "reason": "MISSING_PERMISSION"},
        )

    return dependency
