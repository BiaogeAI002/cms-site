"""应用配置。

所有可变参数通过 `CMS_` 前缀的环境变量或本地 `.env` 注入，仓库中不保存任何真实密钥。
未显式配置 `CMS_SECRET_KEY` 时只在当前进程生成临时密钥，生产环境必须通过环境变量提供。
"""

from __future__ import annotations

import secrets
from functools import lru_cache
from pathlib import Path
from typing import Literal, Self
from uuid import UUID

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError


class Settings(BaseSettings):
    """运行期配置，字段名与 `CMS_<FIELD>` 环境变量一一对应。"""

    model_config = SettingsConfigDict(
        env_prefix="CMS_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    env: Literal["dev", "test", "prod"] = "dev"
    service_name: str = "cms-site-backend"
    api_prefix: str = "/api/v1"
    public_prefix: str = "/public/v1"
    site_id: UUID = UUID("00000000-0000-4000-8000-000000000001")

    database_url: str = "mysql+pymysql://cms:cms@127.0.0.1:3306/cms"
    secret_key: str = Field(
        default_factory=lambda: secrets.token_urlsafe(48),
        min_length=32,
    )
    session_cookie_name: str = "cms_session"
    session_ttl_seconds: int = 8 * 60 * 60
    cookie_secure: bool = False
    cookie_httponly: bool = True
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"

    preview_token_ttl_seconds: int = 30 * 60
    audit_retention_days: int = Field(default=180, ge=180)
    audit_cleanup_database_url: str | None = None
    preview_rate_limit: int = 60
    preview_rate_window_seconds: int = 60
    public_rate_limit: int = 120
    public_rate_window_seconds: int = 60
    public_cache_ttl_seconds: int = 5
    public_audit_sample_percent: int = Field(default=10, ge=0, le=100)
    action_rate_limit: int = 30
    action_rate_window_seconds: int = 60
    trust_proxy_headers: bool = False
    upload_max_bytes: int = 10 * 1024 * 1024
    json_max_bytes: int = 1024 * 1024
    multipart_overhead_bytes: int = 1024 * 1024
    media_root: Path = Path("media")
    media_base_url: str = "http://localhost/media"
    release_root: Path = Path("releases")
    preview_base_url: str = "http://localhost/preview"
    release_lease_seconds: int = 240
    login_rate_limit: int = 5
    login_rate_window_seconds: int = 60
    login_ip_rate_limit: int = 20
    login_global_rate_limit: int = 100
    allowed_origins: list[str] = Field(default_factory=list)
    log_level: str = "INFO"

    @property
    def is_production(self) -> bool:
        return self.env == "prod"

    @model_validator(mode="after")
    def require_secret_key_in_production(self) -> Self:
        """生产环境必须显式提供签名密钥，禁止回退到进程内临时密钥。"""
        if self.env == "prod" and "secret_key" not in self.model_fields_set:
            raise ValueError("生产环境必须通过 CMS_SECRET_KEY 显式设置会话签名密钥")
        return self

    @model_validator(mode="after")
    def require_secure_cookie_in_production(self) -> Self:
        """生产会话 Cookie 必须 Secure + HttpOnly，避免部署漏配导致明文传输或被脚本读取。"""
        if self.env == "prod":
            if not self.cookie_secure:
                raise ValueError("生产环境必须设置 CMS_COOKIE_SECURE=true")
            if not self.cookie_httponly:
                raise ValueError("生产环境必须保持 CMS_COOKIE_HTTPONLY=true")
        if self.cookie_samesite == "none" and not self.cookie_secure:
            raise ValueError("SameSite=None 必须同时启用 Secure Cookie")
        return self

    @model_validator(mode="after")
    def reject_wildcard_cors_origin(self) -> Self:
        """允许凭证的 CORS 配置禁止通配来源，否则等价于放开任意站点携带 Cookie。"""
        if "*" in self.allowed_origins:
            raise ValueError("CMS_ALLOWED_ORIGINS 不允许 *：allow_credentials 与通配源不能同时使用")
        if self.is_production:
            try:
                database = make_url(self.database_url)
            except ArgumentError as exc:
                raise ValueError("CMS_DATABASE_URL 不是合法的数据库 URL") from exc
            if (database.username or "").casefold() == "cms" and (
                database.password or ""
            ).casefold() == "cms":
                raise ValueError("生产环境禁止使用 CMS_DATABASE_URL 的开发默认凭据")
        if self.is_production and not self.media_base_url.startswith("https://"):
            raise ValueError("生产环境 CMS_MEDIA_BASE_URL 必须使用 https://")
        if self.is_production and not self.preview_base_url.startswith("https://"):
            raise ValueError("生产环境 CMS_PREVIEW_BASE_URL 必须使用 https://")
        return self


@lru_cache
def get_settings() -> Settings:
    """返回进程内单例配置，便于依赖注入与测试覆盖。"""
    return Settings()
