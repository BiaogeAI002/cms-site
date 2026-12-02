"""登录、登出与当前用户 HTTP 端点。"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from app.audit import client_ip
from app.config import Settings, get_settings
from app.db import get_db
from app.errors import ApiError, ErrorCode
from app.schemas import LoginRequest, SessionView, UserView
from app.security.dependencies import require_permission
from app.security.service import Actor, login, logout

login_router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
protected_router = APIRouter(tags=["auth"])


def _session_view(actor: Actor, csrf_token: str) -> SessionView:
    return SessionView(
        user=UserView(
            id=str(actor.user_id),
            display_name=actor.display_name,
            email=actor.email,
            role=actor.role,  # type: ignore[arg-type]
            is_active=True,
            created_at=actor.user_created_at,
        ),
        csrf_token=csrf_token,
        expires_at=actor.expires_at,
    )


@login_router.post("/login", response_model=SessionView)
def login_endpoint(
    request: Request,
    response: Response,
    payload: LoginRequest,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> SessionView:
    """校验账号密码，轮换会话并按配置写入安全 Cookie。"""
    origin = request.headers.get("Origin")
    if (
        origin
        and origin != str(request.base_url).rstrip("/")
        and origin not in settings.allowed_origins
    ):
        raise ApiError(
            403,
            ErrorCode.FORBIDDEN,
            details={"reason": "ORIGIN_REJECTED"},
        )
    result = login(
        db,
        settings=settings,
        email=payload.email,
        password=payload.password,
        request_ip=client_ip(settings, request),
        request_id=str(getattr(request.state, "request_id", "")),
        existing_session_token=request.cookies.get(settings.session_cookie_name),
    )
    response.set_cookie(
        key=settings.session_cookie_name,
        value=result.session_token,
        max_age=settings.session_ttl_seconds,
        httponly=settings.cookie_httponly,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/",
    )
    return _session_view(result.actor, result.csrf_token)


@protected_router.get(
    "/auth/me",
    response_model=SessionView,
    dependencies=[Depends(require_permission("authenticated"))],
)
def current_user(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> SessionView:
    actor = request.state.actor
    from app.security.service import csrf_token_for_session

    return _session_view(actor, csrf_token_for_session(actor.session_id, settings.secret_key))


@protected_router.post(
    "/auth/logout",
    status_code=204,
    dependencies=[Depends(require_permission("authenticated"))],
)
def logout_endpoint(
    request: Request,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Response:
    actor: Actor = request.state.actor
    logout(db, actor, str(getattr(request.state, "request_id", "")))
    response.status_code = 204
    response.delete_cookie(settings.session_cookie_name, path="/")
    return response
