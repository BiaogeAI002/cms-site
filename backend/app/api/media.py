"""媒体管理端 HTTP 路由。"""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile
from sqlalchemy.orm import Session

from app.audit import client_ip
from app.cms.media import service
from app.config import Settings, get_settings
from app.db import get_db
from app.schemas import MediaList, MediaUpdateRequest, MediaView
from app.security.dependencies import require_permission
from app.security.service import Actor
from app.shared_runtime import consume_rate_limit

router = APIRouter(tags=["media"])
Db = Annotated[Session, Depends(get_db)]
Config = Annotated[Settings, Depends(get_settings)]


def _request_id(request: Request) -> str:
    return str(getattr(request.state, "request_id", ""))


@router.get(
    "/media",
    response_model=MediaList,
    dependencies=[Depends(require_permission("media.read"))],
)
def list_media(
    db: Db,
    settings: Config,
    request: Request,
    kind: Literal["image", "document"] | None = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 20,
) -> MediaList:
    return service.list_media(
        db,
        request.state.actor,
        settings,
        kind=kind,
        query=q,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/media",
    response_model=MediaView,
    status_code=201,
    dependencies=[Depends(require_permission("media.write"))],
)
def upload_media(
    db: Db,
    settings: Config,
    request: Request,
    file: Annotated[UploadFile, File(...)],
    alt_text: Annotated[str | None, Form()] = None,
) -> MediaView:
    actor: Actor = request.state.actor
    consume_rate_limit(
        db,
        settings.site_id,
        "upload",
        f"{actor.membership_id}:{client_ip(settings, request)}",
        limit=settings.action_rate_limit,
        window_seconds=settings.action_rate_window_seconds,
    )
    content = file.file.read(settings.upload_max_bytes + 1)
    return service.upload_media(
        db,
        actor,
        settings,
        filename=file.filename,
        content=content,
        alt_text=alt_text,
        request_id=_request_id(request),
    )


@router.get(
    "/media/{media_id}",
    response_model=MediaView,
    dependencies=[Depends(require_permission("media.read"))],
)
def get_media(media_id: uuid.UUID, db: Db, settings: Config, request: Request) -> MediaView:
    return service.get_media(db, request.state.actor, settings, media_id)


@router.patch(
    "/media/{media_id}",
    response_model=MediaView,
    dependencies=[Depends(require_permission("media.write"))],
)
def update_media(
    media_id: uuid.UUID,
    payload: MediaUpdateRequest,
    db: Db,
    settings: Config,
    request: Request,
) -> MediaView:
    actor: Actor = request.state.actor
    return service.update_media(db, actor, settings, media_id, payload, _request_id(request))


@router.delete(
    "/media/{media_id}",
    status_code=204,
    dependencies=[Depends(require_permission("media.write"))],
)
def delete_media(media_id: uuid.UUID, db: Db, settings: Config, request: Request) -> Response:
    service.delete_media(db, request.state.actor, settings, media_id, _request_id(request))
    return Response(status_code=204)
