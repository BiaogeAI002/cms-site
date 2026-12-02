"""D-17：active release 快照导出与公开端生产构建集成。"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import uuid
from collections.abc import Callable
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.cms.publishing import worker
from app.cms.publishing.exporter import export_active_release_snapshot
from app.config import Settings
from app.errors import ApiError, ErrorCode
from app.models import PublishSlot, Release


def _publish_page(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
) -> tuple[dict[str, object], dict[str, object]]:
    editor = authenticated("editor")
    author = authenticated("author")
    reviewer = authenticated("reviewer")
    admin = authenticated("admin")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "导出", "slug": "export"},
    ).json()
    page = author.post(
        "/api/v1/pages",
        json={"channel_id": channel["id"], "title": "导出首页", "slug": "home"},
    ).json()
    assert author.post(f"/api/v1/pages/{page['id']}/submit-review").status_code == 200
    assert reviewer.post(f"/api/v1/pages/{page['id']}/approve").status_code == 200
    selected = admin.patch(
        "/api/v1/site",
        json={"home_page_id": page["id"], "revision": 1},
    )
    assert selected.status_code == 200
    created = admin.post(
        "/api/v1/publishing/releases",
        headers={"Idempotency-Key": "release-export-initial"},
        json={"note": "export integration"},
    )
    assert created.status_code == 202
    worker_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        claim = worker.claim_next_release_job(db, worker_settings, worker_id="export-worker")
        assert claim is not None
    with session_factory() as db:
        assert worker.process_claimed_release(db, claim, worker_settings) is True
    return created.json(), page


def test_active_release_snapshot_export_matches_published_artifact(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
) -> None:
    created, page = _publish_page(authenticated, session_factory, settings, tmp_path)
    output = tmp_path / "artifact" / "content.json"
    export_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        exported = export_active_release_snapshot(db, export_settings, output)
    content = json.loads(output.read_text(encoding="utf-8"))
    assert str(exported.release_id) == created["id"]
    assert content["release_id"] == created["id"]
    assert content["channels"][0]["path"] == "/export"
    assert content["redirects"] == [
        {"from_path": "/export/home", "to_path": "/", "status_code": 301}
    ]
    assert content["items"][0]["path"] == "/"
    assert "resource_id" not in content["items"][0]
    assert str(page["id"]) not in json.dumps(content, ensure_ascii=False)

    with session_factory() as db:
        slot = db.scalar(
            select(PublishSlot).where(
                PublishSlot.site_id == settings.site_id,
                PublishSlot.slot_key == "default",
            )
        )
        active = db.get(Release, (settings.site_id, exported.release_id))
        assert slot is not None and slot.current_release_id == exported.release_id
        assert active is not None and active.activation_state == "active"


def test_release_snapshot_export_rejects_unexpected_active_release(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
) -> None:
    _publish_page(authenticated, session_factory, settings, tmp_path)
    output = tmp_path / "artifact" / "content.json"
    export_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db, pytest.raises(ApiError) as raised:
        export_active_release_snapshot(
            db,
            export_settings,
            output,
            expected_release_id=uuid.uuid4(),
        )
    assert raised.value.code is ErrorCode.CONFLICT
    assert raised.value.details == {"reason": "ACTIVE_RELEASE_MISMATCH"}
    assert not output.exists()


@pytest.mark.web_integration
def test_exported_snapshot_builds_public_site_release(
    authenticated: Callable[[str], TestClient],
    session_factory: sessionmaker[Session],
    settings: Settings,
    tmp_path: Path,
) -> None:
    _publish_page(authenticated, session_factory, settings, tmp_path)
    output = tmp_path / "artifact" / "content.json"
    export_settings = settings.model_copy(update={"release_root": tmp_path / "releases"})
    with session_factory() as db:
        export_active_release_snapshot(db, export_settings, output)

    web_root = Path(__file__).resolve().parents[2] / "web"
    shutil.rmtree(web_root / "site" / "dist", ignore_errors=True)
    env = {**os.environ, "CMS_SITE_SNAPSHOT": str(output)}
    completed = subprocess.run(
        ["pnpm", "--filter", "@cms/site", "build:release"],
        cwd=web_root,
        env=env,
        text=True,
        capture_output=True,
        check=False,
    )
    assert completed.returncode == 0, completed.stdout + completed.stderr
    dist = web_root / "site" / "dist"
    assert (dist / "index.html").is_file()
    assert (dist / "sitemap.xml").is_file()
