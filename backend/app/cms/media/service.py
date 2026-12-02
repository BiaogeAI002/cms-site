"""媒体上传、校验、元数据与引用保护。"""

from __future__ import annotations

import hashlib
import io
import logging
import uuid
import warnings
from datetime import UTC, datetime
from typing import Literal, cast

from PIL import Image, UnidentifiedImageError
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.config import Settings
from app.errors import ApiError, ErrorCode
from app.models import AuditLog, Media, MediaReference
from app.schemas import MediaList, MediaMime, MediaUpdateRequest, MediaView, Pagination
from app.security.service import Actor

_EXTENSIONS = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "application/pdf": ".pdf",
}
Image.MAX_IMAGE_PIXELS = 50_000_000
logger = logging.getLogger(__name__)


def _now() -> datetime:
    return datetime.now(UTC)


def _detect_mime(content: bytes) -> str | None:
    if content.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if content[:6] in {b"GIF87a", b"GIF89a"}:
        return "image/gif"
    if len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp"
    if content.startswith(b"%PDF-"):
        return "application/pdf"
    return None


def _validate_filename(filename: str) -> None:
    if (
        not filename
        or len(filename) > 255
        or filename in {".", ".."}
        or "/" in filename
        or "\\" in filename
        or any(ord(character) < 32 for character in filename)
    ):
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "file", "reason": "UNSAFE_FILENAME"},
        )


def _image_dimensions(content: bytes) -> tuple[int, int]:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(content)) as image:
                width, height = image.size
                if width > 12_000 or height > 12_000 or width * height > 50_000_000:
                    raise ApiError(
                        422,
                        ErrorCode.VALIDATION_ERROR,
                        details={"field": "file", "reason": "IMAGE_DIMENSIONS"},
                    )
                image.load()
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "file", "reason": "IMAGE_DIMENSIONS"},
        ) from exc
    except (UnidentifiedImageError, OSError) as exc:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "file", "reason": "IMAGE_DECODE_FAILED"},
        ) from exc
    return width, height


def _media_view(media: Media, settings: Settings) -> MediaView:
    return MediaView(
        id=str(media.id),
        site_id=str(media.site_id),
        filename=media.filename,
        mime_type=cast(MediaMime, media.mime_type),
        size_bytes=media.size_bytes,
        width=media.width,
        height=media.height,
        url=f"{settings.media_base_url.rstrip('/')}/{media.storage_key}",
        alt_text=media.alt_text,
        sha256=media.sha256.hex(),
        created_at=media.created_at,
        revision=media.revision,
    )


def _audit(
    db: Session,
    actor: Actor,
    request_id: str,
    action: str,
    media_id: uuid.UUID,
) -> None:
    db.add(
        AuditLog(
            site_id=actor.site_id,
            actor_membership_id=actor.membership_id,
            action=action,
            resource_type="media",
            resource_id=media_id,
            redacted_diff={},
            request_id=request_id,
        )
    )


def upload_media(
    db: Session,
    actor: Actor,
    settings: Settings,
    *,
    filename: str | None,
    content: bytes,
    alt_text: str | None,
    request_id: str,
) -> MediaView:
    _validate_filename(filename or "")
    if len(content) > settings.upload_max_bytes:
        raise ApiError(
            413,
            ErrorCode.PAYLOAD_TOO_LARGE,
            details={"max_bytes": settings.upload_max_bytes},
        )
    if not content:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "file", "reason": "EMPTY_FILE"},
        )
    mime_type = _detect_mime(content)
    if mime_type is None:
        raise ApiError(
            415,
            ErrorCode.UNSUPPORTED_MEDIA_TYPE,
            details={"media_type": "unsupported"},
        )
    width: int | None = None
    height: int | None = None
    if mime_type.startswith("image/"):
        width, height = _image_dimensions(content)
    if alt_text is not None and len(alt_text) > 200:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "alt_text"},
        )

    media_id = uuid.uuid4()
    storage_key = f"{media_id.hex}{_EXTENSIONS[mime_type]}"
    root = settings.media_root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    target = (root / storage_key).resolve()
    if root not in target.parents:
        raise ApiError(
            422,
            ErrorCode.VALIDATION_ERROR,
            details={"field": "file", "reason": "UNSAFE_STORAGE_PATH"},
        )
    target.write_bytes(content)
    media = Media(
        site_id=actor.site_id,
        id=media_id,
        filename=filename or storage_key,
        storage_key=storage_key,
        mime_type=mime_type,
        size_bytes=len(content),
        width=width,
        height=height,
        sha256=hashlib.sha256(content).digest(),
        alt_text=alt_text,
        status="ready",
        revision=1,
        created_by=actor.membership_id,
    )
    db.add(media)
    _audit(db, actor, request_id, "media.created", media.id)
    try:
        db.commit()
    except Exception:
        db.rollback()
        target.unlink(missing_ok=True)
        raise
    return _media_view(media, settings)


