"""M1 持久化模型。

所有站点业务表以 `(site_id, id)` 为主键，仓储查询显式携带 `site_id`，
从数据库层和查询层共同阻断跨站点关联。
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.engine import Dialect
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.types import BINARY, CHAR, TypeDecorator, TypeEngine

from app.db import Base


def utcnow() -> datetime:
    """返回 UTC 当前时间，避免依赖数据库会话时区。"""
    return datetime.now(UTC)


class GUID(TypeDecorator[uuid.UUID]):
    """跨 MySQL/SQLite 的 UUID 存储：MySQL 使用 BINARY(16)，测试库使用 CHAR(32)。"""

    impl = CHAR(32)
    cache_ok = True

    def load_dialect_impl(self, dialect: Dialect) -> TypeEngine[Any]:
        if dialect.name == "mysql":
            return dialect.type_descriptor(BINARY(16))
        return dialect.type_descriptor(CHAR(32))

    def process_bind_param(self, value: uuid.UUID | None, dialect: Dialect) -> bytes | str | None:
        if value is None:
            return None
        return value.bytes if dialect.name == "mysql" else value.hex

    def process_result_value(self, value: bytes | str | None, dialect: Dialect) -> uuid.UUID | None:
        del dialect
        if value is None:
            return None
        if isinstance(value, bytes):
            return uuid.UUID(bytes=value)
        return uuid.UUID(hex=value)


class BinaryHash(TypeDecorator[bytes]):
    """固定 32 字节摘要；MySQL 使用可索引 BINARY，SQLite 使用 BLOB。"""

    impl = BINARY(32)
    cache_ok = True

    def load_dialect_impl(self, dialect: Dialect) -> TypeEngine[Any]:
        if dialect.name == "mysql":
            return dialect.type_descriptor(BINARY(32))
        return dialect.type_descriptor(BINARY(32))


class User(Base):
    """全局账号身份；站点角色由 `SiteMembership` 绑定。"""

    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(254), nullable=False, unique=True)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    display_name: Mapped[str] = mapped_column(String(100), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Site(Base):
    """站点根配置。首版只有一个站点，但仍以独立记录保存。"""

    __tablename__ = "sites"

    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    domain: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    locale: Mapped[str] = mapped_column(String(20), nullable=False, default="zh-CN")
    seo_defaults: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    organization: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    revision: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    home_page_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    __table_args__ = (
        ForeignKeyConstraint(
            ["id", "home_page_id"],
            ["pages.site_id", "pages.id"],
            name="fk_sites_home_page",
            use_alter=True,
        ),
        CheckConstraint("revision >= 1", name="site_revision_positive"),
    )


class SiteMembership(Base):
    """账号在站点内的固定角色。"""

    __tablename__ = "site_memberships"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("users.id"), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    revision: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint("site_id", "user_id", name="uq_memberships_site_user"),
        CheckConstraint(
            "role IN ('admin','editor','author','reviewer')",
            name="membership_role_valid",
        ),
        CheckConstraint("revision >= 1", name="membership_revision_positive"),
    )


class UserSession(Base):
    """管理端服务端会话。Cookie 原文不入库，只保存 SHA-256。"""

    __tablename__ = "user_sessions"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    membership_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    token_hash: Mapped[bytes] = mapped_column(BinaryHash(), nullable=False, unique=True)
    csrf_hash: Mapped[bytes] = mapped_column(BinaryHash(), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="active")
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "membership_id"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_sessions_membership",
        ),
        CheckConstraint("status IN ('active','expired','revoked')", name="session_status_valid"),
        Index("ix_sessions_membership_status", "site_id", "membership_id", "status"),
        Index("ix_sessions_expiry", "site_id", "status", "expires_at"),
    )


class LoginThrottle(Base):
    """按站点和规范化账号哈希持久记录登录失败窗口。"""

    __tablename__ = "login_throttles"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    email_hash: Mapped[bytes] = mapped_column(BinaryHash(), primary_key=True)
    failure_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    window_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    blocked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint("failure_count >= 0", name="login_throttle_count_nonnegative"),
    )


class SiteNavigation(Base):
    """站点主导航，整份 JSON 与 revision 一起原子更新。"""

    __tablename__ = "site_navigations"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    items: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    revision: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    __table_args__ = (CheckConstraint("revision >= 1", name="navigation_revision_positive"),)


class Channel(Base):
    """最多两级的内容频道。"""

    __tablename__ = "channels"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False)
    path: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(String(500))
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="enabled")
    revision: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "parent_id"],
            ["channels.site_id", "channels.id"],
            name="fk_channels_parent",
        ),
        UniqueConstraint("site_id", "path", name="uq_channels_site_path"),
        CheckConstraint("sort_order >= 0", name="channel_sort_nonnegative"),
        CheckConstraint("status IN ('enabled','disabled')", name="channel_status_valid"),
        CheckConstraint("revision >= 1", name="channel_revision_positive"),
        Index("ix_channels_parent_sort", "site_id", "parent_id", "sort_order", "id"),
    )


class Page(Base):
    """页面资源头；内容正文放在不可变 `PageRevision`。"""

    __tablename__ = "pages"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    current_revision_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="draft")
    revision: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    owner_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    last_submitted_by: Mapped[uuid.UUID | None] = mapped_column(GUID())
    last_submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approved_by: Mapped[uuid.UUID | None] = mapped_column(GUID())
    approved_revision_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_revision_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    published_revision: Mapped[int | None] = mapped_column(BigInteger)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "owner_id"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_pages_owner",
        ),
        ForeignKeyConstraint(
            ["site_id", "last_submitted_by"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_pages_last_submitter",
        ),
        ForeignKeyConstraint(
            ["site_id", "approved_by"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_pages_approver",
        ),
        ForeignKeyConstraint(
            ["site_id", "current_revision_id"],
            ["page_revisions.site_id", "page_revisions.id"],
            name="fk_pages_current_revision",
            use_alter=True,
        ),
        ForeignKeyConstraint(
            ["site_id", "published_revision_id"],
            ["page_revisions.site_id", "page_revisions.id"],
            name="fk_pages_published_revision",
            use_alter=True,
        ),
        ForeignKeyConstraint(
            ["site_id", "approved_revision_id"],
            ["page_revisions.site_id", "page_revisions.id"],
            name="fk_pages_approved_revision",
            use_alter=True,
        ),
        CheckConstraint(
            "status IN ('draft','pending_review','approved','published','offline')",
            name="page_status_valid",
        ),
        CheckConstraint("revision >= 1", name="page_revision_positive"),
        Index("ix_pages_status_updated", "site_id", "status", "updated_at", "id"),
        Index("ix_pages_owner_status", "site_id", "owner_id", "status"),
    )


class PageRevision(Base):
    """页面元数据、SEO 和区块树的不可变修订。"""

    __tablename__ = "page_revisions"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    page_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    revision_number: Mapped[int] = mapped_column(BigInteger, nullable=False)
    channel_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False)
    blocks: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    seo: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    content_hash: Mapped[bytes] = mapped_column(BinaryHash(), nullable=False)
    created_by: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "page_id"],
            ["pages.site_id", "pages.id"],
            name="fk_page_revisions_page",
        ),
        ForeignKeyConstraint(
            ["site_id", "channel_id"],
            ["channels.site_id", "channels.id"],
            name="fk_page_revisions_channel",
        ),
        ForeignKeyConstraint(
            ["site_id", "created_by"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_page_revisions_creator",
        ),
        UniqueConstraint("site_id", "page_id", "revision_number", name="uq_page_revisions_number"),
        CheckConstraint("revision_number >= 1", name="page_revision_number_positive"),
    )


class Article(Base):
    """文章资源头；正文、标签和封面冻结在不可变修订中。"""

    __tablename__ = "articles"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    current_revision_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="draft")
    revision: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    author_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    last_submitted_by: Mapped[uuid.UUID | None] = mapped_column(GUID())
    last_submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    approved_by: Mapped[uuid.UUID | None] = mapped_column(GUID())
    approved_revision_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_revision_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    published_revision: Mapped[int | None] = mapped_column(BigInteger)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "author_id"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_articles_author",
        ),
        ForeignKeyConstraint(
            ["site_id", "last_submitted_by"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_articles_last_submitter",
        ),
        ForeignKeyConstraint(
            ["site_id", "approved_by"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_articles_approver",
        ),
        ForeignKeyConstraint(
            ["site_id", "current_revision_id"],
            ["article_revisions.site_id", "article_revisions.id"],
            name="fk_articles_current_revision",
            use_alter=True,
        ),
        ForeignKeyConstraint(
            ["site_id", "published_revision_id"],
            ["article_revisions.site_id", "article_revisions.id"],
            name="fk_articles_published_revision",
            use_alter=True,
        ),
        ForeignKeyConstraint(
            ["site_id", "approved_revision_id"],
            ["article_revisions.site_id", "article_revisions.id"],
            name="fk_articles_approved_revision",
            use_alter=True,
        ),
        CheckConstraint(
            "status IN ('draft','pending_review','approved','published','offline')",
            name="article_status_valid",
        ),
        CheckConstraint("revision >= 1", name="article_revision_positive"),
        Index("ix_articles_status_updated", "site_id", "status", "updated_at", "id"),
        Index("ix_articles_author_status", "site_id", "author_id", "status"),
    )


class ArticleRevision(Base):
    """文章不可变修订。"""

    __tablename__ = "article_revisions"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    article_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    revision_number: Mapped[int] = mapped_column(BigInteger, nullable=False)
    channel_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False)
    summary: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    body_html: Mapped[str] = mapped_column(Text, nullable=False)
    cover_media_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    seo: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    content_hash: Mapped[bytes] = mapped_column(BinaryHash(), nullable=False)
    created_by: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "article_id"],
            ["articles.site_id", "articles.id"],
            name="fk_article_revisions_article",
        ),
        ForeignKeyConstraint(
            ["site_id", "channel_id"],
            ["channels.site_id", "channels.id"],
            name="fk_article_revisions_channel",
        ),
        ForeignKeyConstraint(
            ["site_id", "cover_media_id"],
            ["media.site_id", "media.id"],
            name="fk_article_revisions_cover",
            use_alter=True,
        ),
        ForeignKeyConstraint(
            ["site_id", "created_by"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_article_revisions_creator",
        ),
        UniqueConstraint(
            "site_id", "article_id", "revision_number", name="uq_article_revisions_number"
        ),
        CheckConstraint("revision_number >= 1", name="article_revision_number_positive"),
    )


class Tag(Base):
    """站点内标签。"""

    __tablename__ = "tags"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(50), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False)
    revision: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint("site_id", "name", name="uq_tags_site_name"),
        UniqueConstraint("site_id", "slug", name="uq_tags_site_slug"),
        CheckConstraint("revision >= 1", name="tag_revision_positive"),
    )


class ArticleRevisionTag(Base):
    """文章修订与标签的不可变关联。"""

    __tablename__ = "article_revision_tags"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    article_revision_id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True)
    tag_id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "article_revision_id"],
            ["article_revisions.site_id", "article_revisions.id"],
            name="fk_article_revision_tags_revision",
        ),
        ForeignKeyConstraint(
            ["site_id", "tag_id"],
            ["tags.site_id", "tags.id"],
            name="fk_article_revision_tags_tag",
        ),
        UniqueConstraint(
            "site_id", "article_revision_id", "sort_order", name="uq_article_revision_tag_order"
        ),
        CheckConstraint("sort_order >= 0", name="article_revision_tag_order_nonnegative"),
    )


class ContentPath(Base):
    """页面/文章共享的当前路径命名空间。"""

    __tablename__ = "content_path_registry"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    resource_type: Mapped[str] = mapped_column(String(16), nullable=False)
    resource_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    slug: Mapped[str] = mapped_column(String(80), nullable=False)
    path: Mapped[str] = mapped_column(String(255), nullable=False)
    revision: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    __table_args__ = (
        UniqueConstraint("site_id", "slug", name="uq_paths_site_slug"),
        UniqueConstraint("site_id", "path", name="uq_paths_site_path"),
        UniqueConstraint("site_id", "resource_type", "resource_id", name="uq_paths_site_resource"),
        CheckConstraint("resource_type IN ('page','article')", name="content_path_type_valid"),
    )


class Media(Base):
    """允许类型媒体的元数据与受控存储键。"""

    __tablename__ = "media"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(128), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    width: Mapped[int | None] = mapped_column(Integer)
    height: Mapped[int | None] = mapped_column(Integer)
    sha256: Mapped[bytes] = mapped_column(BinaryHash(), nullable=False)
    alt_text: Mapped[str | None] = mapped_column(String(200))
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="ready")
    revision: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    created_by: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "created_by"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_media_creator",
        ),
        UniqueConstraint("site_id", "storage_key", name="uq_media_site_storage_key"),
        CheckConstraint(
            "mime_type IN ('image/jpeg','image/png','image/webp','image/gif','application/pdf')",
            name="media_mime_valid",
        ),
        CheckConstraint(
            "status IN ('received','validated','ready','rejected')", name="media_status_valid"
        ),
        CheckConstraint("size_bytes > 0", name="media_size_positive"),
        CheckConstraint("revision >= 1", name="media_revision_positive"),
        Index("ix_media_created", "site_id", "created_at", "id"),
    )


class MediaReference(Base):
    """修订内容对媒体的引用；删除媒体前必须检查所有引用。"""

    __tablename__ = "media_references"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    source_type: Mapped[str] = mapped_column(String(24), nullable=False)
    source_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    field_path: Mapped[str] = mapped_column(String(255), nullable=False)
    media_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "media_id"],
            ["media.site_id", "media.id"],
            name="fk_media_references_media",
        ),
        UniqueConstraint(
            "site_id",
            "source_type",
            "source_id",
            "media_id",
            "field_path",
            name="uq_media_references_source",
        ),
        Index("ix_media_references_target", "site_id", "media_id", "source_type"),
        CheckConstraint(
            "source_type IN ('page_revision','article_revision')",
            name="media_reference_source_valid",
        ),
    )


class AuditLog(Base):
    """只追加的安全与内容操作审计。"""

    __tablename__ = "audit_logs"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    actor_membership_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    actor_role: Mapped[str | None] = mapped_column(String(32))
    action: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(32), nullable=False)
    resource_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    from_state: Mapped[str | None] = mapped_column(String(32))
    to_state: Mapped[str | None] = mapped_column(String(32))
    redacted_diff: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    request_id: Mapped[str] = mapped_column(String(128), nullable=False)
    client_ip: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(512))
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "actor_membership_id"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_audit_actor",
        ),
        Index("ix_audit_time", "site_id", "occurred_at", "id"),
        Index("ix_audit_resource", "site_id", "resource_type", "resource_id", "occurred_at"),
    )


class SharedRateLimit(Base):
    """跨 API worker 共享的固定窗口限流计数器。"""

    __tablename__ = "shared_rate_limits"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    scope: Mapped[str] = mapped_column(String(32), primary_key=True)
    bucket_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    window_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), primary_key=True)
    count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    __table_args__ = (
        CheckConstraint("count >= 0", name="shared_rate_limit_count_nonnegative"),
        Index(
            "ix_shared_rate_limits_cleanup",
            "site_id",
            "scope",
            "window_started_at",
        ),
    )


class SharedPublicCache(Base):
    """跨 API worker 共享的短时公开读取缓存。"""

    __tablename__ = "shared_public_cache"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    cache_key: Mapped[str] = mapped_column(String(255), primary_key=True)
    payload: Mapped[Any] = mapped_column(JSON, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    __table_args__ = (Index("ix_shared_public_cache_expiry", "site_id", "expires_at"),)


class Release(Base):
    """一次内容发布或回滚的不可变快照记录。"""

    __tablename__ = "releases"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="queued")
    trigger: Mapped[str] = mapped_column("trigger_type", String(16), nullable=False)
    target_release_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    base_slot_version: Mapped[int] = mapped_column(BigInteger, nullable=False)
    note: Mapped[str | None] = mapped_column(String(500))
    item_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    snapshot_manifest: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    snapshot_hash: Mapped[bytes | None] = mapped_column(BinaryHash())
    artifact_root: Mapped[str | None] = mapped_column(String(255))
    activation_state: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    created_by: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error: Mapped[str | None] = mapped_column(String(2000))
    version: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "created_by"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_releases_creator",
        ),
        ForeignKeyConstraint(
            ["site_id", "target_release_id"],
            ["releases.site_id", "releases.id"],
            name="fk_releases_target",
        ),
        CheckConstraint(
            "status IN ('queued','running','succeeded','failed')",
            name="release_status_valid",
        ),
        CheckConstraint(
            "trigger_type IN ('manual','rollback','unpublish')",
            name="release_trigger_valid",
        ),
        CheckConstraint(
            "activation_state IN ('pending','active','failed','unknown')",
            name="release_activation_valid",
        ),
        CheckConstraint("base_slot_version >= 1", name="release_slot_version_valid"),
        CheckConstraint("item_count >= 0", name="release_item_count_valid"),
        CheckConstraint("version >= 1", name="release_version_valid"),
        Index("ix_releases_created", "site_id", "created_at", "id"),
        Index("ix_releases_status", "site_id", "status", "created_at"),
    )


class ReleaseItem(Base):
    """发布批次中冻结的内容修订和公开快照。"""

    __tablename__ = "release_items"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    release_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(16), nullable=False)
    resource_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    revision_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    revision_number: Mapped[int] = mapped_column(BigInteger, nullable=False)
    path: Mapped[str] = mapped_column(String(255), nullable=False)
    snapshot: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    content_hash: Mapped[bytes] = mapped_column(BinaryHash(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "release_id"],
            ["releases.site_id", "releases.id"],
            name="fk_release_items_release",
        ),
        UniqueConstraint(
            "site_id",
            "release_id",
            "resource_type",
            "resource_id",
            name="uq_release_items_resource",
        ),
        UniqueConstraint("site_id", "release_id", "path", name="uq_release_items_path"),
        CheckConstraint(
            "resource_type IN ('page','article')",
            name="release_item_type_valid",
        ),
        CheckConstraint("revision_number >= 1", name="release_item_revision_valid"),
    )


class ReleaseArtifact(Base):
    """发布批次构建出的静态文件。"""

    __tablename__ = "release_artifacts"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    release_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    artifact_type: Mapped[str] = mapped_column(String(24), nullable=False)
    url_path: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(255), nullable=False)
    sha256: Mapped[bytes] = mapped_column(BinaryHash(), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "release_id"],
            ["releases.site_id", "releases.id"],
            name="fk_release_artifacts_release",
        ),
        UniqueConstraint(
            "site_id",
            "release_id",
            "storage_key",
            name="uq_release_artifacts_storage_key",
        ),
        CheckConstraint("size_bytes >= 0", name="release_artifact_size_valid"),
        Index("ix_release_artifacts_type", "site_id", "release_id", "artifact_type"),
    )


class PublishSlot(Base):
    """线上发布指针；通过 version CAS 激活发布。"""

    __tablename__ = "publish_slots"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    slot_key: Mapped[str] = mapped_column(String(32), nullable=False, default="default")
    current_release_id: Mapped[uuid.UUID | None] = mapped_column(GUID())
    version: Mapped[int] = mapped_column(BigInteger, nullable=False, default=1)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    __table_args__ = (
        UniqueConstraint("site_id", "slot_key", name="uq_publish_slots_site_key"),
        ForeignKeyConstraint(
            ["site_id", "current_release_id"],
            ["releases.site_id", "releases.id"],
            name="fk_publish_slots_release",
            use_alter=True,
        ),
        CheckConstraint("version >= 1", name="publish_slot_version_valid"),
    )


class PreviewToken(Base):
    """短期签名预览令牌，仅保存摘要。"""

    __tablename__ = "preview_tokens"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    resource_type: Mapped[str] = mapped_column(String(16), nullable=False)
    resource_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    resource_revision_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    revision_number: Mapped[int] = mapped_column(BigInteger, nullable=False)
    token_hash: Mapped[bytes] = mapped_column(BinaryHash(), nullable=False, unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "created_by"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_preview_tokens_creator",
        ),
        CheckConstraint(
            "resource_type IN ('page','article')",
            name="preview_token_type_valid",
        ),
        CheckConstraint("revision_number >= 1", name="preview_token_revision_valid"),
        Index(
            "ix_preview_tokens_resource",
            "site_id",
            "resource_type",
            "resource_id",
            "expires_at",
        ),
    )


class Redirect(Base):
    """路径变更产生的 301 重定向，发布时冻结进批次快照。"""

    __tablename__ = "redirects"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    from_path: Mapped[str] = mapped_column(String(255), nullable=False)
    to_path: Mapped[str] = mapped_column(String(255), nullable=False)
    status_code: Mapped[int] = mapped_column(Integer, nullable=False, default=301)
    source_type: Mapped[str] = mapped_column(String(16), nullable=False)
    source_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )

    __table_args__ = (
        UniqueConstraint("site_id", "from_path", name="uq_redirects_site_from"),
        CheckConstraint("status_code = 301", name="redirect_status_code_valid"),
        CheckConstraint(
            "source_type IN ('page','article','channel','tag')",
            name="redirect_source_type_valid",
        ),
        Index("ix_redirects_active", "site_id", "active", "from_path"),
    )


class IdempotencyKey(Base):
    """发布与回滚命令的 24 小时幂等记录。"""

    __tablename__ = "idempotency_keys"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    actor_membership_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    operation: Mapped[str] = mapped_column(String(64), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    request_hash: Mapped[bytes] = mapped_column(BinaryHash(), nullable=False)
    resource_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    response_status: Mapped[int] = mapped_column(Integer, nullable=False, default=202)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    __table_args__ = (
        ForeignKeyConstraint(
            ["site_id", "actor_membership_id"],
            ["site_memberships.site_id", "site_memberships.id"],
            name="fk_idempotency_actor",
        ),
        UniqueConstraint(
            "site_id",
            "actor_membership_id",
            "operation",
            "idempotency_key",
            name="uq_idempotency_command",
        ),
    )


class OutboxEvent(Base):
    """与业务事务同提交的发布任务事件。"""

    __tablename__ = "outbox_events"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    event_type: Mapped[str] = mapped_column(String(80), nullable=False)
    aggregate_type: Mapped[str] = mapped_column(String(32), nullable=False)
    aggregate_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    dedupe_key: Mapped[str] = mapped_column(String(128), nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    attempt: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    available_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(String(1000))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    __table_args__ = (
        UniqueConstraint("site_id", "dedupe_key", name="uq_outbox_dedupe"),
        CheckConstraint(
            "status IN ('pending','claimed','published','failed')",
            name="outbox_status_valid",
        ),
        Index("ix_outbox_claim", "site_id", "status", "available_at", "id"),
    )


class JobRun(Base):
    """带租约代际的发布 Worker 任务。"""

    __tablename__ = "job_runs"

    site_id: Mapped[uuid.UUID] = mapped_column(GUID(), ForeignKey("sites.id"), primary_key=True)
    id: Mapped[uuid.UUID] = mapped_column(GUID(), primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_type: Mapped[str] = mapped_column(String(32), nullable=False)
    resource_id: Mapped[uuid.UUID] = mapped_column(GUID(), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    attempt: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    expected_resource_version: Mapped[int] = mapped_column(BigInteger, nullable=False)
    lease_owner: Mapped[str | None] = mapped_column(String(128))
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    lease_generation: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(String(1000))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint(
            "site_id",
            "kind",
            "idempotency_key",
            name="uq_job_runs_idempotency",
        ),
        CheckConstraint(
            "status IN ('pending','running','succeeded','failed','cancelled')",
            name="job_run_status_valid",
        ),
        CheckConstraint("attempt >= 0", name="job_run_attempt_valid"),
        CheckConstraint("lease_generation >= 0", name="job_run_generation_valid"),
        Index("ix_job_runs_claim", "site_id", "kind", "status", "created_at", "id"),
        Index("ix_job_runs_lease", "site_id", "status", "lease_until"),
    )
