"""发布、回滚与重试 HTTP 路由。"""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Query, Request
from sqlalchemy.orm import Session

from app.audit import client_ip
from app.cms.publishing import service
from app.config import Settings, get_settings
from app.db import get_db
from app.schemas import (
    ReleaseCreateRequest,
    ReleaseList,
    ReleaseView,
    RollbackRequest,
)
from app.security.dependencies import require_permission
from app.security.service import Actor
from app.shared_runtime import consume_rate_limit

router = APIRouter(prefix="/publishing", tags=["publishing"])
Db = Annotated[Session, Depends(get_db)]
Config = Annotated[Settings, Depends(get_settings)]
PageNumber = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=100)]
IdempotencyKey = Annotated[
    str,
    Header(alias="Idempotency-Key", min_length=8, max_length=128),
]


def _request_id(request: Request) -> str:
    return str(getattr(request.state, "request_id", ""))


def _consume_publish_limit(
    db: Session,
    settings: Settings,
    request: Request,
    actor: Actor,
) -> None:
    consume_rate_limit(
        db,
        settings.site_id,
        "publish",
        f"{actor.membership_id}:{client_ip(settings, request)}",
        limit=settings.action_rate_limit,
        window_seconds=settings.action_rate_window_seconds,
    )


@router.get(
    "/releases",
    response_model=ReleaseList,
    dependencies=[Depends(require_permission("publish.read"))],
)
def list_releases(
    db: Db,
    request: Request,
    status: Literal["queued", "running", "succeeded", "failed"] | None = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
) -> ReleaseList:
    return service.list_releases(
        db,
        request.state.actor,
        status=status,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/releases",
    response_model=ReleaseView,
    status_code=202,
    dependencies=[Depends(require_permission("publish.manage"))],
)
def create_release(
    db: Db,
    settings: Config,
    request: Request,
    idempotency_key: IdempotencyKey,
    payload: ReleaseCreateRequest | None = None,
) -> ReleaseView:
    actor: Actor = request.state.actor
    _consume_publish_limit(db, settings, request, actor)
    return service.create_release(
        db,
        actor,
        payload or ReleaseCreateRequest(),
        idempotency_key,
        _request_id(request),
        settings,
    )


@router.get(
    "/releases/{release_id}",
    response_model=ReleaseView,
    dependencies=[Depends(require_permission("publish.read"))],
)
def get_release(release_id: uuid.UUID, db: Db, request: Request) -> ReleaseView:
    return service.get_release(db, request.state.actor, release_id)


@router.post(
    "/releases/{release_id}/retry",
    response_model=ReleaseView,
    status_code=202,
    dependencies=[Depends(require_permission("publish.manage"))],
)
def retry_release(
    release_id: uuid.UUID,
    db: Db,
    settings: Config,
    request: Request,
) -> ReleaseView:
    actor: Actor = request.state.actor
    _consume_publish_limit(db, settings, request, actor)
    return service.retry_release(
        db,
        actor,
        release_id,
        _request_id(request),
    )


@router.post(
    "/rollback",
    response_model=ReleaseView,
    status_code=202,
    dependencies=[Depends(require_permission("publish.manage"))],
)
def rollback_release(
    db: Db,
    settings: Config,
    request: Request,
    payload: RollbackRequest,
    idempotency_key: IdempotencyKey,
) -> ReleaseView:
    actor: Actor = request.state.actor
    _consume_publish_limit(db, settings, request, actor)
    return service.rollback_release(
        db,
        actor,
        payload,
        idempotency_key,
        _request_id(request),
        settings,
    )
