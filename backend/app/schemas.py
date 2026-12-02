"""与 OpenAPI 契约一致的 M1 请求和响应 DTO。"""

from __future__ import annotations

import re
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

SLUG_PATTERN = r"^[a-z0-9]+(?:-[a-z0-9]+)*$"
PATH_PATTERN = r"^/[A-Za-z0-9._~!$&()*+,;=:@%/-]*$"
HTTP_URL_PATTERN = r"^https?://[^\s]+$"

Slug = Annotated[str, StringConstraints(pattern=SLUG_PATTERN, min_length=1, max_length=80)]
UrlPath = Annotated[str, StringConstraints(pattern=PATH_PATTERN, max_length=255)]
HttpUrl = Annotated[str, StringConstraints(pattern=HTTP_URL_PATTERN, max_length=2048)]
Role = Literal["admin", "editor", "author", "reviewer"]
ContentStatus = Literal["draft", "pending_review", "approved", "published", "offline"]
ChannelStatus = Literal["enabled", "disabled"]
MediaMime = Literal["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"]


class StrictModel(BaseModel):
    """请求体默认拒绝未声明字段。"""

    model_config = ConfigDict(extra="forbid")


class OutputModel(BaseModel):
    """响应模型允许从显式构造结果序列化。"""

    model_config = ConfigDict(from_attributes=True)


class UserRef(OutputModel):
    id: str
    display_name: str


class UserView(UserRef):
    email: str
    role: Role
    is_active: bool
    created_at: datetime


class LoginRequest(StrictModel):
    email: Annotated[str, StringConstraints(max_length=254)]
    password: Annotated[str, StringConstraints(min_length=8, max_length=128)]

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        normalized = value.strip().lower()
        if "@" not in normalized or normalized.startswith("@") or normalized.endswith("@"):
            raise ValueError("邮箱格式不正确")
        return normalized


class SessionView(OutputModel):
    user: UserView
    csrf_token: str
    expires_at: datetime


class SeoDefaults(StrictModel):
    title_suffix: str | None = Field(default=None, max_length=60)
    default_description: str | None = Field(default=None, max_length=300)
    default_og_image_url: HttpUrl | None = None


class OrganizationJsonLd(StrictModel):
    name: str = Field(min_length=1, max_length=120)
    url: HttpUrl
    logo_url: HttpUrl | None = None
    same_as: list[HttpUrl] = Field(default_factory=list, max_length=20)


class SiteView(OutputModel):
    id: str
    name: str
    domain: str
    locale: str
    seo_defaults: dict[str, Any]
    organization: dict[str, Any]
    home_page_id: str | None
    updated_at: datetime
    revision: int
    created_at: datetime


class SiteUpdateRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    domain: str | None = Field(default=None, min_length=1, max_length=255)
    locale: str | None = Field(default=None, min_length=1, max_length=20)
    seo_defaults: SeoDefaults | None = None
    organization: OrganizationJsonLd | None = None
    home_page_id: UUID | None = None
    revision: int = Field(ge=1)


_NAV_URL_PATTERN = re.compile(
    r"^(?:/(?!/)[A-Za-z0-9._~!$&()*+,;=:@%/-]*|"
    r"https://[A-Za-z0-9.-]+(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~!$&()*+,;=:@%/-]*)?)$"
)
NavUrl = Annotated[str, StringConstraints(max_length=255)]


class NavItem(StrictModel):
    id: UUID
    label: str = Field(min_length=1, max_length=60)
    url: NavUrl
    page_id: UUID | None = None
    children: list[NavItem] = Field(default_factory=list, max_length=30)

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str) -> str:
        if _NAV_URL_PATTERN.fullmatch(value) is None:
            raise ValueError("导航 URL 只允许站内路径或 https:// 地址")
        return value

    @model_validator(mode="after")
    def reject_third_level(self) -> NavItem:
        if any(child.children for child in self.children):
            raise ValueError("导航最多两级")
        return self


class NavigationView(OutputModel):
    items: list[NavItem] = Field(default_factory=list, max_length=30)
    revision: int = Field(ge=1)


class NavigationUpdateRequest(NavigationView):
    pass


class ChannelView(OutputModel):
    id: str
    site_id: str
    parent_id: str | None
    name: str
    slug: str
    path: UrlPath
    description: str | None
    sort_order: int
    status: ChannelStatus
    created_at: datetime
    updated_at: datetime
    revision: int


