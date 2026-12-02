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


@pytest.mark.parametrize(
    "database_url",
    [
        "mysql+pymysql://cms:%63ms@127.0.0.1:3306/cms",
        "mysql+pymysql://CMS:cMs@127.0.0.1:3306/cms",
        "mysql+pymysql://%63ms:%63MS@127.0.0.1:3306/cms",
    ],
)
def test_production_rejects_encoded_or_case_variant_default_credentials(
    database_url: str,
) -> None:
    with pytest.raises(ValidationError):
        _production_settings(database_url)


@pytest.mark.parametrize(
    "database_url",
    [
        "mysql+pymysql://cms_app:strong-password@db.internal/cms",
        "mysql+pymysql://cms_user:cms@db.internal/cms",
        "mysql+pymysql://app_user:p%40ss%3Aword@db.internal/cms",
    ],
)
def test_production_allows_non_default_database_credentials(database_url: str) -> None:
    settings = _production_settings(database_url)
    assert settings.database_url == database_url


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
    assert editor.post(f"/api/v1/pages/{page['id']}/unpublish").status_code == 429


def test_supply_chain_gate_and_audit_grants_are_least_privilege() -> None:
    root = Path(__file__).resolve().parents[2]
    assert (root / "requirements.lock").is_file()
    workflow = (root / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert "supply_chain:" in workflow
    assert "cyclonedx-bom==9.0.2" in workflow
    assert "pip-audit -r requirements.lock" in workflow

    grants = (root / "scripts" / "audit_grants.sql").read_text(encoding="utf-8")
    assert "表级 REVOKE" in grants
    assert "SHOW GRANTS" in grants
    assert "GRANT SELECT, INSERT ON cms.audit_logs TO 'cms_app'@'%';" in grants
    assert "REVOKE IF EXISTS UPDATE, DELETE ON cms.audit_logs FROM 'cms_app'@'%';" in grants


def test_release_snapshot_producer_and_deployment_namespace_are_defined() -> None:
    root = Path(__file__).resolve().parents[2]
    producer = (root / ".github" / "workflows" / "release-snapshot.yml").read_text(encoding="utf-8")
    deploy = (root / ".github" / "workflows" / "deploy.yml").read_text(encoding="utf-8")
    assert "runs-on: [self-hosted, cms-release]" in producer
    assert "if: github.ref == 'refs/heads/main'" in producer
    assert "CMS_DATABASE_URL: ${{ secrets.CMS_DATABASE_URL }}" in producer
    assert 'test -n "$CMS_SITE_ID"' in producer
    assert "python scripts/export_release_snapshot.py" in producer
    assert 'cd "$output_dir"' in producer
    assert "sha256sum release-snapshot.json" in producer
    assert "release-snapshot.meta.json" in producer
    assert "name: cms-site-release-snapshot" in producer
    assert "sha256sum -c release-snapshot.json.sha256" in deploy
    assert '[ "$run_name" != "release-snapshot" ]' in deploy
    assert ".commit == $commit" in deploy
    assert ".site_base_url == $site_base_url" in deploy
    assert "name: site-dist-${{ steps.resolve-snapshot.outputs.release_id }}" in deploy
    assert "name: site-dist-${{ needs.build.outputs.release_id }}" in deploy
    assert "site-dist-meta-" in deploy
