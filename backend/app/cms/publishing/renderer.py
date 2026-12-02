"""可插拔静态站点渲染器；M3 使用无脚本的简单模板。"""

from __future__ import annotations

import html
import json
from dataclasses import dataclass
from typing import Any, Protocol

from app.cms.content.service import sanitize_html


@dataclass(frozen=True)
class RenderArtifact:
    url_path: str
    artifact_type: str
    content: bytes


class StaticRenderer(Protocol):
    def render(
        self,
        *,
        release_id: str,
        site: dict[str, Any],
        items: list[dict[str, Any]],
    ) -> list[RenderArtifact]: ...


def _artifact_url_path(path: str) -> str:
    trimmed = path.strip("/")
    return "index.html" if not trimmed else f"{trimmed}/index.html"


def _page_data_url_path(path: str) -> str:
    trimmed = path.strip("/")
    return "page-data.json" if not trimmed else f"{trimmed}/page-data.json"


def _public_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
    internal_fields = {"resource_id", "revision_id", "revision_number", "cover_media_id"}
    public = {key: value for key, value in snapshot.items() if key not in internal_fields}
    if public.get("resource_type") == "article":
        public["body_html"] = sanitize_html(str(public.get("body_html", "")))
        tags = public.get("tags")
        if isinstance(tags, list):
            public["tags"] = [
                {key: value for key, value in tag.items() if key != "id"}
                for tag in tags
                if isinstance(tag, dict)
            ]
    return public


def _article_summary(snapshot: dict[str, Any]) -> dict[str, Any]:
    return {
        "title": snapshot["title"],
        "path": snapshot["path"],
        "summary": snapshot.get("summary", ""),
        "publishedAt": snapshot.get("published_at"),
        "tags": snapshot.get("tags", []),
    }


def _page_data(
    snapshot: dict[str, Any],
    articles: list[dict[str, Any]],
) -> dict[str, Any]:
    if snapshot["resource_type"] == "page":
        data: dict[str, Any] = {}
        for block in snapshot.get("blocks", []):
            if isinstance(block, dict) and block.get("type") == "list":
                block_id = block.get("id")
                if isinstance(block_id, str):
                    data[block_id] = {
                        "items": [
                            {
                                "title": article["title"],
                                "description": article.get("summary", ""),
                                "href": article["path"],
                            }
                            for article in articles[:6]
                        ]
                    }
        return {
            "kind": "home" if snapshot["path"] == "/" else "page",
            "path": snapshot["path"],
            "title": snapshot["title"],
            "blocks": snapshot.get("blocks", []),
            "data": data,
        }
    return {
        "kind": "article",
        "path": snapshot["path"],
        "title": snapshot["title"],
        "blocks": [],
        "data": {},
        "article": {
            "title": snapshot["title"],
            "path": snapshot["path"],
            "summary": snapshot.get("summary", ""),
            "publishedAt": snapshot.get("published_at"),
            "tags": snapshot.get("tags", []),
            "bodyHtml": snapshot.get("body_html", ""),
            "updatedAt": snapshot.get("updated_at"),
            "coverUrl": snapshot.get("cover_url"),
            "authorName": snapshot.get("author_name"),
        },
    }


def _channel_pages(
    site: dict[str, Any],
    articles: list[dict[str, Any]],
) -> list[RenderArtifact]:
    artifacts: list[RenderArtifact] = []

    def visit(channel: dict[str, Any]) -> None:
        channel_id = channel.get("id")
        channel_articles = [
            article for article in articles if article.get("channel_id") == channel_id
        ]
        artifacts.append(
            RenderArtifact(
                url_path=_page_data_url_path(str(channel["path"])),
                artifact_type="page-data",
                content=json.dumps(
                    {
                        "kind": "channel",
                        "path": channel["path"],
                        "title": channel["name"],
                        "blocks": [],
                        "data": {},
                        "channel": channel,
                        "articles": [_article_summary(article) for article in channel_articles],
                    },
                    ensure_ascii=False,
                    separators=(",", ":"),
                ).encode("utf-8"),
            )
        )
        for child in channel.get("children", []):
            if isinstance(child, dict):
                visit(child)

    for channel in site.get("channels", []):
        if isinstance(channel, dict):
            visit(channel)
    return artifacts


def _text(value: Any) -> str:
    return html.escape(str(value)) if value is not None else ""


def _flush_list_items(parts: list[str], list_items: list[str]) -> None:
    if list_items:
        parts.append(f"<ul>{''.join(list_items)}</ul>")
        list_items.clear()


