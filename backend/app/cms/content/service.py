"""站点、频道、页面、文章和标签的 M1 领域服务。"""

from __future__ import annotations

import hashlib
import json
import uuid
from datetime import UTC, datetime
from html.parser import HTMLParser
from posixpath import basename
from typing import Any, cast
from urllib.parse import unquote, urlsplit

import nh3
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit import add_audit_event
from app.cms.composition.validation import validate_page_blocks
from app.errors import ApiError, ErrorCode
from app.models import (
    Article,
    ArticleRevision,
    ArticleRevisionTag,
    Channel,
    ContentPath,
    Media,
    MediaReference,
    Page,
    PageRevision,
    PreviewToken,
    Redirect,
    Site,
    SiteMembership,
    SiteNavigation,
    Tag,
    User,
)
from app.schemas import (
    ArticleCreateRequest,
    ArticleDetail,
    ArticleList,
    ArticleSummary,
    ArticleUpdateRequest,
    Block,
    ChannelCreateRequest,
    ChannelList,
    ChannelMoveRequest,
    ChannelStatus,
    ChannelUpdateRequest,
    ChannelView,
    ContentStatus,
    NavigationUpdateRequest,
    NavigationView,
    NavItem,
    PageBlocksUpdateRequest,
    PageCreateRequest,
    PageDetail,
    PageList,
    PageSummary,
    PageUpdateRequest,
    Pagination,
    SiteUpdateRequest,
    SiteView,
    TagCreateRequest,
    TagList,
    TagRef,
    TagUpdateRequest,
    TagView,
    UserRef,
)
from app.security.service import Actor

RESERVED_SLUGS = frozenset(
    {"api", "public", "preview", "admin", "assets", "media", "sitemap", "robots", "healthz"}
)
_ALLOWED_TAGS = frozenset(
    {
        "p",
        "br",
        "strong",
        "b",
        "em",
        "i",
        "u",
        "s",
        "h2",
        "h3",
        "h4",
        "ul",
        "ol",
        "li",
        "blockquote",
        "a",
        "img",
        "figure",
        "figcaption",
        "table",
        "thead",
        "tbody",
        "tr",
        "th",
        "td",
        "code",
        "pre",
        "hr",
    }
)
_ALLOWED_ATTRIBUTES = {
    "a": {"href", "title", "target"},
    "img": {"src", "alt", "width", "height"},
    "th": {"colspan", "rowspan"},
    "td": {"colspan", "rowspan"},
}


class _ImageSourceParser(HTMLParser):
    """从已清洗 HTML 的实际 img[src] 属性收集引用。"""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.sources: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag != "img":
            return
        self.sources.extend(value for name, value in attrs if name == "src" and value)


def _now() -> datetime:
    return datetime.now(UTC)


def _hash_json(value: object) -> bytes:
    encoded = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).digest()


def _ensure_slug(slug: str) -> None:
    if slug in RESERVED_SLUGS:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "slug", "reason": "RESERVED_SLUG"},
        )


def _parse_uuid(value: str | uuid.UUID) -> uuid.UUID:
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(value)
    except ValueError as exc:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"reason": "INVALID_UUID"},
        ) from exc


def sanitize_html(value: str) -> str:
    """按首版白名单清洗正文，危险标签、属性和 URL 一律移除。"""

    def attribute_filter(tag: str, attribute: str, attribute_value: str) -> str | None:
        if tag != "img" or attribute != "src":
            return attribute_value
        decoded = unquote(attribute_value).strip()
        if not decoded or "\\" in decoded or any(ord(character) < 32 for character in decoded):
            return None
        parsed = urlsplit(decoded)
        if decoded.startswith("//") or parsed.username is not None or parsed.password is not None:
            return None
        if parsed.scheme == "https" and parsed.netloc:
            return attribute_value
        if not parsed.scheme and not parsed.netloc and decoded.startswith("/"):
            return attribute_value
        return None

    return nh3.clean(
        value,
        tags=_ALLOWED_TAGS,
        attributes=_ALLOWED_ATTRIBUTES,
        attribute_filter=attribute_filter,
        url_schemes={"http", "https", "mailto"},
        link_rel="noopener noreferrer",
        strip_comments=True,
    )


def _pagination(page: int, page_size: int, total: int) -> Pagination:
    return Pagination(
        page=page,
        page_size=page_size,
        total=total,
        total_pages=(total + page_size - 1) // page_size,
    )


def _revoke_preview_tokens(
    db: Session,
    site_id: uuid.UUID,
    resource_type: str,
    resource_id: uuid.UUID,
) -> None:
    db.execute(
        update(PreviewToken)
        .where(
            PreviewToken.site_id == site_id,
            PreviewToken.resource_type == resource_type,
            PreviewToken.resource_id == resource_id,
            PreviewToken.revoked_at.is_(None),
        )
        .values(revoked_at=_now())
    )


def _audit(
    db: Session,
    actor: Actor,
    request_id: str,
    action: str,
    resource_type: str,
    resource_id: uuid.UUID | None,
    diff: dict[str, Any] | None = None,
    *,
    from_state: str | None = None,
    to_state: str | None = None,
) -> None:
    add_audit_event(
        db,
        site_id=actor.site_id,
        actor_membership_id=actor.membership_id,
        actor_role=actor.role,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        from_state=from_state,
        to_state=to_state,
        diff=diff,
        request_id=request_id,
    )


def _get_site(db: Session, site_id: uuid.UUID) -> Site:
    site = db.scalar(select(Site).where(Site.id == site_id))
    if site is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return site


def get_site(db: Session, actor: Actor) -> SiteView:
    site = _get_site(db, actor.site_id)
    return SiteView(
        id=str(site.id),
        name=site.name,
        domain=site.domain,
        locale=site.locale,
        seo_defaults=site.seo_defaults,
        organization=site.organization,
        home_page_id=str(site.home_page_id) if site.home_page_id else None,
        updated_at=site.updated_at,
        revision=site.revision,
        created_at=site.created_at,
    )


def update_site(db: Session, actor: Actor, request: SiteUpdateRequest, request_id: str) -> SiteView:
    site = db.scalar(select(Site).where(Site.id == actor.site_id).with_for_update())
    if site is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    if site.revision != request.revision:
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={
                "expected_revision": request.revision,
                "current_revision": site.revision,
            },
        )
    payload = request.model_dump(
        exclude_unset=True,
        exclude_none=True,
        exclude={"revision", "home_page_id"},
    )
    if "home_page_id" in request.model_fields_set:
        payload["home_page_id"] = request.home_page_id
    old_home_page_id = site.home_page_id
    new_home_page_id = payload.get("home_page_id", old_home_page_id)
    if new_home_page_id is not None:
        _home_page_path_row(db, actor.site_id, new_home_page_id)
    if old_home_page_id != new_home_page_id:
        if old_home_page_id is not None and _page_exists(
            db,
            actor.site_id,
            old_home_page_id,
        ):
            _restore_page_channel_path(db, actor.site_id, old_home_page_id, actor)
        if new_home_page_id is not None:
            _set_page_home_path(db, actor.site_id, new_home_page_id, actor)
    if "domain" in payload:
        payload["domain"] = str(payload["domain"]).strip().lower()
    for field, value in payload.items():
        if isinstance(value, dict):
            setattr(site, field, value)
        else:
            setattr(site, field, value)
    site.revision += 1
    site.updated_at = _now()
    audit_diff: dict[str, Any] = {"revision": site.revision}
    if "home_page_id" in payload:
        audit_diff["home_page_id"] = str(old_home_page_id) if old_home_page_id is not None else None
        audit_diff["new_home_page_id"] = (
            str(new_home_page_id) if new_home_page_id is not None else None
        )
    _audit(db, actor, request_id, "site.updated", "site", site.id, audit_diff)
    db.commit()
    return get_site(db, actor)


