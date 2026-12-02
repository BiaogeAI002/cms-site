"""应用配置。

所有可变参数通过 `CMS_` 前缀的环境变量或本地 `.env` 注入，仓库中不保存任何真实密钥。
未显式配置 `CMS_SECRET_KEY` 时只在当前进程生成临时密钥，生产环境必须通过环境变量提供。
"""

from __future__ import annotations

import secrets
from functools import lru_cache
from typing import Literal, Self

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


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

    database_url: str = "mysql+pymysql://cms:cms@127.0.0.1:3306/cms"
    secret_key: str = Field(
        default_factory=lambda: secrets.token_urlsafe(48),
        min_length=32,
    )
    session_cookie_name: str = "cms_session"
    session_ttl_seconds: int = 8 * 60 * 60
    cookie_secure: bool = False
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"

    preview_token_ttl_seconds: int = 30 * 60
    upload_max_bytes: int = 10 * 1024 * 1024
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


@lru_cache
def get_settings() -> Settings:
    """返回进程内单例配置，便于依赖注入与测试覆盖。"""
    return Settings()