def _media_or_404(db: Session, site_id: uuid.UUID, media_id: uuid.UUID) -> Media:
    media = db.scalar(
        select(Media).where(
            Media.site_id == site_id,
            Media.id == media_id,
            Media.deleted_at.is_(None),
        )
    )
    if media is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return media


def get_media(db: Session, actor: Actor, settings: Settings, media_id: uuid.UUID) -> MediaView:
    return _media_view(_media_or_404(db, actor.site_id, media_id), settings)


def _page(page: int, page_size: int, total: int) -> Pagination:
    return Pagination(
        page=page,
        page_size=page_size,
        total=total,
        total_pages=(total + page_size - 1) // page_size,
    )


def list_media(
    db: Session,
    actor: Actor,
    settings: Settings,
    *,
    kind: Literal["image", "document"] | None,
    query: str | None,
    page: int,
    page_size: int,
) -> MediaList:
    filters = [Media.site_id == actor.site_id, Media.deleted_at.is_(None)]
    if kind == "image":
        filters.append(Media.mime_type.like("image/%"))
    elif kind == "document":
        filters.append(Media.mime_type == "application/pdf")
    if query:
        filters.append(or_(Media.filename.ilike(f"%{query}%"), Media.alt_text.ilike(f"%{query}%")))
    total = db.scalar(select(func.count()).select_from(Media).where(*filters)) or 0
    rows = db.scalars(
        select(Media)
        .where(*filters)
        .order_by(Media.created_at.desc(), Media.id)
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).all()
    return MediaList(
        items=[_media_view(row, settings) for row in rows],
        pagination=_page(page, page_size, total),
    )


def update_media(
    db: Session,
    actor: Actor,
    settings: Settings,
    media_id: uuid.UUID,
    request: MediaUpdateRequest,
    request_id: str,
) -> MediaView:
    media = db.scalar(
        select(Media)
        .where(
            Media.site_id == actor.site_id,
            Media.id == media_id,
            Media.deleted_at.is_(None),
        )
        .with_for_update()
    )
    if media is None:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    if media.revision != request.revision:
        raise ApiError(
            409,
            ErrorCode.CONFLICT,
            details={
                "expected_revision": request.revision,
                "current_revision": media.revision,
            },
        )
    media.alt_text = request.alt_text
    media.revision += 1
    media.updated_at = _now()
    _audit(db, actor, request_id, "media.updated", media.id)
    db.commit()
    return _media_view(media, settings)


def delete_media(
    db: Session,
    actor: Actor,
    settings: Settings,
    media_id: uuid.UUID,
    request_id: str,
) -> None:
    media = _media_or_404(db, actor.site_id, media_id)
    refs = db.scalar(
        select(func.count())
        .select_from(MediaReference)
        .where(
            MediaReference.site_id == actor.site_id,
            MediaReference.media_id == media.id,
        )
    )
    if refs:
        raise ApiError(409, ErrorCode.CONFLICT, details={"reason": "MEDIA_IN_USE"})
    media.deleted_at = _now()
    media.updated_at = _now()
    media.revision += 1
    _audit(db, actor, request_id, "media.deleted", media.id)
    db.commit()
    target = (settings.media_root.resolve() / media.storage_key).resolve()
    if settings.media_root.resolve() in target.parents:
        try:
            target.unlink(missing_ok=True)
        except OSError:
            logger.exception("媒体对象清理失败 media_id=%s", media.id)
