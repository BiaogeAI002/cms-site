"""公开读取与预览消费路由，不依赖管理端会话。"""

from __future__ import annotations

import logging
import time
import uuid
from collections import defaultdict, deque
from threading import Lock
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from app.cms.public import service
from app.cms.publishing import service as publishing_service
from app.config import Settings, get_settings
from app.db import get_db
from app.errors import ApiError, ErrorCode
from app.schemas import (
    PublicArticleList,
    PublicArticleView,
    PublicChannelView,
    PublicPageView,
    PublicSiteView,
    RedirectList,
    SitemapResponse,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/public/v1", tags=["public"])
preview_router = APIRouter(tags=["preview"])
Db = Annotated[Session, Depends(get_db)]
Config = Annotated[Settings, Depends(get_settings)]
PageNumber = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=100)]

_preview_attempts: dict[tuple[uuid.UUID, str], deque[float]] = defaultdict(deque)
_preview_lock = Lock()


def reset_preview_rate_limits() -> None:
    with _preview_lock:
        _preview_attempts.clear()


def _public_headers(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Content-Type-Options"] = "nosniff"


def _consume_preview_limit(settings: Settings, request: Request) -> None:
    now = time.monotonic()
    key = (settings.site_id, request.client.host if request.client else "unknown")
    with _preview_lock:
        bucket = _preview_attempts[key]
        while bucket and now - bucket[0] >= settings.preview_rate_window_seconds:
            bucket.popleft()
        if len(bucket) >= settings.preview_rate_limit:
            raise ApiError(429, ErrorCode.RATE_LIMITED)
        bucket.append(now)


@router.get("/site", response_model=PublicSiteView)
def get_public_site(
    db: Db,
    settings: Config,
    response: Response,
) -> PublicSiteView:
    _public_headers(response)
    return service.get_public_site(db, settings.site_id)


@router.get("/channels", response_model=list[PublicChannelView])
def get_public_channels(
    db: Db,
    settings: Config,
    response: Response,
) -> list[PublicChannelView]:
    _public_headers(response)
    return service.get_public_channels(db, settings.site_id)


@router.get("/pages/{slug}", response_model=PublicPageView)
def get_public_page(
    slug: str,
    db: Db,
    settings: Config,
    response: Response,
) -> PublicPageView:
    _public_headers(response)
    return service.get_public_page(db, settings.site_id, slug)


@router.get("/articles", response_model=PublicArticleList)
def list_public_articles(
    db: Db,
    settings: Config,
    response: Response,
    channel: str | None = None,
    tag: str | None = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
) -> PublicArticleList:
    _public_headers(response)
    return service.list_public_articles(
        db,
        settings.site_id,
        channel=channel,
        tag=tag,
        query=q,
        page=page,
        page_size=page_size,
    )


@router.get("/articles/{slug}", response_model=PublicArticleView)
def get_public_article(
    slug: str,
    db: Db,
    settings: Config,
    response: Response,
) -> PublicArticleView:
    _public_headers(response)
    return service.get_public_article(db, settings.site_id, slug)


@router.get("/sitemap", response_model=SitemapResponse)
def get_sitemap(
    db: Db,
    settings: Config,
    response: Response,
) -> SitemapResponse:
    _public_headers(response)
    return service.get_sitemap(db, settings.site_id)


@router.get("/robots", response_class=PlainTextResponse)
def get_robots(
    db: Db,
    settings: Config,
    response: Response,
) -> PlainTextResponse:
    _public_headers(response)
    return PlainTextResponse(service.get_robots(db, settings.site_id))


@router.get("/redirects", response_model=RedirectList)
def list_redirects(
    db: Db,
    settings: Config,
    response: Response,
) -> RedirectList:
    _public_headers(response)
    return service.get_redirects(db, settings.site_id)


@preview_router.get("/preview/{resource_type}/{resource_id}")
def get_preview(
    resource_type: Literal["page", "article"],
    resource_id: uuid.UUID,
    token: Annotated[
        str,
        Header(alias="X-Preview-Token", min_length=16, max_length=2048),
    ],
    db: Db,
    settings: Config,
    request: Request,
) -> Response:
    _consume_preview_limit(settings, request)
    html = publishing_service.resolve_preview_html(
        db,
        settings,
        token,
        expected_resource_type=resource_type,
        expected_resource_id=resource_id,
    )
    logger.info(
        "preview served resource_type=%s request_id=%s",
        resource_type,
        getattr(request.state, "request_id", ""),
    )
    return Response(
        content=html,
        media_type="text/html",
        headers={
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": (
                "default-src 'none'; img-src https: data:; "
                "style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
            ),
        },
    )