def _navigation(db: Session, site_id: uuid.UUID) -> SiteNavigation:
    row = db.scalar(select(SiteNavigation).where(SiteNavigation.site_id == site_id))
    if row is None:
        row = SiteNavigation(site_id=site_id, items=[], revision=1)
        db.add(row)
        db.flush()
    return row


def get_navigation(db: Session, actor: Actor) -> NavigationView:
    row = db.scalar(select(SiteNavigation).where(SiteNavigation.site_id == actor.site_id))
    if row is None:
        return NavigationView(items=[], revision=1)
    return NavigationView(
        items=[NavItem.model_validate(item) for item in row.items],
        revision=row.revision,
    )


def update_navigation(
    db: Session, actor: Actor, request: NavigationUpdateRequest, request_id: str
) -> NavigationView:
    row = db.scalar(
        select(SiteNavigation).where(SiteNavigation.site_id == actor.site_id).with_for_update()
    )
    if row is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    if row.revision != request.revision:
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={
                "expected_revision": request.revision,
                "current_revision": row.revision,
            },
        )
    row.items = [item.model_dump(mode="json") for item in request.items]
    row.revision += 1
    row.updated_at = _now()
    _audit(db, actor, request_id, "navigation.updated", "navigation", row.id)
    db.commit()
    return NavigationView(
        items=[NavItem.model_validate(item) for item in row.items],
        revision=row.revision,
    )


def _channel_or_404(db: Session, site_id: uuid.UUID, channel_id: uuid.UUID) -> Channel:
    channel = db.scalar(
        select(Channel).where(
            Channel.site_id == site_id,
            Channel.id == channel_id,
            Channel.deleted_at.is_(None),
        )
    )
    if channel is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return channel


def _channel_view(channel: Channel) -> ChannelView:
    return ChannelView(
        id=str(channel.id),
        site_id=str(channel.site_id),
        parent_id=str(channel.parent_id) if channel.parent_id else None,
        name=channel.name,
        slug=channel.slug,
        path=channel.path,
        description=channel.description,
        sort_order=channel.sort_order,
        status=cast(ChannelStatus, channel.status),
        created_at=channel.created_at,
        updated_at=channel.updated_at,
        revision=channel.revision,
    )


def _channel_path(db: Session, site_id: uuid.UUID, parent_id: uuid.UUID | None, slug: str) -> str:
    if parent_id is None:
        return f"/{slug}"
    parent = _channel_or_404(db, site_id, parent_id)
    if parent.parent_id is not None:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "parent_id", "reason": "CHANNEL_DEPTH"},
        )
    if parent.status != "enabled":
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "parent_id", "reason": "CHANNEL_DISABLED"},
        )
    return f"{parent.path}/{slug}"


def list_channels(
    db: Session,
    actor: Actor,
    *,
    parent_id: uuid.UUID | None,
    page: int,
    page_size: int,
) -> ChannelList:
    filters = [Channel.site_id == actor.site_id, Channel.deleted_at.is_(None)]
    if parent_id is not None:
        filters.append(Channel.parent_id == parent_id)
    total = db.scalar(select(func.count()).select_from(Channel).where(*filters)) or 0
    rows = db.scalars(
        select(Channel)
        .where(*filters)
        .order_by(Channel.sort_order, Channel.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return ChannelList(
        items=[_channel_view(row) for row in rows],
        pagination=_pagination(page, page_size, total),
    )


def create_channel(
    db: Session, actor: Actor, request: ChannelCreateRequest, request_id: str
) -> ChannelView:
    _ensure_slug(request.slug)
    parent_id = _parse_uuid(request.parent_id) if request.parent_id else None
    path = _channel_path(db, actor.site_id, parent_id, request.slug)
    _clear_redirect_for_path(db, actor.site_id, path)
    channel = Channel(
        site_id=actor.site_id,
        parent_id=parent_id,
        name=request.name,
        slug=request.slug,
        path=path,
        description=request.description,
        sort_order=request.sort_order,
        status=request.status,
        revision=1,
    )
    db.add(channel)
    db.flush()
    _audit(db, actor, request_id, "channel.created", "channel", channel.id)
    db.commit()
    return _channel_view(channel)


def get_channel(db: Session, actor: Actor, channel_id: uuid.UUID) -> ChannelView:
    return _channel_view(_channel_or_404(db, actor.site_id, channel_id))


def _validate_revision(current: int, expected: int) -> None:
    if current != expected:
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={"expected_revision": expected, "current_revision": current},
        )


def _flush_revision(db: Session) -> None:
    """将同一资源的并发修订写入收敛为稳定的 409，而不是暴露数据库异常。"""
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={"reason": "REVISION_CONFLICT"},
        ) from exc


def _content_paths_for_channels(db: Session, site_id: uuid.UUID, channels: list[Channel]) -> None:
    channel_ids = [channel.id for channel in channels]
    if not channel_ids:
        return
    page_rows = db.execute(
        select(Page, PageRevision, ContentPath)
        .join(
            PageRevision,
            (PageRevision.site_id == Page.site_id) & (PageRevision.id == Page.current_revision_id),
        )
        .join(
            ContentPath,
            (ContentPath.site_id == Page.site_id)
            & (ContentPath.resource_type == "page")
            & (ContentPath.resource_id == Page.id),
        )
        .where(
            Page.site_id == site_id,
            Page.deleted_at.is_(None),
            PageRevision.channel_id.in_(channel_ids),
        )
    ).all()
    article_rows = db.execute(
        select(Article, ArticleRevision, ContentPath)
        .join(
            ArticleRevision,
            (ArticleRevision.site_id == Article.site_id)
            & (ArticleRevision.id == Article.current_revision_id),
        )
        .join(
            ContentPath,
            (ContentPath.site_id == Article.site_id)
            & (ContentPath.resource_type == "article")
            & (ContentPath.resource_id == Article.id),
        )
        .where(
            Article.site_id == site_id,
            Article.deleted_at.is_(None),
            ArticleRevision.channel_id.in_(channel_ids),
        )
    ).all()
    by_id = {channel.id: channel for channel in channels}
    home_page_id = db.scalar(select(Site.home_page_id).where(Site.id == site_id))
    for _, page_revision, registry in page_rows:
        channel = by_id.get(page_revision.channel_id)
        if channel is not None:
            old_path = registry.path
            new_path = (
                "/"
                if home_page_id == registry.resource_id
                else f"{channel.path}/{page_revision.slug}"
            )
            registry.path = new_path
            registry.revision += 1
            registry.updated_at = _now()
            _upsert_redirect(
                db,
                site_id,
                old_path,
                new_path,
                "page",
                registry.resource_id,
            )
    for _, article_revision, registry in article_rows:
        channel = by_id.get(article_revision.channel_id)
        if channel is not None:
            old_path = registry.path
            new_path = f"{channel.path}/{article_revision.slug}"
            registry.path = new_path
            registry.revision += 1
            registry.updated_at = _now()
            _upsert_redirect(
                db,
                site_id,
                old_path,
                new_path,
                "article",
                registry.resource_id,
            )


