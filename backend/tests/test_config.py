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

    settings = Settings(env="prod", secret_key="x" * 48, _env_file=None)  # type: ignore[call-arg]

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
