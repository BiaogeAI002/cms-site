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


def test_json_body_is_rejected_before_parsing() -> None:
    settings = Settings(
        env="test",
        secret_key="x" * 48,
        json_max_bytes=32,
    )
    with TestClient(create_app(settings)) as client:
        response = client.post(
            "/api/v1/auth/login",
            json={
                "email": "body-limit@example.test",
                "password": "LongEnoughPassword123!",
            },
        )

    assert response.status_code == 413
    assert response.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"


def test_production_requires_https_media_base_url() -> None:
    with pytest.raises(ValueError, match="CMS_MEDIA_BASE_URL"):
        Settings(
            env="prod",
            secret_key="x" * 48,
            cookie_secure=True,
            database_url="mysql+pymysql://cms_app:strong@db.internal/cms",
            media_base_url="http://media.example.test",
        )


def test_multipart_body_is_rejected_before_parser() -> None:
    settings = Settings(
        env="test",
        secret_key="x" * 48,
        upload_max_bytes=8,
        multipart_overhead_bytes=0,
    )
    with TestClient(create_app(settings)) as client:
        response = client.post(
            "/api/v1/media",
            files={"file": ("big.png", b"x" * 1024, "image/png")},
        )

    assert response.status_code == 413
