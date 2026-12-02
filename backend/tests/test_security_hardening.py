"""M5 安全验收的后端行为测试。"""

from __future__ import annotations

import io
from collections.abc import Callable
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError

from app.config import Settings, get_settings
from app.main import create_app
from app.sbom import build_sbom


def _png() -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (4, 4), color=(20, 80, 160)).save(buffer, format="PNG")
    return buffer.getvalue()


def _production_settings(database_url: str) -> Settings:
    return Settings(
        env="prod",
        secret_key="production-secret-key-with-at-least-thirty-two-bytes",
        cookie_secure=True,
        database_url=database_url,
        media_base_url="https://media.example.test",
        preview_base_url="https://preview.example.test",
        _env_file=None,  # type: ignore[call-arg]
    )


def test_management_responses_are_not_cacheable(
    authenticated: Callable[[str], TestClient],
) -> None:
    response = authenticated("author").get("/api/v1/site")
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"


def test_production_disables_docs_and_rejects_default_database_credentials() -> None:
    with pytest.raises(ValidationError):
        _production_settings("mysql+pymysql://cms:cms@127.0.0.1:3306/cms")

    production = _production_settings("mysql+pymysql://cms_app:strong-password@db.internal/cms")
    with TestClient(create_app(production)) as client:
        assert client.get("/docs").status_code == 404


def test_upload_publish_and_preview_creation_share_action_limits(
    authenticated: Callable[[str], TestClient],
    app: FastAPI,
    settings: Settings,
) -> None:
    app.dependency_overrides[get_settings] = lambda: settings.model_copy(
        update={"action_rate_limit": 1, "action_rate_window_seconds": 60}
    )
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "限速", "slug": "rate-limits"},
    ).json()
    page = editor.post(
        "/api/v1/pages",
        json={"channel_id": channel["id"], "title": "限速页面", "slug": "rate-page"},
    ).json()

    assert editor.post(f"/api/v1/pages/{page['id']}/preview").status_code == 201
    assert editor.post(f"/api/v1/pages/{page['id']}/preview").status_code == 429

    first_upload = editor.post(
        "/api/v1/media",
        files={"file": ("first.png", _png(), "image/png")},
    )
    assert first_upload.status_code == 201
    second_upload = editor.post(
        "/api/v1/media",
        files={"file": ("second.png", _png(), "image/png")},
    )
    assert second_upload.status_code == 429

    first_release = editor.post(
        "/api/v1/publishing/releases",
        headers={"Idempotency-Key": "action-limit-release-one"},
        json={"note": "first"},
    )
    assert first_release.status_code == 202
    second_release = editor.post(
        "/api/v1/publishing/releases",
        headers={"Idempotency-Key": "action-limit-release-two"},
        json={"note": "second"},
    )
    assert second_release.status_code == 429


def test_dependency_lock_generates_sbom_and_audit_grants_are_least_privilege() -> None:
    root = Path(__file__).resolve().parents[2]
    sbom = build_sbom(root / "requirements.lock")
    components = {component["name"]: component["version"] for component in sbom["components"]}
    assert components["fastapi"] == "0.165.0"
    assert components["sqlalchemy"] == "2.1.9"
    assert sbom["bomFormat"] == "CycloneDX"

    grants = (root / "scripts" / "audit_grants.sql").read_text(encoding="utf-8")
    assert "GRANT SELECT, INSERT ON cms.audit_logs TO 'cms_app'@'%';" in grants
    assert "REVOKE IF EXISTS UPDATE, DELETE ON cms.audit_logs FROM 'cms_app'@'%';" in grants
