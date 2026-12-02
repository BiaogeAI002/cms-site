"""生产配置安全约束的测试。"""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.config import Settings


def test_production_requires_explicit_secret_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CMS_SECRET_KEY", raising=False)

    with pytest.raises(ValidationError):
        Settings(env="prod", _env_file=None)  # type: ignore[call-arg]


def test_production_accepts_explicit_secret_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CMS_SECRET_KEY", raising=False)

    settings = Settings(
        env="prod",
        secret_key="x" * 48,
        cookie_secure=True,
        database_url="mysql+pymysql://cms_app:strong@db.internal/cms",
        media_base_url="https://media.example.test",
        preview_base_url="https://preview.example.test",
        _env_file=None,  # type: ignore[call-arg]
    )

    assert settings.is_production
    assert settings.secret_key == "x" * 48


def test_development_generates_ephemeral_secret_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CMS_SECRET_KEY", raising=False)

    first = Settings(env="dev", _env_file=None)  # type: ignore[call-arg]
    second = Settings(env="dev", _env_file=None)  # type: ignore[call-arg]

    assert first.secret_key
    assert first.secret_key != second.secret_key


def test_empty_secret_key_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CMS_SECRET_KEY", raising=False)

    with pytest.raises(ValidationError):
        Settings(env="dev", secret_key="", _env_file=None)  # type: ignore[call-arg]


def test_production_rejects_insecure_cookie(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CMS_SECRET_KEY", raising=False)

    with pytest.raises(ValidationError):
        Settings(  # type: ignore[call-arg]
            env="prod",
            secret_key="x" * 48,
            cookie_secure=False,
            database_url="mysql+pymysql://cms_app:strong@db.internal/cms",
            _env_file=None,
        )


def test_production_rejects_non_httponly_cookie(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("CMS_SECRET_KEY", raising=False)

    with pytest.raises(ValidationError):
        Settings(  # type: ignore[call-arg]
            env="prod",
            secret_key="x" * 48,
            cookie_secure=True,
            cookie_httponly=False,
            database_url="mysql+pymysql://cms_app:strong@db.internal/cms",
            _env_file=None,
        )


def test_samesite_none_requires_secure_cookie() -> None:
    with pytest.raises(ValidationError):
        Settings(env="dev", cookie_samesite="none", cookie_secure=False, _env_file=None)  # type: ignore[call-arg]


def test_wildcard_cors_origin_is_rejected() -> None:
    with pytest.raises(ValidationError):
        Settings(env="dev", allowed_origins=["*"], _env_file=None)  # type: ignore[call-arg]