def _upsert_redirect(
    db: Session,
    site_id: uuid.UUID,
    from_path: str,
    to_path: str,
    source_type: str,
    source_id: uuid.UUID,
) -> None:
    if from_path == to_path:
        return
    db.execute(
        delete(Redirect).where(
            Redirect.site_id == site_id,
            Redirect.from_path == to_path,
        )
    )
    for chained in db.scalars(
        select(Redirect).where(
            Redirect.site_id == site_id,
            Redirect.to_path == from_path,
        )
    ).all():
        if chained.from_path == to_path:
            db.delete(chained)
        else:
            chained.to_path = to_path
            chained.updated_at = _now()
    row = db.scalar(
        select(Redirect).where(
            Redirect.site_id == site_id,
            Redirect.from_path == from_path,
        )
    )
    if row is None:
        db.add(
            Redirect(
                site_id=site_id,
                from_path=from_path,
                to_path=to_path,
                status_code=301,
                source_type=source_type,
                source_id=source_id,
                active=True,
            )
        )
    else:
        row.to_path = to_path
        row.status_code = 301
        row.source_type = source_type
        row.source_id = source_id
        row.active = True
        row.updated_at = _now()
    db.flush()


def _clear_redirect_for_path(
    db: Session,
    site_id: uuid.UUID,
    path: str,
) -> None:
    db.execute(
        delete(Redirect).where(
            Redirect.site_id == site_id,
            Redirect.from_path == path,
        )
    )


def _home_page_path_row(
    db: Session,
    site_id: uuid.UUID,
    page_id: uuid.UUID,
) -> tuple[Page, PageRevision, Channel, ContentPath]:
    row = db.execute(
        select(Page, PageRevision, Channel, ContentPath)
        .join(
            PageRevision,
            (PageRevision.site_id == Page.site_id) & (PageRevision.id == Page.current_revision_id),
        )
        .join(
            Channel,
            (Channel.site_id == PageRevision.site_id) & (Channel.id == PageRevision.channel_id),
        )
        .join(
            ContentPath,
            (ContentPath.site_id == Page.site_id)
            & (ContentPath.resource_type == "page")
            & (ContentPath.resource_id == Page.id),
        )
        .where(
            Page.site_id == site_id,
            Page.id == page_id,
            Page.deleted_at.is_(None),
            Channel.deleted_at.is_(None),
        )
    ).one_or_none()
    if row is None:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "home_page_id", "reason": "HOME_PAGE_NOT_FOUND"},
        )
    return row


def _set_page_home_path(
    db: Session,
    site_id: uuid.UUID,
    page_id: uuid.UUID,
    actor: Actor,
) -> None:
    page, revision, _, registry = _home_page_path_row(db, site_id, page_id)
    old_path = registry.path
    registry.path = "/"
    registry.revision += 1
    registry.updated_at = _now()
    _upsert_redirect(db, site_id, old_path, "/", "page", page.id)
    _refresh_page_approval_for_site_path(page, revision, actor)


def _restore_page_channel_path(
    db: Session,
    site_id: uuid.UUID,
    page_id: uuid.UUID,
    actor: Actor,
) -> None:
    page, revision, channel, registry = _home_page_path_row(db, site_id, page_id)
    new_path = f"{channel.path}/{revision.slug}"
    registry.path = new_path
    registry.revision += 1
    registry.updated_at = _now()
    _upsert_redirect(db, site_id, "/", new_path, "page", page.id)
    _refresh_page_approval_for_site_path(page, revision, actor)


def _refresh_page_approval_for_site_path(
    page: Page,
    revision: PageRevision,
    actor: Actor,
) -> None:
    """首页路径是站点配置变更；仅让已批准或已发布内容随下一批发布换路径。"""
    if page.status not in {"approved", "published"}:
        return
    page.status = "approved"
    page.approved_revision_id = revision.id
    page.approved_by = actor.membership_id
    page.approved_at = _now()
    page.updated_at = _now()


def _page_exists(db: Session, site_id: uuid.UUID, page_id: uuid.UUID) -> bool:
    return (
        db.scalar(
            select(Page.id).where(
                Page.site_id == site_id,
                Page.id == page_id,
                Page.deleted_at.is_(None),
            )
        )
        is not None
    )


def _rebuild_channel_paths(
    db: Session,
    actor: Actor,
    root: Channel,
    old_root_path: str,
) -> None:
    children = db.scalars(
        select(Channel).where(
            Channel.site_id == actor.site_id,
            Channel.parent_id == root.id,
            Channel.deleted_at.is_(None),
        )
    ).all()
    touched = [root, *children]
    if root.path != old_root_path:
        _upsert_redirect(
            db,
            actor.site_id,
            old_root_path,
            root.path,
            "channel",
            root.id,
        )
    for child in children:
        old_path = child.path
        new_path = f"{root.path}/{child.slug}"
        child.path = new_path
        child.updated_at = _now()
        _upsert_redirect(
            db,
            actor.site_id,
            old_path,
            new_path,
            "channel",
            child.id,
        )
    _content_paths_for_channels(db, actor.site_id, touched)


def update_channel(
    db: Session,
    actor: Actor,
    channel_id: uuid.UUID,
    request: ChannelUpdateRequest,
    request_id: str,
) -> ChannelView:
    channel = db.scalar(
        select(Channel)
        .where(
            Channel.site_id == actor.site_id,
            Channel.id == channel_id,
            Channel.deleted_at.is_(None),
        )
        .with_for_update()
    )
    if channel is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    _validate_revision(channel.revision, request.revision)
    old_path = channel.path
    payload = request.model_dump(exclude_none=True, exclude={"revision"})
    if "slug" in payload:
        _ensure_slug(str(payload["slug"]))
        channel.slug = str(payload["slug"])
        channel.path = (
            f"/{channel.slug}"
            if channel.parent_id is None
            else f"{_channel_or_404(db, actor.site_id, channel.parent_id).path}/{channel.slug}"
        )
    for field in ("name", "description", "status"):
        if field in payload:
            setattr(channel, field, payload[field])
    channel.revision += 1
    channel.updated_at = _now()
    _rebuild_channel_paths(db, actor, channel, old_path)
    _audit(db, actor, request_id, "channel.updated", "channel", channel.id)
    db.commit()
    return _channel_view(channel)