class ChannelCreateRequest(StrictModel):
    name: str = Field(min_length=1, max_length=80)
    slug: Slug
    parent_id: UUID | None = None
    description: str | None = Field(default=None, max_length=500)
    sort_order: int = Field(default=0, ge=0)
    status: ChannelStatus = "enabled"


class ChannelUpdateRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    slug: Slug | None = None
    description: str | None = Field(default=None, max_length=500)
    status: ChannelStatus | None = None
    revision: int = Field(ge=1)


class ChannelMoveRequest(StrictModel):
    parent_id: UUID | None
    sort_order: int = Field(ge=0)
    revision: int = Field(ge=1)


class Pagination(OutputModel):
    page: int
    page_size: int
    total: int
    total_pages: int


class ChannelList(OutputModel):
    items: list[ChannelView]
    pagination: Pagination


class SeoMeta(StrictModel):
    title: str | None = Field(default=None, max_length=70)
    description: str | None = Field(default=None, max_length=300)
    canonical_url: HttpUrl | None = None
    og_title: str | None = Field(default=None, max_length=70)
    og_description: str | None = Field(default=None, max_length=300)
    og_image_url: HttpUrl | None = None
    noindex: bool = False


class Block(StrictModel):
    id: UUID
    type: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{1,63}$")]
    schema_version: Annotated[str, StringConstraints(pattern=r"^[0-9]+\.[0-9]+$")]
    config: dict[str, Any]
    slots: dict[str, list[Block]] = Field(default_factory=dict)


class BlockDataRequirement(OutputModel):
    source: Literal["collection"]
    collection: str | None = None
    limit: int | None = Field(default=None, ge=0)
    params: dict[str, Any] = Field(default_factory=dict)


class BlockSlotSchema(OutputModel):
    name: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{0,31}$")]
    description: str = Field(max_length=300)
    allowed_types: list[str] | None = None
    min_items: int = Field(default=0, ge=0)
    max_items: int = Field(default=50, ge=0)
    unique_items: bool = False


class BlockSchemaView(OutputModel):
    type: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9_]{1,63}$")]
    schema_version: Annotated[str, StringConstraints(pattern=r"^[0-9]+\.[0-9]+$")]
    title: str = Field(max_length=80)
    description: str = Field(max_length=500)
    category: str = Field(max_length=40)
    config_schema: dict[str, Any]
    slots: list[BlockSlotSchema] = Field(max_length=20)
    data_requirement: BlockDataRequirement | None = None
    deprecated: bool


class BlockSchemaList(OutputModel):
    items: list[BlockSchemaView]


class PageBlocksUpdateRequest(StrictModel):
    blocks: list[Block] = Field(max_length=200)
    revision: int = Field(ge=1)


class PageSummary(OutputModel):
    id: str
    site_id: str
    channel_id: str
    title: str
    slug: Slug
    path: UrlPath
    status: ContentStatus
    revision: int
    published_at: datetime | None
    updated_at: datetime


class PageDetail(PageSummary):
    blocks: list[Block] = Field(default_factory=list, max_length=200)
    seo: dict[str, Any]
    created_at: datetime


class PageCreateRequest(StrictModel):
    channel_id: UUID
    title: str = Field(min_length=1, max_length=200)
    slug: Slug
    seo: SeoMeta | None = None


class PageUpdateRequest(StrictModel):
    channel_id: UUID | None = None
    title: str | None = Field(default=None, min_length=1, max_length=200)
    slug: Slug | None = None
    seo: SeoMeta | None = None
    revision: int = Field(ge=1)


class PageList(OutputModel):
    items: list[PageSummary]
    pagination: Pagination


class TagRef(OutputModel):
    id: str
    name: str
    slug: Slug


class ArticleSummary(OutputModel):
    id: str
    site_id: str
    channel_id: str
    title: str
    slug: Slug
    path: UrlPath
    summary: str
    status: ContentStatus
    cover_media_id: str | None
    revision: int
    author: UserRef
    tags: list[TagRef]
    published_at: datetime | None
    updated_at: datetime


class ArticleDetail(ArticleSummary):
    body_html: str
    seo: dict[str, Any]
    created_at: datetime


class ArticleCreateRequest(StrictModel):
    channel_id: UUID
    title: str = Field(min_length=1, max_length=200)
    slug: Slug
    summary: str = Field(default="", max_length=500)
    body_html: str = Field(min_length=1, max_length=200_000)
    cover_media_id: UUID | None = None
    tag_ids: list[UUID] = Field(default_factory=list, max_length=30)
    seo: SeoMeta | None = None


