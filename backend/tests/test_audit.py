"""请求审计上下文、覆盖范围与保留策略测试。"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.audit import purge_audit_logs
from app.config import Settings, get_settings
from app.models import AuditLog
from tests.conftest import SeedData


def _audit_rows(
    session_factory: sessionmaker[Session],
    site_id: object,
    action: str,
) -> list[AuditLog]:
    with session_factory() as db:
        return list(
            db.scalars(
                select(AuditLog).where(
                    AuditLog.site_id == site_id,
                    AuditLog.action == action,
                )
            ).all()
        )


def test_audit_context_covers_denial_public_read_and_preview(
    authenticated: Callable[[str], TestClient],
    client: TestClient,
    app: FastAPI,
    settings: Settings,
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    app.dependency_overrides[get_settings] = lambda: settings.model_copy(
        update={"public_audit_sample_percent": 100}
    )
    author = authenticated("author")
    editor = authenticated("editor")
    request_headers = {
        "X-Forwarded-For": "203.0.113.45",
        "User-Agent": "AuditBrowser/1.0",
    }

    denied = author.patch(
        "/api/v1/site",
        json={"name": "Denied", "revision": 1},
        headers=request_headers,
    )
    assert denied.status_code == 403

    public_read = client.get("/public/v1/site", headers=request_headers)
    assert public_read.status_code == 404

    channel = editor.post(
        "/api/v1/channels",
        json={"name": "审计", "slug": "audit"},
        headers=request_headers,
    ).json()
    page = author.post(
        "/api/v1/pages",
        json={"channel_id": channel["id"], "title": "审计预览", "slug": "audit-preview"},
        headers=request_headers,
    ).json()
    preview = author.post(
        f"/api/v1/pages/{page['id']}/preview",
        headers=request_headers,
    ).json()
    activated = client.get(
        f"/preview/page/{page['id']}",
        headers={**request_headers, "X-Preview-Token": preview["token"]},
    )
    assert activated.status_code == 200

    denied_rows = _audit_rows(session_factory, seeded.site_id, "auth.permission_denied")
    public_rows = _audit_rows(session_factory, seeded.site_id, "public.read")
    created_rows = _audit_rows(session_factory, seeded.site_id, "preview.created")
    activated_rows = _audit_rows(session_factory, seeded.site_id, "preview.accessed")
    assert len(denied_rows) == len(public_rows) == len(created_rows) == len(activated_rows) == 1

    for row in (denied_rows[0], public_rows[0], created_rows[0], activated_rows[0]):
        assert row.client_ip == "testclient"
        assert row.user_agent == "AuditBrowser/1.0"
        assert row.request_id
    assert public_rows[0].actor_role is None
    assert denied_rows[0].actor_role == "author"
    assert created_rows[0].actor_role == "author"
    assert activated_rows[0].actor_role == "author"
    assert denied_rows[0].redacted_diff["required_permission"] == "site.manage"
    assert public_rows[0].redacted_diff["status_code"] == 404
    assert preview["token"] not in json.dumps(
        created_rows[0].redacted_diff,
        ensure_ascii=False,
    )
    assert preview["token"] not in json.dumps(
        activated_rows[0].redacted_diff,
        ensure_ascii=False,
    )


def test_audit_retention_enforces_180_day_floor_and_removes_older_rows(
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    now = datetime(2026, 12, 2, 8, 0, tzinfo=UTC)
    with session_factory() as db:
        db.add_all(
            [
                AuditLog(
                    site_id=seeded.site_id,
                    action="test.old",
                    resource_type="test",
                    request_id="old",
                    occurred_at=now - timedelta(days=181),
                ),
                AuditLog(
                    site_id=seeded.site_id,
                    action="test.new",
                    resource_type="test",
                    request_id="new",
                    occurred_at=now - timedelta(days=179),
                ),
            ]
        )
        db.commit()
        with pytest.raises(ValueError):
            purge_audit_logs(db, retention_days=179, now=now)
        deleted = purge_audit_logs(db, retention_days=180, now=now, batch_size=1)
    assert deleted == 1
    with session_factory() as db:
        remaining = db.scalars(select(AuditLog.action)).all()
    assert remaining == ["test.new"]


def test_public_audit_sampling_can_disable_success_and_error_writes(
    client: TestClient,
    app: FastAPI,
    settings: Settings,
    session_factory: sessionmaker[Session],
    seeded: SeedData,
) -> None:
    app.dependency_overrides[get_settings] = lambda: settings.model_copy(
        update={"public_audit_sample_percent": 0}
    )
    response = client.get(
        "/public/v1/site",
        headers={"X-Request-ID": "audit-sample-off"},
    )
    assert response.status_code == 404
    assert _audit_rows(session_factory, seeded.site_id, "public.read") == []
