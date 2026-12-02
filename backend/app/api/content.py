"""cms_content 管理端 HTTP 路由。"""

from __future__ import annotations

import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy.orm import Session

from app.audit import client_ip
from app.cms.content import service, workflow
from app.cms.publishing import service as publishing_service
from app.config import Settings, get_settings
from app.db import get_db
from app.schemas import (
    ArticleCreateRequest,
    ArticleDetail,
    ArticleList,
    ArticleUpdateRequest,
    ChannelCreateRequest,
    ChannelList,
    ChannelMoveRequest,
    ChannelUpdateRequest,
    ChannelView,
    NavigationUpdateRequest,
    NavigationView,
    PageBlocksUpdateRequest,
    PageCreateRequest,
    PageDetail,
    PageList,
    PageUpdateRequest,
    PreviewLink,
    SiteUpdateRequest,
    SiteView,
    TagCreateRequest,
    TagList,
    TagUpdateRequest,
    TagView,
    WorkflowActionRequest,
)
from app.security.dependencies import require_permission
from app.security.service import Actor
from app.shared_runtime import consume_rate_limit

router = APIRouter(tags=["content"])
Db = Annotated[Session, Depends(get_db)]
Config = Annotated[Settings, Depends(get_settings)]
PageNumber = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=100)]


def _request_id(request: Request) -> str:
    return str(getattr(request.state, "request_id", ""))


def _consume_action_limit(
    db: Session,
    settings: Settings,
    request: Request,
    actor: Actor,
    scope: str,
) -> None:
    consume_rate_limit(
        db,
        settings.site_id,
        scope,
        f"{actor.membership_id}:{client_ip(settings, request)}",
        limit=settings.action_rate_limit,
        window_seconds=settings.action_rate_window_seconds,
    )


def _consume_preview_create_limit(
    db: Session,
    settings: Settings,
    request: Request,
    actor: Actor,
) -> None:
    _consume_action_limit(db, settings, request, actor, "preview-create")


@router.get(
    "/site",
    response_model=SiteView,
    dependencies=[Depends(require_permission("site.read"))],
)
def get_site(db: Db, request: Request) -> SiteView:
    return service.get_site(db, request.state.actor)


@router.patch(
    "/site",
    response_model=SiteView,
    dependencies=[Depends(require_permission("site.manage"))],
)
def update_site(payload: SiteUpdateRequest, db: Db, request: Request) -> SiteView:
    actor: Actor = request.state.actor
    return service.update_site(db, actor, payload, _request_id(request))


@router.get(
    "/navigation",
    response_model=NavigationView,
    dependencies=[Depends(require_permission("site.read"))],
)
def get_navigation(db: Db, request: Request) -> NavigationView:
    return service.get_navigation(db, request.state.actor)


@router.put(
    "/navigation",
    response_model=NavigationView,
    dependencies=[Depends(require_permission("site.manage"))],
)
def update_navigation(payload: NavigationUpdateRequest, db: Db, request: Request) -> NavigationView:
    actor: Actor = request.state.actor
    return service.update_navigation(db, actor, payload, _request_id(request))


@router.get(
    "/channels",
    response_model=ChannelList,
    dependencies=[Depends(require_permission("channel.read"))],
)
def list_channels(
    db: Db,
    request: Request,
    parent_id: uuid.UUID | None = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
) -> ChannelList:
    return service.list_channels(
        db,
        request.state.actor,
        parent_id=parent_id,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/channels",
    response_model=ChannelView,
    status_code=201,
    dependencies=[Depends(require_permission("channel.manage"))],
)
def create_channel(payload: ChannelCreateRequest, db: Db, request: Request) -> ChannelView:
    actor: Actor = request.state.actor
    return service.create_channel(db, actor, payload, _request_id(request))


@router.get(
    "/channels/{channel_id}",
    response_model=ChannelView,
    dependencies=[Depends(require_permission("channel.read"))],
)
def get_channel(channel_id: uuid.UUID, db: Db, request: Request) -> ChannelView:
    return service.get_channel(db, request.state.actor, channel_id)