def move_channel(
    db: Session,
    actor: Actor,
    channel_id: uuid.UUID,
    request: ChannelMoveRequest,
    request_id: str,
) -> ChannelView:
    channel = db.scalar(
        select(Channel)
        .where(
            Channel.site_id == actor.site_id,
            Channel.id == channel_id,
            Channel.deleted_at.is_(None),
        )
        .with_for_update()
    )
    if channel is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    _validate_revision(channel.revision, request.revision)
    old_path = channel.path
    parent_id = _parse_uuid(request.parent_id) if request.parent_id else None
    if parent_id == channel.id:
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "CHANNEL_CYCLE"})
    children = db.scalar(
        select(func.count())
        .select_from(Channel)
        .where(
            Channel.site_id == actor.site_id,
            Channel.parent_id == channel.id,
            Channel.deleted_at.is_(None),
        )
    )
    if parent_id is not None and children:
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={"reason": "CHANNEL_WOULD_EXCEED_DEPTH"},
        )
    channel.parent_id = parent_id
    channel.sort_order = request.sort_order
    channel.path = _channel_path(db, actor.site_id, parent_id, channel.slug)
    channel.revision += 1
    channel.updated_at = _now()
    _rebuild_channel_paths(db, actor, channel, old_path)
    _audit(db, actor, request_id, "channel.moved", "channel", channel.id)
    db.commit()
    return _channel_view(channel)


def delete_channel(db: Session, actor: Actor, channel_id: uuid.UUID, request_id: str) -> None:
    channel = _channel_or_404(db, actor.site_id, channel_id)
    child_count = db.scalar(
        select(func.count())
        .select_from(Channel)
        .where(
            Channel.site_id == actor.site_id,
            Channel.parent_id == channel.id,
            Channel.deleted_at.is_(None),
        )
    )
    page_count = db.scalar(
        select(func.count())
        .select_from(Page)
        .join(
            PageRevision,
            (PageRevision.site_id == Page.site_id) & (PageRevision.id == Page.current_revision_id),
        )
        .where(
            Page.site_id == actor.site_id,
            Page.deleted_at.is_(None),
            PageRevision.channel_id == channel.id,
        )
    )
    article_count = db.scalar(
        select(func.count())
        .select_from(Article)
        .join(
            ArticleRevision,
            (ArticleRevision.site_id == Article.site_id)
            & (ArticleRevision.id == Article.current_revision_id),
        )
        .where(
            Article.site_id == actor.site_id,
            Article.deleted_at.is_(None),
            ArticleRevision.channel_id == channel.id,
        )
    )
    if child_count or page_count or article_count:
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "CHANNEL_NOT_EMPTY"})
    channel.deleted_at = _now()
    channel.updated_at = _now()
    channel.revision += 1
    _audit(db, actor, request_id, "channel.deleted", "channel", channel.id)
    db.commit()


def _channel_for_content(db: Session, site_id: uuid.UUID, channel_id: uuid.UUID) -> Channel:
    channel = db.scalar(
        select(Channel).where(
            Channel.site_id == site_id,
            Channel.id == channel_id,
            Channel.deleted_at.is_(None),
        )
    )
    if channel is None:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "channel_id", "reason": "CHANNEL_NOT_FOUND"},
        )
    if channel.status != "enabled":
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "channel_id", "reason": "CHANNEL_DISABLED"},
        )
    return channel


def _check_content_slug(
    db: Session,
    site_id: uuid.UUID,
    slug: str,
    resource_type: str,
    resource_id: uuid.UUID | None = None,
) -> None:
    _ensure_slug(slug)
    row = db.scalar(
        select(ContentPath).where(
            ContentPath.site_id == site_id,
            ContentPath.slug == slug,
        )
    )
    if row is not None and (
        resource_id is None or row.resource_type != resource_type or row.resource_id != resource_id
    ):
        raise ApiError(409, ErrorCode.CONFLICT, details={"field": "slug"})


def _set_content_path(
    db: Session,
    site_id: uuid.UUID,
    resource_type: str,
    resource_id: uuid.UUID,
    channel: Channel,
    slug: str,
) -> ContentPath:
    row = db.scalar(
        select(ContentPath).where(
            ContentPath.site_id == site_id,
            ContentPath.resource_type == resource_type,
            ContentPath.resource_id == resource_id,
        )
    )
    if row is None:
        new_path = f"{channel.path}/{slug}"
        _clear_redirect_for_path(db, site_id, new_path)
        row = ContentPath(
            site_id=site_id,
            resource_type=resource_type,
            resource_id=resource_id,
            slug=slug,
            path=new_path,
            revision=1,
        )
        db.add(row)
    else:
        old_path = row.path
        home_page_id = (
            db.scalar(select(Site.home_page_id).where(Site.id == site_id))
            if resource_type == "page"
            else None
        )
        new_path = (
            "/"
            if resource_type == "page" and home_page_id == resource_id
            else f"{channel.path}/{slug}"
        )
        row.slug = slug
        row.path = new_path
        row.revision += 1
        row.updated_at = _now()
        _upsert_redirect(
            db,
            site_id,
            old_path,
            new_path,
            resource_type,
            resource_id,
        )
    db.flush()
    return row


def _validate_block_media_and_urls(
    db: Session,
    site_id: uuid.UUID,
    blocks: list[dict[str, Any]],
) -> set[tuple[uuid.UUID, str]]:
    references: set[tuple[uuid.UUID, str]] = set()

    def visit(value: Any, path: str) -> None:
        if isinstance(value, list):
            for index, item in enumerate(value):
                visit(item, f"{path}.{index}")
            return
        if not isinstance(value, dict):
            return

        for key, item in value.items():
            item_path = f"{path}.{key}" if path else key
            if key.endswith("_media_id") and isinstance(item, str) and item:
                media_id = _parse_uuid(item)
                media = db.scalar(
                    select(Media).where(
                        Media.site_id == site_id,
                        Media.id == media_id,
                        Media.status == "ready",
                        Media.deleted_at.is_(None),
                    )
                )
                if media is None:
                    raise ApiError(
                        422,
                        ErrorCode.VALIDATION_ERROR,
                        details={"field": "blocks", "reason": "BLOCK_MEDIA_NOT_FOUND"},
                    )
                references.add((media.id, item_path))
            elif key in {"href", "cta_href", "src", "image_url"} and isinstance(item, str):
                decoded = unquote(item).strip()
                parsed = urlsplit(decoded)
                if (
                    not decoded
                    or "\\" in decoded
                    or decoded.startswith("//")
                    or parsed.username is not None
                    or parsed.password is not None
                    or not (
                        (not parsed.scheme and not parsed.netloc and decoded.startswith("/"))
                        or (parsed.scheme == "https" and bool(parsed.netloc))
                    )
                ):
                    raise ApiError(
                        422,
                        ErrorCode.VALIDATION_ERROR,
                        details={"field": "blocks", "reason": "BLOCK_URL_UNSAFE"},
                    )
                if key in {"src", "image_url"}:
                    storage_key = basename(parsed.path)
                    media = db.scalar(
                        select(Media).where(
                            Media.site_id == site_id,
                            Media.storage_key == storage_key,
                            Media.deleted_at.is_(None),
                        )
                    )
                    if media is not None:
                        references.add((media.id, item_path))
            visit(item, item_path)

    visit(blocks, "blocks")
    return references


