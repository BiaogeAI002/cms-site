"""从 active release 导出可供公开端 build:release 使用的快照。"""

from __future__ import annotations

import hashlib
import os
import uuid
from dataclasses import dataclass
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.cms.public.service import active_release_token
from app.config import Settings
from app.errors import ApiError, ErrorCode
from app.models import Release, ReleaseArtifact


@dataclass(frozen=True)
class ExportedSnapshot:
    release_id: uuid.UUID
    output_path: Path
    sha256: str
    size_bytes: int


def export_active_release_snapshot(
    db: Session,
    settings: Settings,
    output_path: Path,
    *,
    expected_release_id: uuid.UUID | None = None,
) -> ExportedSnapshot:
    """校验 active 批次的 content artifact 后原子复制到部署输入路径。"""
    release_id = active_release_token(db, settings.site_id)
    if expected_release_id is not None and expected_release_id != release_id:
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={"reason": "ACTIVE_RELEASE_MISMATCH"},
        )
    release = db.get(Release, (settings.site_id, release_id))
    if release is None or release.status != "succeeded" or release.activation_state != "active":
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "ACTIVE_RELEASE_INVALID"})
    if release.artifact_root is None:
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "ARTIFACT_ROOT_MISSING"})
    artifact = db.scalar(
        select(ReleaseArtifact).where(
            ReleaseArtifact.site_id == settings.site_id,
            ReleaseArtifact.release_id == release.id,
            ReleaseArtifact.url_path == "content.json",
        )
    )
    if artifact is None:
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "CONTENT_ARTIFACT_MISSING"})
    source = settings.release_root / release.artifact_root / artifact.url_path
    if not source.is_file():
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "CONTENT_ARTIFACT_MISSING"})
    content = source.read_bytes()
    digest = hashlib.sha256(content).digest()
    if len(content) != artifact.size_bytes or digest != artifact.sha256:
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={"reason": "CONTENT_ARTIFACT_HASH_MISMATCH"},
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = output_path.with_name(f".{output_path.name}.{uuid.uuid4().hex}.tmp")
    try:
        with temporary.open("wb") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, output_path)
    finally:
        temporary.unlink(missing_ok=True)
    return ExportedSnapshot(
        release_id=release.id,
        output_path=output_path,
        sha256=digest.hex(),
        size_bytes=len(content),
    )
