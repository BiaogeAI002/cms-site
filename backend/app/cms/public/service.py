"""公开站点只读投影：仅消费 active 发布快照。"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any, cast

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.cms.content.service import sanitize_html
from app.errors import ApiError, ErrorCode
from app.models import PublishSlot, Release, ReleaseItem
from app.schemas import (
    Pagination,
    PublicArticleList,
    PublicArticleSummary,
    PublicArticleView,
    PublicChannelView,
    PublicPageView,
    PublicSiteView,
    RedirectList,
    RedirectView,
    SitemapEntryView,
    SitemapResponse,
)


def _active_release(db: Session, site_id: uuid.UUID) -> Release:
    slot = db.scalar(
        select(PublishSlot).where(
            PublishSlot.site_id == site_id,
            PublishSlot.slot_key == "default",
        )
    )
    if slot is None or slot.current_release_id is None:
        raise ApiError(404, ErrorCode.NOT_FOUND, details={"reason": "NO_ACTIVE_RELEASE"})
    release = db.scalar(
        select(Release).where(
            Release.site_id == site_id,
            Release.id == slot.current_release_id,
            Release.status == "succeeded",
            Release.activation_state == "active",
        )
    )
    if release is not None:
        return release
    fallback = db.scalar(
        select(Release)
        .where(
            Release.site_id == site_id,
            Release.status == "succeeded",
            Release.activation_state == "active",
        )
        .order_by(Release.finished_at.desc(), Release.created_at.desc(), Release.id.desc())
    )
    if fallback is None:
        raise ApiError(404, ErrorCode.NOT_FOUND, details={"reason": "NO_ACTIVE_RELEASE"})
    return fallback


def active_release_token(db: Session, site_id: uuid.UUID) -> uuid.UUID:
    """返回当前对外服务批次 ID，用于公开缓存随发布切换立即失效。"""
    return _active_release(db, site_id).id


def _items(db: Session, site_id: uuid.UUID, release_id: uuid.UUID) -> list[ReleaseItem]:
    return list(
        db.scalars(
            select(ReleaseItem)
            .where(
                ReleaseItem.site_id == site_id,
                ReleaseItem.release_id == release_id,
            )
            .order_by(ReleaseItem.path)
        ).all()
    )


def _snapshots(items: list[ReleaseItem], resource_type: str) -> list[dict[str, Any]]:
    return [item.snapshot for item in items if item.resource_type == resource_type]


def get_public_site(db: Session, site_id: uuid.UUID) -> PublicSiteView:
    release = _active_release(db, site_id)
    site = cast(dict[str, Any], release.snapshot_manifest.get("site", {}))
    navigation = site.get("navigation", {"items": [], "revision": 1})
    if isinstance(navigation, list):
        navigation = {"items": navigation, "revision": 1}
    return PublicSiteView(
        id=str(site.get("id", site_id)),
        name=str(site.get("name", "")),
        domain=str(site.get("domain", "")),
        locale=str(site.get("locale", "zh-CN")),
        navigation=navigation,
        seo_defaults=cast(dict[str, Any], site.get("seo_defaults", {})),
        organization=cast(dict[str, Any], site.get("organization", {})),
        updated_at=site.get("updated_at") or release.created_at,
    )


def get_public_channels(db: Session, site_id: uuid.UUID) -> list[PublicChannelView]:
    release = _active_release(db, site_id)
    site = cast(dict[str, Any], release.snapshot_manifest.get("site", {}))
    channels = site.get("channels", [])
    if isinstance(channels, list) and channels:
        return [PublicChannelView.model_validate(channel) for channel in channels]
    return _legacy_channel_tree(db, site_id, release.id)


def _legacy_channel_tree(
    db: Session,
    site_id: uuid.UUID,
    release_id: uuid.UUID,
) -> list[PublicChannelView]:
    leaves: dict[str, uuid.UUID] = {}
    for item in _items(db, site_id, release_id):
        if item.resource_type not in {"page", "article"}:
            continue
        path = str(item.snapshot.get("path", ""))
        channel_path = path.rsplit("/", 1)[0]
        if not channel_path:
            continue
        channel_id = item.snapshot.get("channel_id")
        try:
            leaves[channel_path] = uuid.UUID(str(channel_id))
        except (TypeError, ValueError):
            leaves[channel_path] = uuid.uuid5(
                uuid.NAMESPACE_URL,
                f"{site_id}:{channel_path}",
            )
    nodes: dict[str, PublicChannelView] = {}
    roots: list[PublicChannelView] = []
    for channel_path in sorted(leaves, key=lambda value: (value.count("/"), value)):
        segments = [segment for segment in channel_path.split("/") if segment]
        current_path = ""
        parent: PublicChannelView | None = None
        for segment in segments:
            current_path += f"/{segment}"
            node = nodes.get(current_path)
            if node is None:
                node_id = (
                    leaves[current_path]
                    if current_path in leaves
                    else uuid.uuid5(
                        uuid.NAMESPACE_URL,
                        f"{site_id}:{current_path}",
                    )
                )
                node = PublicChannelView(
                    id=str(node_id),
                    name=segment,
                    slug=segment,
                    path=current_path,
                    description=None,
                    children=[],
                )
                nodes[current_path] = node
                if parent is None:
                    roots.append(node)
                else:
                    parent.children.append(node)
            parent = node
    return roots


def get_public_page(db: Session, site_id: uuid.UUID, slug: str) -> PublicPageView:
    release = _active_release(db, site_id)
    page = next(
        (
            snapshot
            for snapshot in _snapshots(_items(db, site_id, release.id), "page")
            if snapshot.get("slug") == slug
        ),
        None,
    )
    if page is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return PublicPageView.model_validate(
        {
            "title": page["title"],
            "slug": page["slug"],
            "path": page["path"],
            "blocks": page.get("blocks", []),
            "seo": page.get("seo", {}),
            "published_at": page["published_at"],
            "updated_at": page["updated_at"],
        }
    )


def get_public_home_page(db: Session, site_id: uuid.UUID) -> PublicPageView:
    release = _active_release(db, site_id)
    page = next(
        (
            snapshot
            for snapshot in _snapshots(_items(db, site_id, release.id), "page")
            if snapshot.get("path") == "/"
        ),
        None,
    )
    if page is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return PublicPageView.model_validate(
        {
            "title": page["title"],
            "slug": page["slug"],
            "path": "/",
            "blocks": page.get("blocks", []),
            "seo": page.get("seo", {}),
            "published_at": page["published_at"],
            "updated_at": page["updated_at"],
        }
    )


def get_public_article(
    db: Session,
    site_id: uuid.UUID,
    slug: str,
) -> PublicArticleView:
    release = _active_release(db, site_id)
    article = next(
        (
            snapshot
            for snapshot in _snapshots(_items(db, site_id, release.id), "article")
            if snapshot.get("slug") == slug
        ),
        None,
    )
    if article is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return PublicArticleView.model_validate(
        {
            **article,
            "body_html": sanitize_html(str(article.get("body_html", ""))),
            "cover_url": article.get("cover_url"),
            "tags": article.get("tags", []),
            "author_name": article.get("author_name") or "",
        }
    )


def _channel_ids_by_path(db: Session, site_id: uuid.UUID, path: str) -> set[str]:
    channels = get_public_channels(db, site_id)
    found: set[str] = set()

    def visit(channel: PublicChannelView) -> None:
        if channel.path == path:
            found.add(channel.id)
        for child in channel.children:
            visit(child)

    for channel in channels:
        visit(channel)
    return found


def list_public_articles(
    db: Session,
    site_id: uuid.UUID,
    *,
    channel: str | None,
    tag: str | None,
    query: str | None,
    page: int,
    page_size: int,
) -> PublicArticleList:
    release = _active_release(db, site_id)
    snapshots = _snapshots(_items(db, site_id, release.id), "article")
    if channel:
        allowed_channel_ids = _channel_ids_by_path(db, site_id, channel)
        snapshots = [
            item for item in snapshots if str(item.get("channel_id")) in allowed_channel_ids
        ]
    if tag:
        snapshots = [
            item
            for item in snapshots
            if any(tag_ref.get("slug") == tag for tag_ref in item.get("tags", []))
        ]
    if query:
        needle = query.casefold()
        snapshots = [
            item
            for item in snapshots
            if needle in str(item.get("title", "")).casefold()
            or needle in str(item.get("summary", "")).casefold()
        ]
    snapshots.sort(
        key=lambda item: (str(item.get("published_at", "")), str(item.get("path", ""))),
        reverse=True,
    )
    total = len(snapshots)
    offset = (page - 1) * page_size
    selected = snapshots[offset : offset + page_size]
    return PublicArticleList(
        items=[
            PublicArticleSummary.model_validate(
                {
                    key: item.get(key)
                    for key in (
                        "title",
                        "slug",
                        "path",
                        "summary",
                        "cover_url",
                        "tags",
                        "published_at",
                    )
                }
            )
            for item in selected
        ],
        pagination=Pagination(
            page=page,
            page_size=page_size,
            total=total,
            total_pages=(total + page_size - 1) // page_size,
        ),
    )


def _site_url(site: dict[str, Any]) -> str:
    domain = str(site.get("domain", "localhost")).strip().rstrip("/")
    if domain.startswith(("http://", "https://")):
        return domain
    return f"https://{domain}"


def get_sitemap(db: Session, site_id: uuid.UUID) -> SitemapResponse:
    release = _active_release(db, site_id)
    site = cast(dict[str, Any], release.snapshot_manifest.get("site", {}))
    site_url = _site_url(site)
    entries: list[SitemapEntryView] = []
    for item in _items(db, site_id, release.id):
        snapshot = item.snapshot
        if snapshot.get("seo", {}).get("noindex") is True:
            continue
        path = str(snapshot["path"])
        changefreq = "weekly" if item.resource_type == "article" or path == "/" else "monthly"
        priority = 1.0 if path == "/" else 0.7 if item.resource_type == "article" else 0.8
        entries.append(
            SitemapEntryView(
                loc=f"{site_url}{path}",
                lastmod=snapshot.get("updated_at") or release.finished_at or datetime.now(UTC),
                changefreq=cast(Any, changefreq),
                priority=priority,
            )
        )
    return SitemapResponse(
        site_url=site_url,
        entries=sorted(entries, key=lambda entry: entry.loc),
    )


def get_redirects(db: Session, site_id: uuid.UUID) -> RedirectList:
    release = _active_release(db, site_id)
    site = cast(dict[str, Any], release.snapshot_manifest.get("site", {}))
    redirects = site.get("redirects", [])
    return RedirectList(
        items=[
            RedirectView.model_validate(redirect)
            for redirect in redirects
            if isinstance(redirect, dict)
        ]
    )


def get_robots(db: Session, site_id: uuid.UUID) -> str:
    release = _active_release(db, site_id)
    site = cast(dict[str, Any], release.snapshot_manifest.get("site", {}))
    return (
        "User-agent: *\n"
        "Disallow: /api/\n"
        "Disallow: /preview/\n"
        "Disallow: /admin/\n"
        f"Sitemap: {_site_url(site)}/sitemap.xml\n"
    )