def _config(block: dict[str, Any]) -> dict[str, Any]:
    value = block.get("config")
    return value if isinstance(value, dict) else {}


def _render_blocks(blocks: Any) -> str:
    if not isinstance(blocks, list):
        return ""
    rendered: list[str] = []
    for block in blocks:
        if not isinstance(block, dict):
            continue
        block_type = block.get("type")
        config = _config(block)
        if block_type == "hero_banner":
            image = (
                f'<img src="{_text(config.get("image_url"))}" '
                f'alt="{_text(config.get("image_alt"))}">'
                if config.get("image_url")
                else ""
            )
            cta = (
                f'<a href="{_text(config.get("cta_href"))}">{_text(config.get("cta_label"))}</a>'
                if config.get("cta_label") and config.get("cta_href")
                else ""
            )
            rendered.append(
                '<section data-block="hero_banner">'
                f"{image}<h1>{_text(config.get('title'))}</h1>"
                f"<p>{_text(config.get('subtitle'))}</p>{cta}</section>"
            )
        elif block_type == "rich_text":
            parts: list[str] = []
            list_items: list[str] = []

            for item in config.get("blocks", []):
                if not isinstance(item, dict):
                    continue
                kind = item.get("kind")
                if kind == "list_item":
                    list_items.append(f"<li>{_text(item.get('text'))}</li>")
                    continue
                _flush_list_items(parts, list_items)
                tag = "h2" if kind == "heading" else "p"
                parts.append(f"<{tag}>{_text(item.get('text'))}</{tag}>")
            _flush_list_items(parts, list_items)
            rendered.append(f'<section data-block="rich_text">{"".join(parts)}</section>')
        elif block_type == "image":
            link_open = f'<a href="{_text(config.get("href"))}">' if config.get("href") else ""
            link_close = "</a>" if config.get("href") else ""
            rendered.append(
                '<figure data-block="image">'
                f'{link_open}<img src="{_text(config.get("src"))}" '
                f'alt="{_text(config.get("alt"))}">{link_close}'
                f"<figcaption>{_text(config.get('caption'))}</figcaption></figure>"
            )
        elif block_type == "list":
            rendered.append(
                '<section data-block="list">'
                f"<h2>{_text(config.get('title'))}</h2>"
                f"<p>{_text(config.get('empty_text'))}</p></section>"
            )
        elif block_type == "navigation":
            links = "".join(
                f'<a href="{_text(item.get("href"))}">{_text(item.get("label"))}</a>'
                for item in config.get("items", [])
                if isinstance(item, dict)
            )
            rendered.append(
                '<nav data-block="navigation">'
                f"<strong>{_text(config.get('brand'))}</strong>{links}</nav>"
            )
        elif block_type == "footer":
            links = "".join(
                f'<a href="{_text(item.get("href"))}">{_text(item.get("label"))}</a>'
                for item in config.get("links", [])
                if isinstance(item, dict)
            )
            rendered.append(
                '<footer data-block="footer">'
                f"<p>{_text(config.get('copyright'))}</p>{links}</footer>"
            )
    return "".join(rendered)


def _html_page(
    *,
    title: str,
    description: str,
    body: str,
    canonical: str,
    noindex: bool,
) -> bytes:
    robots = (
        '<meta name="robots" content="noindex,nofollow">'
        if noindex
        else '<meta name="robots" content="index,follow">'
    )
    document = (
        '<!doctype html><html><head><meta charset="utf-8">'
        f"<title>{_text(title)}</title>{robots}"
        f'<meta name="description" content="{_text(description)}">'
        f'<link rel="canonical" href="{_text(canonical)}">'
        "</head><body><main>"
        f"{body}</main></body></html>"
    )
    return document.encode("utf-8")


