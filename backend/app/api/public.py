"""公开读取与预览消费路由，不依赖管理端会话。"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Callable
from typing import Annotated, Literal, TypeVar, cast

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.responses import PlainTextResponse
from sqlalchemy.orm import Session

from app.cms.public import service
from app.cms.publishing import service as publishing_service
from app.config import Settings, get_settings
from app.db import get_db
from app.schemas import (
    PublicArticleList,
    PublicArticleView,
    PublicChannelView,
    PublicPageView,
    PublicSiteView,
    RedirectList,
    SitemapResponse,
)
from app.shared_runtime import consume_rate_limit, read_public_cache, write_public_cache

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/public/v1", tags=["public"])
preview_router = APIRouter(tags=["preview"])
Db = Annotated[Session, Depends(get_db)]
Config = Annotated[Settings, Depends(get_settings)]
PageNumber = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=100)]

T = TypeVar("T")


def _consume_public_limit(db: Session, settings: Settings, request: Request) -> None:
    consume_rate_limit(
        db,
        settings.site_id,
        "public",
        _client_ip(settings, request),
        limit=settings.public_rate_limit,
        window_seconds=settings.public_rate_window_seconds,
    )


def _cached(
    db: Session,
    key: str,
    settings: Settings,
    loader: Callable[[], T],
) -> T:
    active_release_id = service.active_release_token(db, settings.site_id)
    cache_key = f"{settings.site_id}:{active_release_id}:{key}"
    cached = read_public_cache(db, cache_key)
    if cached is not None:
        return cast(T, cached)
    value = loader()
    write_public_cache(
        db,
        settings.site_id,
        cache_key,
        jsonable_encoder(value),
        ttl_seconds=settings.public_cache_ttl_seconds,
    )
    return value


def _public_headers(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Content-Type-Options"] = "nosniff"


def _client_ip(settings: Settings, request: Request) -> str:
    if settings.trust_proxy_headers:
        forwarded = request.headers.get("x-forwarded-for", "")
        if forwarded:
            return forwarded.split(",", 1)[0].strip()
    return request.client.host if request.client else "unknown"


def _consume_preview_limit(db: Session, settings: Settings, request: Request) -> None:
    consume_rate_limit(
        db,
        settings.site_id,
        "preview",
        _client_ip(settings, request),
        limit=settings.preview_rate_limit,
        window_seconds=settings.preview_rate_window_seconds,
    )


@router.get("/site", response_model=PublicSiteView)
def get_public_site(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> PublicSiteView:
    _public_headers(response)
    _consume_public_limit(db, settings, request)
    return _cached(
        db,
        f"site:{settings.site_id}",
        settings,
        lambda: service.get_public_site(db, settings.site_id),
    )


@router.get("/channels", response_model=list[PublicChannelView])
def get_public_channels(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> list[PublicChannelView]:
    _public_headers(response)
    _consume_public_limit(db, settings, request)
    return _cached(
        db,
        f"channels:{settings.site_id}",
        settings,
        lambda: service.get_public_channels(db, settings.site_id),
    )


@router.get("/pages/{slug}", response_model=PublicPageView)
def get_public_page(
    slug: str,
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> PublicPageView:
    _public_headers(response)
    _consume_public_limit(db, settings, request)
    return _cached(
        db,
        f"page:{settings.site_id}:{slug}",
        settings,
        lambda: service.get_public_page(db, settings.site_id, slug),
    )


@router.get("/home", response_model=PublicPageView)
def get_public_home_page(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> PublicPageView:
    _public_headers(response)
    _consume_public_limit(db, settings, request)
    return _cached(
        db,
        f"home:{settings.site_id}",
        settings,
        lambda: service.get_public_home_page(db, settings.site_id),
    )


@router.get("/articles", response_model=PublicArticleList)
def list_public_articles(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
    channel: Annotated[str | None, Query(max_length=255)] = None,
    tag: Annotated[str | None, Query(max_length=80)] = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
) -> PublicArticleList:
    _public_headers(response)
    _consume_public_limit(db, settings, request)
    return _cached(
        db,
        (f"articles:{settings.site_id}:{channel}:{tag}:{q}:{page}:{page_size}"),
        settings,
        lambda: service.list_public_articles(
            db,
            settings.site_id,
            channel=channel,
            tag=tag,
            query=q,
            page=page,
            page_size=page_size,
        ),
    )


@router.get("/articles/{slug}", response_model=PublicArticleView)
def get_public_article(
    slug: str,
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> PublicArticleView:
    _public_headers(response)
    _consume_public_limit(db, settings, request)
    return _cached(
        db,
        f"article:{settings.site_id}:{slug}",
        settings,
        lambda: service.get_public_article(db, settings.site_id, slug),
    )


@router.get("/sitemap", response_model=SitemapResponse)
def get_sitemap(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> SitemapResponse:
    _public_headers(response)
    _consume_public_limit(db, settings, request)
    return _cached(
        db,
        f"sitemap:{settings.site_id}",
        settings,
        lambda: service.get_sitemap(db, settings.site_id),
    )


@router.get("/robots", response_class=PlainTextResponse)
def get_robots(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> PlainTextResponse:
    _public_headers(response)
    _consume_public_limit(db, settings, request)
    body = _cached(
        db,
        f"robots:{settings.site_id}",
        settings,
        lambda: service.get_robots(db, settings.site_id),
    )
    return PlainTextResponse(body)


@router.get("/redirects", response_model=RedirectList)
def list_redirects(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> RedirectList:
    _public_headers(response)
    _consume_public_limit(db, settings, request)
    return _cached(
        db,
        f"redirects:{settings.site_id}",
        settings,
        lambda: service.get_redirects(db, settings.site_id),
    )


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
    _consume_preview_limit(db, settings, request)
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
