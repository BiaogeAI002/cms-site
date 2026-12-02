"""应用装配的脚手架级测试。"""

from __future__ import annotations

import logging

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def test_cors_middleware_enabled_when_origins_configured() -> None:
    settings = Settings(
        env="test",
        allowed_origins=["https://admin.example.com"],
        _env_file=None,  # type: ignore[call-arg]
    )

    with TestClient(create_app(settings)) as client:
        response = client.get("/healthz", headers={"Origin": "https://admin.example.com"})

    assert response.headers["access-control-allow-origin"] == "https://admin.example.com"


def test_dev_settings_emit_explicit_warning(caplog: pytest.LogCaptureFixture) -> None:
    settings = Settings(env="dev", _env_file=None)  # type: ignore[call-arg]
    with caplog.at_level(logging.WARNING):
        create_app(settings)

    assert "CMS_ENV=dev" in caplog.text