@router.patch(
    "/channels/{channel_id}",
    response_model=ChannelView,
    dependencies=[Depends(require_permission("channel.manage"))],
)
def update_channel(
    channel_id: uuid.UUID,
    payload: ChannelUpdateRequest,
    db: Db,
    request: Request,
) -> ChannelView:
    actor: Actor = request.state.actor
    return service.update_channel(db, actor, channel_id, payload, _request_id(request))


@router.delete(
    "/channels/{channel_id}",
    status_code=204,
    dependencies=[Depends(require_permission("channel.manage"))],
)
def delete_channel(channel_id: uuid.UUID, db: Db, request: Request) -> Response:
    service.delete_channel(db, request.state.actor, channel_id, _request_id(request))
    return Response(status_code=204)


@router.post(
    "/channels/{channel_id}/move",
    response_model=ChannelView,
    dependencies=[Depends(require_permission("channel.manage"))],
)
def move_channel(
    channel_id: uuid.UUID,
    payload: ChannelMoveRequest,
    db: Db,
    request: Request,
) -> ChannelView:
    actor: Actor = request.state.actor
    return service.move_channel(db, actor, channel_id, payload, _request_id(request))


@router.get(
    "/pages",
    response_model=PageList,
    dependencies=[Depends(require_permission("content.read"))],
)
def list_pages(
    db: Db,
    request: Request,
    channel_id: uuid.UUID | None = None,
    status: Literal["draft", "pending_review", "approved", "published", "offline"] | None = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
) -> PageList:
    return service.list_pages(
        db,
        request.state.actor,
        channel_id=channel_id,
        status=status,
        query=q,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/pages",
    response_model=PageDetail,
    status_code=201,
    dependencies=[Depends(require_permission("content.write"))],
)
def create_page(payload: PageCreateRequest, db: Db, request: Request) -> PageDetail:
    actor: Actor = request.state.actor
    return service.create_page(db, actor, payload, _request_id(request))


@router.get(
    "/pages/{page_id}",
    response_model=PageDetail,
    dependencies=[Depends(require_permission("content.read"))],
)
def get_page(page_id: uuid.UUID, db: Db, request: Request) -> PageDetail:
    return service.get_page(db, request.state.actor, page_id)


@router.patch(
    "/pages/{page_id}",
    response_model=PageDetail,
    dependencies=[Depends(require_permission("content.write"))],
)
def update_page(
    page_id: uuid.UUID, payload: PageUpdateRequest, db: Db, request: Request
) -> PageDetail:
    actor: Actor = request.state.actor
    return service.update_page(db, actor, page_id, payload, _request_id(request))


@router.put(
    "/pages/{page_id}/blocks",
    response_model=PageDetail,
    dependencies=[Depends(require_permission("content.write"))],
)
def update_page_blocks(
    page_id: uuid.UUID,
    payload: PageBlocksUpdateRequest,
    db: Db,
    request: Request,
) -> PageDetail:
    actor: Actor = request.state.actor
    return service.save_page_blocks(db, actor, page_id, payload, _request_id(request))


@router.post(
    "/pages/{page_id}/submit-review",
    response_model=PageDetail,
    dependencies=[Depends(require_permission("content.write"))],
)
def submit_page_review(
    page_id: uuid.UUID,
    db: Db,
    request: Request,
    payload: WorkflowActionRequest | None = None,
) -> PageDetail:
    return workflow.submit_page_review(
        db,
        request.state.actor,
        page_id,
        payload.comment if payload else None,
        _request_id(request),
    )


@router.post(
    "/pages/{page_id}/approve",
    response_model=PageDetail,
    dependencies=[Depends(require_permission("content.review"))],
)
def approve_page_review(
    page_id: uuid.UUID,
    db: Db,
    request: Request,
    payload: WorkflowActionRequest | None = None,
) -> PageDetail:
    return workflow.approve_page_review(
        db,
        request.state.actor,
        page_id,
        payload.comment if payload else None,
        _request_id(request),
    )


@router.post(
    "/pages/{page_id}/reject",
    response_model=PageDetail,
    dependencies=[Depends(require_permission("content.review"))],
)
def reject_page_review(
    page_id: uuid.UUID,
    db: Db,
    request: Request,
    payload: WorkflowActionRequest | None = None,
) -> PageDetail:
    return workflow.reject_page_review(
        db,
        request.state.actor,
        page_id,
        payload.comment if payload else None,
        _request_id(request),
    )