def _replace_page_media_refs(
    db: Session,
    site_id: uuid.UUID,
    revision_id: uuid.UUID,
    references: set[tuple[uuid.UUID, str]],
) -> None:
    db.execute(
        delete(MediaReference).where(
            MediaReference.site_id == site_id,
            MediaReference.source_type == "page_revision",
            MediaReference.source_id == revision_id,
        )
    )
    for media_id, field_path in references:
        db.add(
            MediaReference(
                site_id=site_id,
                source_type="page_revision",
                source_id=revision_id,
                field_path=field_path,
                media_id=media_id,
            )
        )


def _enforce_owner(actor: Actor, owner_id: uuid.UUID) -> None:
    if actor.role == "author" and owner_id != actor.membership_id:
        raise ApiError(
            403,
            ErrorCode.FORBIDDEN,
            details={"reason": "OWNERSHIP_REQUIRED"},
        )


def _assert_content_editable(status: str) -> None:
    """按 SM-001 阻止待审锁定与已下线内容被编辑。"""
    if status == "pending_review":
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={"reason": "CONTENT_PENDING_REVIEW"},
        )
    if status == "offline":
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={"reason": "CONTENT_OFFLINE"},
        )
    if status not in {"draft", "approved", "published"}:
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={"reason": "CONTENT_STATUS_NOT_EDITABLE"},
        )


def _clear_review_state(row: Page | Article) -> None:
    row.last_submitted_by = None
    row.last_submitted_at = None
    row.approved_by = None
    row.approved_revision_id = None
    row.approved_at = None


def _page_row(
    db: Session,
    site_id: uuid.UUID,
    page_id: uuid.UUID,
    *,
    for_update: bool = False,
) -> tuple[Page, PageRevision, ContentPath]:
    statement = (
        select(Page, PageRevision, ContentPath)
        .join(
            PageRevision,
            (PageRevision.site_id == Page.site_id) & (PageRevision.id == Page.current_revision_id),
        )
        .join(
            ContentPath,
            (ContentPath.site_id == Page.site_id)
            & (ContentPath.resource_type == "page")
            & (ContentPath.resource_id == Page.id),
        )
        .where(
            Page.site_id == site_id,
            Page.id == page_id,
            Page.deleted_at.is_(None),
        )
    )
    if for_update:
        statement = statement.with_for_update()
    row = db.execute(statement).one_or_none()
    if row is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return row


def _page_summary(page: Page, revision: PageRevision, registry: ContentPath) -> PageSummary:
    return PageSummary(
        id=str(page.id),
        site_id=str(page.site_id),
        channel_id=str(revision.channel_id),
        title=revision.title,
        slug=revision.slug,
        path=registry.path,
        status=cast(ContentStatus, page.status),
        revision=page.revision,
        published_at=page.published_at,
        updated_at=page.updated_at,
    )


def _page_detail(page: Page, revision: PageRevision, registry: ContentPath) -> PageDetail:
    summary = _page_summary(page, revision, registry)
    return PageDetail(
        **summary.model_dump(),
        blocks=[Block.model_validate(block) for block in revision.blocks],
        seo=revision.seo,
        created_at=page.created_at,
    )