class ArticleUpdateRequest(StrictModel):
    channel_id: UUID | None = None
    title: str | None = Field(default=None, min_length=1, max_length=200)
    slug: Slug | None = None
    summary: str | None = Field(default=None, max_length=500)
    body_html: str | None = Field(default=None, min_length=1, max_length=200_000)
    cover_media_id: UUID | None = None
    tag_ids: list[UUID] | None = Field(default=None, max_length=30)
    seo: SeoMeta | None = None
    revision: int = Field(ge=1)


class ArticleList(OutputModel):
    items: list[ArticleSummary]
    pagination: Pagination


class TagView(OutputModel):
    id: str
    name: str
    slug: Slug
    created_at: datetime
    revision: int


class TagCreateRequest(StrictModel):
    name: str = Field(min_length=1, max_length=50)
    slug: Slug


class TagUpdateRequest(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=50)
    slug: Slug | None = None
    revision: int = Field(ge=1)


class TagList(OutputModel):
    items: list[TagView]
    pagination: Pagination


class MediaView(OutputModel):
    id: str
    site_id: str
    filename: str
    mime_type: MediaMime
    size_bytes: int
    width: int | None
    height: int | None
    url: str
    alt_text: str | None
    sha256: str
    created_at: datetime
    revision: int


class MediaUpdateRequest(StrictModel):
    alt_text: str | None = Field(max_length=200)
    revision: int = Field(ge=1)


class MediaList(OutputModel):
    items: list[MediaView]
    pagination: Pagination


class PreviewLink(OutputModel):
    url: str
    token: str
    expires_at: datetime
    resource_type: Literal["page", "article"]
    resource_id: str


ReleaseStatus = Literal["queued", "running", "succeeded", "failed"]
ReleaseTrigger = Literal["manual", "rollback", "unpublish"]


class ReleaseView(OutputModel):
    id: str
    site_id: str
    status: ReleaseStatus
    trigger: ReleaseTrigger
    target_release_id: str | None
    note: str | None
    item_count: int
    created_by: UserRef
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    error: str | None


class ReleaseCreateRequest(StrictModel):
    note: str | None = Field(default=None, max_length=500)


class RollbackRequest(StrictModel):
    target_release_id: UUID
    note: str | None = Field(default=None, max_length=500)


class ReleaseList(OutputModel):
    items: list[ReleaseView]
    pagination: Pagination


class PublicSiteView(OutputModel):
    id: str
    name: str
    domain: str
    locale: str
    navigation: NavigationView
    seo_defaults: dict[str, Any]
    organization: dict[str, Any]
    updated_at: datetime


class PublicChannelView(OutputModel):
    id: str
    name: str
    slug: Slug
    path: UrlPath
    description: str | None
    children: list[PublicChannelView] = Field(default_factory=list)


class PublicPageView(OutputModel):
    title: str
    slug: Slug
    path: UrlPath
    blocks: list[Block] = Field(default_factory=list, max_length=200)
    seo: dict[str, Any]
    published_at: datetime
    updated_at: datetime


class PublicArticleSummary(OutputModel):
    title: str
    slug: Slug
    path: UrlPath
    summary: str
    cover_url: str | None
    tags: list[TagRef]
    published_at: datetime


class PublicArticleView(PublicArticleSummary):
    body_html: str
    seo: dict[str, Any]
    updated_at: datetime
    author_name: str


class PublicArticleList(OutputModel):
    items: list[PublicArticleSummary]
    pagination: Pagination


class SitemapEntryView(OutputModel):
    loc: str
    lastmod: datetime
    changefreq: Literal["daily", "weekly", "monthly", "yearly"]
    priority: float = Field(ge=0, le=1)


class SitemapResponse(OutputModel):
    site_url: str
    entries: list[SitemapEntryView]


class RedirectView(OutputModel):
    from_path: UrlPath
    to_path: UrlPath
    status_code: Literal[301]

    @field_validator("from_path", "to_path")
    @classmethod
    def reject_unsafe_path(cls, value: str) -> str:
        if "\\" in value or ".." in value.split("/") or value.startswith("//"):
            raise ValueError("重定向路径不安全")
        return value


class RedirectList(OutputModel):
    items: list[RedirectView]


class WorkflowActionRequest(StrictModel):
    comment: str | None = Field(default=None, max_length=2000)