class SimpleTemplateRenderer:
    """输出无脚本 HTML、sitemap、robots 与 manifest。"""

    def render(
        self,
        *,
        release_id: str,
        site: dict[str, Any],
        items: list[dict[str, Any]],
    ) -> list[RenderArtifact]:
        artifacts: list[RenderArtifact] = []
        domain = str(site.get("domain", "localhost"))
        base_url = f"https://{domain}"
        sitemap_entries: list[str] = []
        sitemap_data: list[dict[str, Any]] = []
        public_snapshots = [_public_snapshot(item["snapshot"]) for item in items]
        articles = [
            snapshot for snapshot in public_snapshots if snapshot.get("resource_type") == "article"
        ]
        for item in items:
            snapshot = _public_snapshot(item["snapshot"])
            path = snapshot["path"]
            resource_type = snapshot["resource_type"]
            body = (
                _render_blocks(snapshot.get("blocks"))
                if resource_type == "page"
                else f"<article>{snapshot.get('body_html', '')}</article>"
            )
            title = str(snapshot["title"])
            description = str(
                snapshot.get("seo", {}).get("description")
                or snapshot.get("summary")
                or site.get("seo_defaults", {}).get("default_description")
                or ""
            )
            content = _html_page(
                title=title,
                description=description,
                body=body,
                canonical=f"{base_url}{path}",
                noindex=bool(snapshot.get("seo", {}).get("noindex", False)),
            )
            artifacts.append(
                RenderArtifact(
                    url_path=_artifact_url_path(path),
                    artifact_type="html",
                    content=content,
                )
            )
            artifacts.append(
                RenderArtifact(
                    url_path=_page_data_url_path(path),
                    artifact_type="page-data",
                    content=json.dumps(
                        _page_data(snapshot, articles),
                        ensure_ascii=False,
                        separators=(",", ":"),
                    ).encode("utf-8"),
                )
            )
            if snapshot.get("seo", {}).get("noindex") is True:
                continue
            changefreq = "weekly" if resource_type == "article" or path == "/" else "monthly"
            priority = 1.0 if path == "/" else 0.7 if resource_type == "article" else 0.8
            sitemap_entries.append(
                f"<url><loc>{_text(base_url + path)}</loc>"
                f"<lastmod>{_text(snapshot.get('updated_at'))}</lastmod>"
                f"<changefreq>{changefreq}</changefreq>"
                f"<priority>{priority}</priority>"
                "</url>"
            )
            sitemap_data.append(
                {
                    "loc": f"{base_url}{path}",
                    "lastmod": snapshot.get("updated_at"),
                    "changefreq": changefreq,
                    "priority": priority,
                }
            )

        artifacts.extend(_channel_pages(site, articles))

        sitemap = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
            f"{''.join(sitemap_entries)}</urlset>"
        )
        artifacts.append(
            RenderArtifact(
                url_path="sitemap.xml",
                artifact_type="sitemap",
                content=sitemap.encode("utf-8"),
            )
        )
        robots = (
            f"Sitemap: {base_url}/sitemap.xml\n"
            "Disallow: /api/\nDisallow: /preview/\nDisallow: /admin/\n"
        )
        artifacts.append(
            RenderArtifact(
                url_path="robots.txt",
                artifact_type="robots",
                content=robots.encode("utf-8"),
            )
        )
        redirects = site.get("redirects", [])
        artifacts.append(
            RenderArtifact(
                url_path="redirects.json",
                artifact_type="redirects",
                content=json.dumps(redirects, ensure_ascii=False, indent=2).encode("utf-8"),
            )
        )
        content_bundle = {
            "release_id": release_id,
            "site": site,
            "channels": site.get("channels", []),
            "items": public_snapshots,
            "redirects": redirects,
            "sitemap": {
                "site_url": base_url,
                "entries": sitemap_data,
            },
        }
        artifacts.append(
            RenderArtifact(
                url_path="content.json",
                artifact_type="content",
                content=json.dumps(
                    content_bundle,
                    ensure_ascii=False,
                    indent=2,
                ).encode("utf-8"),
            )
        )
        manifest = {
            "release_id": release_id,
            "items": [
                {
                    "resource_type": item["resource_type"],
                    "resource_id": item["resource_id"],
                    "revision_id": item["revision_id"],
                    "path": item["path"],
                }
                for item in items
            ],
        }
        artifacts.append(
            RenderArtifact(
                url_path="manifest.json",
                artifact_type="manifest",
                content=json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"),
            )
        )
        return artifacts

    def render_preview(
        self,
        *,
        site: dict[str, Any],
        snapshot: dict[str, Any],
    ) -> bytes:
        resource_type = snapshot["resource_type"]
        body = (
            _render_blocks(snapshot.get("blocks"))
            if resource_type == "page"
            else f"<article>{snapshot.get('body_html', '')}</article>"
        )
        return _html_page(
            title=f"Preview: {snapshot['title']}",
            description=str(
                snapshot.get("seo", {}).get("description") or snapshot.get("summary") or ""
            ),
            body=body,
            canonical=f"https://{site.get('domain', 'localhost')}{snapshot['path']}",
            noindex=True,
        )