def list_pages(
    db: Session,
    actor: Actor,
    *,
    channel_id: uuid.UUID | None,
    status: str | None,
    query: str | None,
    page: int,
    page_size: int,
) -> PageList:
    filters = [Page.site_id == actor.site_id, Page.deleted_at.is_(None)]
    if actor.role == "author":
        filters.append(Page.owner_id == actor.membership_id)
    if channel_id is not None:
        filters.append(PageRevision.channel_id == channel_id)
    if status is not None:
        filters.append(Page.status == status)
    if query:
        filters.append(PageRevision.title.ilike(f"%{query}%"))
    base = (
        select(Page, PageRevision, ContentPath)
        .join(
            PageRevision,
            (PageRevision.site_id == Page.site_id) & (PageRevision.id == Page.current_revision_id),
        )
        .join(
            ContentPath,
            (ContentPath.site_id == Page.site_id)
            & (ContentPath.resource_type == "page")
            & (ContentPath.resource_id == Page.id),
        )
        .where(*filters)
    )
    total = db.scalar(select(func.count()).select_from(base.subquery())) or 0
    rows = db.execute(
        base.order_by(Page.updated_at.desc(), Page.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return PageList(
        items=[_page_summary(*row) for row in rows],
        pagination=_pagination(page, page_size, total),
    )


def create_page(
    db: Session, actor: Actor, request: PageCreateRequest, request_id: str
) -> PageDetail:
    channel = _channel_for_content(db, actor.site_id, _parse_uuid(request.channel_id))
    _check_content_slug(db, actor.site_id, request.slug, "page")
    page = Page(
        site_id=actor.site_id,
        status="draft",
        revision=1,
        owner_id=actor.membership_id,
    )
    db.add(page)
    db.flush()
    revision = PageRevision(
        site_id=actor.site_id,
        page_id=page.id,
        revision_number=1,
        channel_id=channel.id,
        title=request.title,
        slug=request.slug,
        blocks=[],
        seo=request.seo.model_dump() if request.seo else {},
        content_hash=_hash_json({"title": request.title, "slug": request.slug, "blocks": []}),
        created_by=actor.membership_id,
    )
    db.add(revision)
    db.flush()
    page.current_revision_id = revision.id
    registry = _set_content_path(db, actor.site_id, "page", page.id, channel, request.slug)
    _audit(db, actor, request_id, "page.created", "page", page.id)
    db.commit()
    return _page_detail(page, revision, registry)


def get_page(db: Session, actor: Actor, page_id: uuid.UUID) -> PageDetail:
    page, revision, registry = _page_row(db, actor.site_id, page_id)
    _enforce_owner(actor, page.owner_id)
    return _page_detail(page, revision, registry)


def update_page(
    db: Session,
    actor: Actor,
    page_id: uuid.UUID,
    request: PageUpdateRequest,
    request_id: str,
) -> PageDetail:
    page, current, registry = _page_row(db, actor.site_id, page_id, for_update=True)
    _enforce_owner(actor, page.owner_id)
    _assert_content_editable(page.status)
    _validate_revision(page.revision, request.revision)
    channel = (
        _channel_for_content(db, actor.site_id, _parse_uuid(request.channel_id))
        if request.channel_id
        else _channel_for_content(db, actor.site_id, current.channel_id)
    )
    slug = request.slug or current.slug
    _check_content_slug(db, actor.site_id, slug, "page", page.id)
    new_revision = PageRevision(
        site_id=actor.site_id,
        page_id=page.id,
        revision_number=page.revision + 1,
        channel_id=channel.id,
        title=request.title or current.title,
        slug=slug,
        blocks=current.blocks,
        seo=request.seo.model_dump() if request.seo else current.seo,
        content_hash=_hash_json(
            {
                "title": request.title or current.title,
                "slug": slug,
                "channel_id": str(channel.id),
                "blocks": current.blocks,
                "seo": request.seo.model_dump() if request.seo else current.seo,
            }
        ),
        created_by=actor.membership_id,
    )
    db.add(new_revision)
    _flush_revision(db)
    page.current_revision_id = new_revision.id
    page.revision = new_revision.revision_number
    page.status = "draft"
    _clear_review_state(page)
    page.updated_at = _now()
    _revoke_preview_tokens(db, actor.site_id, "page", page.id)
    registry = _set_content_path(db, actor.site_id, "page", page.id, channel, slug)
    _audit(db, actor, request_id, "page.updated", "page", page.id)
    db.commit()
    return _page_detail(page, new_revision, registry)


def save_page_blocks(
    db: Session,
    actor: Actor,
    page_id: uuid.UUID,
    request: PageBlocksUpdateRequest,
    request_id: str,
) -> PageDetail:
    page, current, registry_row = _page_row(db, actor.site_id, page_id, for_update=True)
    _enforce_owner(actor, page.owner_id)
    _assert_content_editable(page.status)
    _validate_revision(page.revision, request.revision)
    normalized_blocks = validate_page_blocks(
        request.blocks,
        existing_blocks=current.blocks,
    )
    media_refs = _validate_block_media_and_urls(
        db,
        actor.site_id,
        normalized_blocks,
    )
    revision = PageRevision(
        site_id=actor.site_id,
        page_id=page.id,
        revision_number=page.revision + 1,
        channel_id=current.channel_id,
        title=current.title,
        slug=current.slug,
        blocks=normalized_blocks,
        seo=current.seo,
        content_hash=_hash_json(
            {
                "title": current.title,
                "slug": current.slug,
                "channel_id": str(current.channel_id),
                "blocks": normalized_blocks,
                "seo": current.seo,
            }
        ),
        created_by=actor.membership_id,
    )
    db.add(revision)
    _flush_revision(db)
    page.current_revision_id = revision.id
    page.revision = revision.revision_number
    page.status = "draft"
    _clear_review_state(page)
    page.updated_at = _now()
    _revoke_preview_tokens(db, actor.site_id, "page", page.id)
    _replace_page_media_refs(db, actor.site_id, revision.id, media_refs)
    _audit(db, actor, request_id, "page.blocks_updated", "page", page.id)
    db.commit()
    return _page_detail(page, revision, registry_row)


def delete_page(db: Session, actor: Actor, page_id: uuid.UUID, request_id: str) -> None:
    page, revision, registry = _page_row(db, actor.site_id, page_id)
    _enforce_owner(actor, page.owner_id)
    if page.published_revision_id is not None and page.status != "offline":
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "CONTENT_PUBLISHED"})
    site = db.scalar(select(Site).where(Site.id == actor.site_id).with_for_update())
    if site is not None and site.home_page_id == page.id:
        previous_home_page_id = site.home_page_id
        site.home_page_id = None
        site.revision += 1
        site.updated_at = _now()
        # 首页删除只释放根路径；原频道路径继续占用，软删除页面不可被同 slug 静默复用。
        if registry.path == "/":
            channel = db.scalar(
                select(Channel).where(
                    Channel.site_id == actor.site_id,
                    Channel.id == revision.channel_id,
                )
            )
            if channel is None:
                raise ApiError(
                    409,
                    ErrorCode.CONFLICT,
                    details={"reason": "PAGE_CHANNEL_MISSING"},
                )
            registry.path = f"{channel.path}/{revision.slug}"
            registry.revision += 1
            registry.updated_at = _now()
            db.execute(
                delete(Redirect).where(
                    Redirect.site_id == actor.site_id,
                    Redirect.source_type == "page",
                    Redirect.source_id == page.id,
                )
            )
        _audit(
            db,
            actor,
            request_id,
            "site.home_page_cleared",
            "site",
            site.id,
            {"home_page_id": str(previous_home_page_id)},
        )
    page.deleted_at = _now()
    page.updated_at = _now()
    _revoke_preview_tokens(db, actor.site_id, "page", page.id)
    _audit(db, actor, request_id, "page.deleted", "page", page.id)
    db.commit()


def _active_tags(db: Session, site_id: uuid.UUID, tag_ids: list[uuid.UUID]) -> list[Tag]:
    parsed_ids = [_parse_uuid(tag_id) for tag_id in tag_ids]
    if len(set(parsed_ids)) != len(parsed_ids):
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "tag_ids", "reason": "DUPLICATE_TAG"},
        )
    rows = db.scalars(
        select(Tag).where(
            Tag.site_id == site_id,
            Tag.id.in_(parsed_ids),
            Tag.deleted_at.is_(None),
        )
    ).all()
    if len(rows) != len(parsed_ids):
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "tag_ids", "reason": "TAG_NOT_FOUND"},
        )
    by_id = {tag.id: tag for tag in rows}
    return [by_id[tag_id] for tag_id in parsed_ids]


def _article_row(
    db: Session,
    site_id: uuid.UUID,
    article_id: uuid.UUID,
    *,
    for_update: bool = False,
) -> tuple[Article, ArticleRevision, ContentPath, User]:
    statement = (
        select(Article, ArticleRevision, ContentPath, User)
        .join(
            ArticleRevision,
            (ArticleRevision.site_id == Article.site_id)
            & (ArticleRevision.id == Article.current_revision_id),
        )
        .join(
            ContentPath,
            (ContentPath.site_id == Article.site_id)
            & (ContentPath.resource_type == "article")
            & (ContentPath.resource_id == Article.id),
        )
        .join(
            SiteMembership,
            (SiteMembership.site_id == Article.site_id) & (SiteMembership.id == Article.author_id),
        )
        .join(
            User,
            User.id == SiteMembership.user_id,
        )
        .where(
            Article.site_id == site_id,
            Article.id == article_id,
            Article.deleted_at.is_(None),
        )
    )
    if for_update:
        statement = statement.with_for_update()
    row = db.execute(statement).one_or_none()
    if row is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    article, revision, registry, author = row
    return article, revision, registry, author


def _article_tags(db: Session, site_id: uuid.UUID, revision_id: uuid.UUID) -> list[tuple[Tag, int]]:
    rows = db.execute(
        select(Tag, ArticleRevisionTag.sort_order)
        .join(
            ArticleRevisionTag,
            (ArticleRevisionTag.site_id == Tag.site_id) & (ArticleRevisionTag.tag_id == Tag.id),
        )
        .where(
            ArticleRevisionTag.site_id == site_id,
            ArticleRevisionTag.article_revision_id == revision_id,
            Tag.deleted_at.is_(None),
        )
        .order_by(ArticleRevisionTag.sort_order)
    ).all()
    return [(tag, order) for tag, order in rows]