@router.post(
    "/pages/{page_id}/withdraw",
    response_model=PageDetail,
    dependencies=[Depends(require_permission("content.write"))],
)
def withdraw_page_review(
    page_id: uuid.UUID,
    db: Db,
    request: Request,
    payload: WorkflowActionRequest | None = None,
) -> PageDetail:
    return workflow.withdraw_page_review(
        db,
        request.state.actor,
        page_id,
        payload.comment if payload else None,
        _request_id(request),
    )


@router.post(
    "/pages/{page_id}/preview",
    response_model=PreviewLink,
    status_code=201,
    dependencies=[Depends(require_permission("content.read"))],
)
def create_page_preview(
    page_id: uuid.UUID,
    db: Db,
    settings: Config,
    request: Request,
) -> PreviewLink:
    actor: Actor = request.state.actor
    _consume_preview_create_limit(db, settings, request, actor)
    return publishing_service.create_page_preview(
        db,
        actor,
        page_id,
        settings,
    )


@router.post(
    "/pages/{page_id}/unpublish",
    response_model=PageDetail,
    dependencies=[Depends(require_permission("content.publish"))],
)
def unpublish_page(
    page_id: uuid.UUID,
    db: Db,
    settings: Config,
    request: Request,
    payload: WorkflowActionRequest | None = None,
) -> PageDetail:
    actor: Actor = request.state.actor
    _consume_action_limit(db, settings, request, actor, "publish")
    return publishing_service.unpublish_page(
        db,
        actor,
        page_id,
        payload.comment if payload else None,
        _request_id(request),
    )


@router.delete(
    "/pages/{page_id}",
    status_code=204,
    dependencies=[Depends(require_permission("content.write"))],
)
def delete_page(page_id: uuid.UUID, db: Db, request: Request) -> Response:
    service.delete_page(db, request.state.actor, page_id, _request_id(request))
    return Response(status_code=204)


@router.get(
    "/articles",
    response_model=ArticleList,
    dependencies=[Depends(require_permission("content.read"))],
)
def list_articles(
    db: Db,
    request: Request,
    channel_id: uuid.UUID | None = None,
    tag_id: uuid.UUID | None = None,
    status: Literal["draft", "pending_review", "approved", "published", "offline"] | None = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
) -> ArticleList:
    return service.list_articles(
        db,
        request.state.actor,
        channel_id=channel_id,
        tag_id=tag_id,
        status=status,
        query=q,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/articles",
    response_model=ArticleDetail,
    status_code=201,
    dependencies=[Depends(require_permission("content.write"))],
)
def create_article(payload: ArticleCreateRequest, db: Db, request: Request) -> ArticleDetail:
    actor: Actor = request.state.actor
    return service.create_article(db, actor, payload, _request_id(request))


@router.get(
    "/articles/{article_id}",
    response_model=ArticleDetail,
    dependencies=[Depends(require_permission("content.read"))],
)
def get_article(article_id: uuid.UUID, db: Db, request: Request) -> ArticleDetail:
    return service.get_article(db, request.state.actor, article_id)


@router.patch(
    "/articles/{article_id}",
    response_model=ArticleDetail,
    dependencies=[Depends(require_permission("content.write"))],
)
def update_article(
    article_id: uuid.UUID,
    payload: ArticleUpdateRequest,
    db: Db,
    request: Request,
) -> ArticleDetail:
    actor: Actor = request.state.actor
    return service.update_article(db, actor, article_id, payload, _request_id(request))


@router.post(
    "/articles/{article_id}/submit-review",
    response_model=ArticleDetail,
    dependencies=[Depends(require_permission("content.write"))],
)
def submit_article_review(
    article_id: uuid.UUID,
    db: Db,
    request: Request,
    payload: WorkflowActionRequest | None = None,
) -> ArticleDetail:
    return workflow.submit_article_review(
        db,
        request.state.actor,
        article_id,
        payload.comment if payload else None,
        _request_id(request),
    )


