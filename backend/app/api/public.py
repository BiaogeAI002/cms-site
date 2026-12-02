"""公开读取与预览消费路由，不依赖管理端会话。"""

from __future__ import annotations

import hashlib
import logging
import uuid
from collections.abc import Callable
from typing import Annotated, Literal, TypeVar, cast

from fastapi import APIRouter, Depends, Header, Query, Request, Response
from fastapi.encoders import jsonable_encoder
from fastapi.responses import PlainTextResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.audit import add_audit_event, client_ip, current_request_id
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
    try:
        consume_rate_limit(
            db,
            settings.site_id,
            "public",
            client_ip(settings, request),
            limit=settings.public_rate_limit,
            window_seconds=settings.public_rate_window_seconds,
        )
    except SQLAlchemyError as exc:
        db.rollback()
        raise ApiError(503, ErrorCode.SERVICE_UNAVAILABLE) from exc


def _cached(
    db: Session,
    key: str,
    settings: Settings,
    loader: Callable[[], T],
) -> T:
    active_release_id = service.active_release_token(db, settings.site_id)
    cache_key = f"{settings.site_id}:{active_release_id}:{key}"
    try:
        cached = read_public_cache(db, cache_key)
    except SQLAlchemyError:
        db.rollback()
        cached = None
    if cached is not None:
        return cast(T, cached)
    value = loader()
    try:
        write_public_cache(
            db,
            settings.site_id,
            cache_key,
            jsonable_encoder(value),
            ttl_seconds=settings.public_cache_ttl_seconds,
        )
    except SQLAlchemyError:
        db.rollback()
    return value


def _public_headers(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Content-Type-Options"] = "nosniff"


def _consume_preview_limit(db: Session, settings: Settings, request: Request) -> None:
    try:
        consume_rate_limit(
            db,
            settings.site_id,
            "preview",
            client_ip(settings, request),
            limit=settings.preview_rate_limit,
            window_seconds=settings.preview_rate_window_seconds,
        )
    except SQLAlchemyError as exc:
        db.rollback()
        raise ApiError(503, ErrorCode.SERVICE_UNAVAILABLE) from exc


def _serve_public(
    db: Session,
    settings: Settings,
    request: Request,
    *,
    resource_type: str,
    resource_id: uuid.UUID | None,
    cache_key: str,
    loader: Callable[[], T],
) -> T:
    should_audit = _should_audit_public_request(settings)
    try:
        _consume_public_limit(db, settings, request)
        result = _cached(db, cache_key, settings, loader)
    except ApiError as exc:
        db.rollback()
        if should_audit:
            add_audit_event(
                db,
                site_id=settings.site_id,
                actor_membership_id=None,
                action="public.read",
                resource_type=resource_type,
                resource_id=resource_id,
                request_id=current_request_id(),
                diff={
                    "path": request.url.path,
                    "method": request.method,
                    "status_code": exc.status_code,
                    "reason": exc.code.value,
                },
            )
            db.commit()
        raise
    if should_audit:
        add_audit_event(
            db,
            site_id=settings.site_id,
            actor_membership_id=None,
            action="public.read",
            resource_type=resource_type,
            resource_id=resource_id,
            request_id=current_request_id(),
            diff={
                "path": request.url.path,
                "method": request.method,
                "status_code": 200,
            },
        )
        db.commit()
    return result


def _should_audit_public_request(settings: Settings) -> bool:
    if settings.public_audit_sample_percent >= 100:
        return True
    if settings.public_audit_sample_percent <= 0:
        return False
    request_id = current_request_id()
    sample = (
        int.from_bytes(
            hashlib.sha256(request_id.encode("utf-8")).digest()[:2],
            "big",
        )
        % 100
    )
    return sample < settings.public_audit_sample_percent


@router.get("/site", response_model=PublicSiteView)
def get_public_site(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> PublicSiteView:
    _public_headers(response)
    return _serve_public(
        db,
        settings,
        request,
        resource_type="site",
        resource_id=None,
        cache_key=f"site:{settings.site_id}",
        loader=lambda: service.get_public_site(db, settings.site_id),
    )


@router.get("/channels", response_model=list[PublicChannelView])
def get_public_channels(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> list[PublicChannelView]:
    _public_headers(response)
    return _serve_public(
        db,
        settings,
        request,
        resource_type="channel",
        resource_id=None,
        cache_key=f"channels:{settings.site_id}",
        loader=lambda: service.get_public_channels(db, settings.site_id),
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
    return _serve_public(
        db,
        settings,
        request,
        resource_type="page",
        resource_id=None,
        cache_key=f"page:{settings.site_id}:{slug}",
        loader=lambda: service.get_public_page(db, settings.site_id, slug),
    )


@router.get("/home", response_model=PublicPageView)
def get_public_home_page(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> PublicPageView:
    _public_headers(response)
    return _serve_public(
        db,
        settings,
        request,
        resource_type="page",
        resource_id=None,
        cache_key=f"home:{settings.site_id}",
        loader=lambda: service.get_public_home_page(db, settings.site_id),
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
    return _serve_public(
        db,
        settings,
        request,
        resource_type="article",
        resource_id=None,
        cache_key=f"articles:{settings.site_id}:{channel}:{tag}:{q}:{page}:{page_size}",
        loader=lambda: service.list_public_articles(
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
    return _serve_public(
        db,
        settings,
        request,
        resource_type="article",
        resource_id=None,
        cache_key=f"article:{settings.site_id}:{slug}",
        loader=lambda: service.get_public_article(db, settings.site_id, slug),
    )


@router.get("/sitemap", response_model=SitemapResponse)
def get_sitemap(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> SitemapResponse:
    _public_headers(response)
    return _serve_public(
        db,
        settings,
        request,
        resource_type="sitemap",
        resource_id=None,
        cache_key=f"sitemap:{settings.site_id}",
        loader=lambda: service.get_sitemap(db, settings.site_id),
    )


@router.get("/robots", response_class=PlainTextResponse)
def get_robots(
    db: Db,
    settings: Config,
    response: Response,
    request: Request,
) -> PlainTextResponse:
    _public_headers(response)
    body = _serve_public(
        db,
        settings,
        request,
        resource_type="robots",
        resource_id=None,
        cache_key=f"robots:{settings.site_id}",
        loader=lambda: service.get_robots(db, settings.site_id),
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
    return _serve_public(
        db,
        settings,
        request,
        resource_type="redirects",
        resource_id=None,
        cache_key=f"redirects:{settings.site_id}",
        loader=lambda: service.get_redirects(db, settings.site_id),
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
    try:
        _consume_preview_limit(db, settings, request)
        html = publishing_service.resolve_preview_html(
            db,
            settings,
            token,
            expected_resource_type=resource_type,
            expected_resource_id=resource_id,
        )
    except ApiError as exc:
        db.rollback()
        add_audit_event(
            db,
            site_id=settings.site_id,
            actor_membership_id=None,
            action="preview.accessed",
            resource_type=resource_type,
            resource_id=resource_id,
            request_id=current_request_id(),
            diff={"status_code": exc.status_code, "reason": exc.code.value},
        )
        db.commit()
        raise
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