def _article_summary(
    db: Session,
    article: Article,
    revision: ArticleRevision,
    registry: ContentPath,
    author: User,
) -> ArticleSummary:
    tags = _article_tags(db, article.site_id, revision.id)
    return ArticleSummary(
        id=str(article.id),
        site_id=str(article.site_id),
        channel_id=str(revision.channel_id),
        title=revision.title,
        slug=revision.slug,
        path=registry.path,
        summary=revision.summary,
        status=cast(ContentStatus, article.status),
        cover_media_id=str(revision.cover_media_id) if revision.cover_media_id else None,
        revision=article.revision,
        author=UserRef(id=str(author.id), display_name=author.display_name),
        tags=[TagRef(id=str(tag.id), name=tag.name, slug=tag.slug) for tag, _ in tags],
        published_at=article.published_at,
        updated_at=article.updated_at,
    )


def _article_detail(
    db: Session,
    article: Article,
    revision: ArticleRevision,
    registry: ContentPath,
    author: User,
) -> ArticleDetail:
    summary = _article_summary(db, article, revision, registry, author)
    return ArticleDetail(
        **summary.model_dump(),
        body_html=revision.body_html,
        seo=revision.seo,
        created_at=article.created_at,
    )


def list_articles(
    db: Session,
    actor: Actor,
    *,
    channel_id: uuid.UUID | None,
    tag_id: uuid.UUID | None,
    status: str | None,
    query: str | None,
    page: int,
    page_size: int,
) -> ArticleList:
    filters = [Article.site_id == actor.site_id, Article.deleted_at.is_(None)]
    if actor.role == "author":
        filters.append(Article.author_id == actor.membership_id)
    if channel_id is not None:
        filters.append(ArticleRevision.channel_id == channel_id)
    if status is not None:
        filters.append(Article.status == status)
    if query:
        filters.append(ArticleRevision.title.ilike(f"%{query}%"))
    join_tag = ArticleRevisionTag if tag_id is not None else None
    base = (
        select(Article, ArticleRevision, ContentPath, User)
        .join(
            ArticleRevision,
            (ArticleRevision.site_id == Article.site_id)
            & (ArticleRevision.id == Article.current_revision_id),
        )
        .join(
            ContentPath,
            (ContentPath.site_id == Article.site_id)
            & (ContentPath.resource_type == "article")
            & (ContentPath.resource_id == Article.id),
        )
        .join(
            SiteMembership,
            (SiteMembership.site_id == Article.site_id) & (SiteMembership.id == Article.author_id),
        )
        .join(User, User.id == SiteMembership.user_id)
        .where(*filters)
    )
    if join_tag is not None:
        base = base.join(
            join_tag,
            (join_tag.site_id == ArticleRevision.site_id)
            & (join_tag.article_revision_id == ArticleRevision.id),
        ).where(join_tag.tag_id == tag_id)
    total = db.scalar(select(func.count()).select_from(base.subquery())) or 0
    rows = db.execute(
        base.order_by(Article.updated_at.desc(), Article.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return ArticleList(
        items=[_article_summary(db, *row) for row in rows],
        pagination=_pagination(page, page_size, total),
    )


def _validate_cover(
    db: Session, site_id: uuid.UUID, cover_id: uuid.UUID | None
) -> uuid.UUID | None:
    if not cover_id:
        return None
    parsed = _parse_uuid(cover_id)
    media = db.scalar(
        select(Media).where(
            Media.site_id == site_id,
            Media.id == parsed,
            Media.status == "ready",
            Media.deleted_at.is_(None),
        )
    )
    if media is None:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "cover_media_id", "reason": "MEDIA_NOT_FOUND"},
        )
    return parsed


def _replace_tags(
    db: Session,
    site_id: uuid.UUID,
    revision_id: uuid.UUID,
    tag_ids: list[uuid.UUID],
) -> None:
    tags = _active_tags(db, site_id, tag_ids)
    db.execute(
        delete(ArticleRevisionTag).where(
            ArticleRevisionTag.site_id == site_id,
            ArticleRevisionTag.article_revision_id == revision_id,
        )
    )
    for order, tag in enumerate(tags):
        db.add(
            ArticleRevisionTag(
                site_id=site_id,
                article_revision_id=revision_id,
                tag_id=tag.id,
                sort_order=order,
            )
        )
    db.flush()


def _replace_article_media_refs(
    db: Session,
    site_id: uuid.UUID,
    revision_id: uuid.UUID,
    cover_media_id: uuid.UUID | None,
    body_html: str,
) -> None:
    db.execute(
        delete(MediaReference).where(
            MediaReference.site_id == site_id,
            MediaReference.source_type == "article_revision",
            MediaReference.source_id == revision_id,
        )
    )
    refs: set[tuple[uuid.UUID, str]] = set()
    if cover_media_id:
        refs.add((cover_media_id, "cover_media_id"))
    parser = _ImageSourceParser()
    parser.feed(body_html)
    for src in parser.sources:
        key = basename(unquote(urlsplit(src).path))
        if not key:
            continue
        media = db.scalar(
            select(Media).where(
                Media.site_id == site_id,
                Media.storage_key == key,
                Media.deleted_at.is_(None),
            )
        )
        if media is not None:
            refs.add((media.id, f"body_html:{key}"))
    for media_id, field_path in refs:
        db.add(
            MediaReference(
                site_id=site_id,
                source_type="article_revision",
                source_id=revision_id,
                field_path=field_path,
                media_id=media_id,
            )
        )


def create_article(
    db: Session, actor: Actor, request: ArticleCreateRequest, request_id: str
) -> ArticleDetail:
    channel = _channel_for_content(db, actor.site_id, _parse_uuid(request.channel_id))
    _check_content_slug(db, actor.site_id, request.slug, "article")
    cover_id = _validate_cover(db, actor.site_id, request.cover_media_id)
    body = sanitize_html(request.body_html)
    if not body.strip():
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "body_html", "reason": "EMPTY_AFTER_SANITIZE"},
        )
    _active_tags(db, actor.site_id, request.tag_ids)
    article = Article(
        site_id=actor.site_id,
        status="draft",
        revision=1,
        author_id=actor.membership_id,
    )
    db.add(article)
    db.flush()
    revision = ArticleRevision(
        site_id=actor.site_id,
        article_id=article.id,
        revision_number=1,
        channel_id=channel.id,
        title=request.title,
        slug=request.slug,
        summary=request.summary,
        body_html=body,
        cover_media_id=cover_id,
        seo=request.seo.model_dump() if request.seo else {},
        content_hash=_hash_json(
            {
                "title": request.title,
                "slug": request.slug,
                "summary": request.summary,
                "body_html": body,
                "cover_media_id": str(cover_id) if cover_id else None,
                "tag_ids": [str(tag_id) for tag_id in request.tag_ids],
            }
        ),
        created_by=actor.membership_id,
    )
    db.add(revision)
    _flush_revision(db)
    article.current_revision_id = revision.id
    _replace_tags(db, actor.site_id, revision.id, request.tag_ids)
    _replace_article_media_refs(db, actor.site_id, revision.id, cover_id, body)
    registry = _set_content_path(db, actor.site_id, "article", article.id, channel, request.slug)
    _audit(db, actor, request_id, "article.created", "article", article.id)
    db.commit()
    author = db.scalar(select(User).where(User.id == actor.user_id))
    if author is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return _article_detail(db, article, revision, registry, author)