@router.post(
    "/articles/{article_id}/approve",
    response_model=ArticleDetail,
    dependencies=[Depends(require_permission("content.review"))],
)
def approve_article_review(
    article_id: uuid.UUID,
    db: Db,
    request: Request,
    payload: WorkflowActionRequest | None = None,
) -> ArticleDetail:
    return workflow.approve_article_review(
        db,
        request.state.actor,
        article_id,
        payload.comment if payload else None,
        _request_id(request),
    )


@router.post(
    "/articles/{article_id}/reject",
    response_model=ArticleDetail,
    dependencies=[Depends(require_permission("content.review"))],
)
def reject_article_review(
    article_id: uuid.UUID,
    db: Db,
    request: Request,
    payload: WorkflowActionRequest | None = None,
) -> ArticleDetail:
    return workflow.reject_article_review(
        db,
        request.state.actor,
        article_id,
        payload.comment if payload else None,
        _request_id(request),
    )


@router.post(
    "/articles/{article_id}/withdraw",
    response_model=ArticleDetail,
    dependencies=[Depends(require_permission("content.write"))],
)
def withdraw_article_review(
    article_id: uuid.UUID,
    db: Db,
    request: Request,
    payload: WorkflowActionRequest | None = None,
) -> ArticleDetail:
    return workflow.withdraw_article_review(
        db,
        request.state.actor,
        article_id,
        payload.comment if payload else None,
        _request_id(request),
    )


@router.delete(
    "/articles/{article_id}",
    status_code=204,
    dependencies=[Depends(require_permission("content.write"))],
)
def delete_article(article_id: uuid.UUID, db: Db, request: Request) -> Response:
    service.delete_article(db, request.state.actor, article_id, _request_id(request))
    return Response(status_code=204)


@router.post(
    "/articles/{article_id}/preview",
    response_model=PreviewLink,
    status_code=201,
    dependencies=[Depends(require_permission("content.read"))],
)
def create_article_preview(
    article_id: uuid.UUID,
    db: Db,
    settings: Config,
    request: Request,
) -> PreviewLink:
    actor: Actor = request.state.actor
    _consume_preview_create_limit(db, settings, request, actor)
    return publishing_service.create_article_preview(
        db,
        actor,
        article_id,
        settings,
    )


@router.post(
    "/articles/{article_id}/unpublish",
    response_model=ArticleDetail,
    dependencies=[Depends(require_permission("content.publish"))],
)
def unpublish_article(
    article_id: uuid.UUID,
    db: Db,
    settings: Config,
    request: Request,
    payload: WorkflowActionRequest | None = None,
) -> ArticleDetail:
    actor: Actor = request.state.actor
    _consume_action_limit(db, settings, request, actor, "publish")
    return publishing_service.unpublish_article(
        db,
        actor,
        article_id,
        payload.comment if payload else None,
        _request_id(request),
    )


@router.get(
    "/tags",
    response_model=TagList,
    dependencies=[Depends(require_permission("content.read"))],
)
def list_tags(
    db: Db,
    request: Request,
    q: Annotated[str | None, Query(max_length=200)] = None,
    page: PageNumber = 1,
    page_size: PageSize = 20,
) -> TagList:
    return service.list_tags(
        db,
        request.state.actor,
        query=q,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/tags",
    response_model=TagView,
    status_code=201,
    dependencies=[Depends(require_permission("tag.manage"))],
)
def create_tag(payload: TagCreateRequest, db: Db, request: Request) -> TagView:
    actor: Actor = request.state.actor
    return service.create_tag(db, actor, payload, _request_id(request))


@router.patch(
    "/tags/{tag_id}",
    response_model=TagView,
    dependencies=[Depends(require_permission("tag.manage"))],
)
def update_tag(tag_id: uuid.UUID, payload: TagUpdateRequest, db: Db, request: Request) -> TagView:
    actor: Actor = request.state.actor
    return service.update_tag(db, actor, tag_id, payload, _request_id(request))


@router.delete(
    "/tags/{tag_id}",
    status_code=204,
    dependencies=[Depends(require_permission("tag.manage"))],
)
def delete_tag(tag_id: uuid.UUID, db: Db, request: Request) -> Response:
    service.delete_tag(db, request.state.actor, tag_id, _request_id(request))
    return Response(status_code=204)