def get_article(db: Session, actor: Actor, article_id: uuid.UUID) -> ArticleDetail:
    article, revision, registry, author = _article_row(db, actor.site_id, article_id)
    _enforce_owner(actor, article.author_id)
    return _article_detail(db, article, revision, registry, author)


def update_article(
    db: Session,
    actor: Actor,
    article_id: uuid.UUID,
    request: ArticleUpdateRequest,
    request_id: str,
) -> ArticleDetail:
    article, current, registry, author = _article_row(
        db, actor.site_id, article_id, for_update=True
    )
    _enforce_owner(actor, article.author_id)
    _assert_content_editable(article.status)
    _validate_revision(article.revision, request.revision)
    channel = (
        _channel_for_content(db, actor.site_id, _parse_uuid(request.channel_id))
        if request.channel_id
        else _channel_for_content(db, actor.site_id, current.channel_id)
    )
    slug = request.slug or current.slug
    _check_content_slug(db, actor.site_id, slug, "article", article.id)
    cover_id = _validate_cover(
        db,
        actor.site_id,
        request.cover_media_id
        if "cover_media_id" in request.model_fields_set
        else current.cover_media_id,
    )
    body = sanitize_html(request.body_html) if request.body_html is not None else current.body_html
    if not body.strip():
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "body_html", "reason": "EMPTY_AFTER_SANITIZE"},
        )
    current_tags = db.scalars(
        select(ArticleRevisionTag.tag_id)
        .where(
            ArticleRevisionTag.site_id == actor.site_id,
            ArticleRevisionTag.article_revision_id == current.id,
        )
        .order_by(ArticleRevisionTag.sort_order)
    ).all()
    tag_ids = request.tag_ids if request.tag_ids is not None else list(current_tags)
    _active_tags(db, actor.site_id, tag_ids)
    revision = ArticleRevision(
        site_id=actor.site_id,
        article_id=article.id,
        revision_number=article.revision + 1,
        channel_id=channel.id,
        title=request.title or current.title,
        slug=slug,
        summary=request.summary if request.summary is not None else current.summary,
        body_html=body,
        cover_media_id=cover_id,
        seo=request.seo.model_dump() if request.seo else current.seo,
        content_hash=_hash_json(
            {
                "title": request.title or current.title,
                "slug": slug,
                "summary": request.summary if request.summary is not None else current.summary,
                "body_html": body,
                "cover_media_id": str(cover_id) if cover_id else None,
                "tag_ids": [str(tag_id) for tag_id in tag_ids],
            }
        ),
        created_by=actor.membership_id,
    )
    db.add(revision)
    db.flush()
    article.current_revision_id = revision.id
    article.revision = revision.revision_number
    article.status = "draft"
    _clear_review_state(article)
    article.updated_at = _now()
    _revoke_preview_tokens(db, actor.site_id, "article", article.id)
    _replace_tags(db, actor.site_id, revision.id, tag_ids)
    _replace_article_media_refs(db, actor.site_id, revision.id, cover_id, body)
    registry = _set_content_path(db, actor.site_id, "article", article.id, channel, slug)
    _audit(db, actor, request_id, "article.updated", "article", article.id)
    db.commit()
    return _article_detail(db, article, revision, registry, author)


def delete_article(db: Session, actor: Actor, article_id: uuid.UUID, request_id: str) -> None:
    article, revision, _, _ = _article_row(db, actor.site_id, article_id)
    del revision
    _enforce_owner(actor, article.author_id)
    if article.published_revision_id is not None and article.status != "offline":
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "CONTENT_PUBLISHED"})
    article.deleted_at = _now()
    article.updated_at = _now()
    _revoke_preview_tokens(db, actor.site_id, "article", article.id)
    _audit(db, actor, request_id, "article.deleted", "article", article.id)
    db.commit()


def _tag_view(tag: Tag) -> TagView:
    return TagView(
        id=str(tag.id),
        name=tag.name,
        slug=tag.slug,
        created_at=tag.created_at,
        revision=tag.revision,
    )


def list_tags(
    db: Session, actor: Actor, *, query: str | None, page: int, page_size: int
) -> TagList:
    filters = [Tag.site_id == actor.site_id, Tag.deleted_at.is_(None)]
    if query:
        filters.append(or_(Tag.name.ilike(f"%{query}%"), Tag.slug.ilike(f"%{query}%")))
    total = db.scalar(select(func.count()).select_from(Tag).where(*filters)) or 0
    rows = db.scalars(
        select(Tag)
        .where(*filters)
        .order_by(Tag.created_at.desc(), Tag.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return TagList(
        items=[_tag_view(row) for row in rows],
        pagination=_pagination(page, page_size, total),
    )


def create_tag(db: Session, actor: Actor, request: TagCreateRequest, request_id: str) -> TagView:
    _ensure_slug(request.slug)
    tag = Tag(
        site_id=actor.site_id,
        name=request.name.strip(),
        slug=request.slug,
        revision=1,
    )
    db.add(tag)
    db.flush()
    _audit(db, actor, request_id, "tag.created", "tag", tag.id)
    db.commit()
    return _tag_view(tag)


def _tag_or_404(db: Session, site_id: uuid.UUID, tag_id: uuid.UUID) -> Tag:
    tag = db.scalar(
        select(Tag).where(
            Tag.site_id == site_id,
            Tag.id == tag_id,
            Tag.deleted_at.is_(None),
        )
    )
    if tag is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return tag


def update_tag(
    db: Session,
    actor: Actor,
    tag_id: uuid.UUID,
    request: TagUpdateRequest,
    request_id: str,
) -> TagView:
    tag = db.scalar(
        select(Tag)
        .where(
            Tag.site_id == actor.site_id,
            Tag.id == tag_id,
            Tag.deleted_at.is_(None),
        )
        .with_for_update()
    )
    if tag is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    _validate_revision(tag.revision, request.revision)
    if request.slug is not None:
        _ensure_slug(request.slug)
        tag.slug = request.slug
    if request.name is not None:
        tag.name = request.name.strip()
    tag.revision += 1
    tag.updated_at = _now()
    _audit(db, actor, request_id, "tag.updated", "tag", tag.id)
    db.commit()
    return _tag_view(tag)


def delete_tag(db: Session, actor: Actor, tag_id: uuid.UUID, request_id: str) -> None:
    tag = _tag_or_404(db, actor.site_id, tag_id)
    db.execute(
        delete(ArticleRevisionTag).where(
            ArticleRevisionTag.site_id == actor.site_id,
            ArticleRevisionTag.tag_id == tag.id,
        )
    )
    tag.deleted_at = _now()
    tag.updated_at = _now()
    tag.revision += 1
    _audit(db, actor, request_id, "tag.deleted", "tag", tag.id)
    db.commit()
