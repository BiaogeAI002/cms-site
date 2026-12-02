"""媒体上传、引用保护与安全边界测试。"""

from __future__ import annotations

import io
from collections.abc import Callable
from urllib.parse import urlsplit

from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings


def _png(width: int = 4, height: int = 4) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), color=(20, 120, 200)).save(buffer, format="PNG")
    return buffer.getvalue()


def test_media_upload_update_list_and_delete(
    authenticated: Callable[[str], TestClient],
    settings: Settings,
) -> None:
    editor = authenticated("editor")
    uploaded = editor.post(
        "/api/v1/media",
        files={"file": ("logo.png", _png(), "image/png")},
        data={"alt_text": "Company logo"},
    )
    assert uploaded.status_code == 201
    media = uploaded.json()
    assert media["mime_type"] == "image/png"
    assert media["width"] == media["height"] == 4
    assert len(media["sha256"]) == 64
    assert (settings.media_root / media["url"].rsplit("/", 1)[-1]).is_file()

    listing = editor.get("/api/v1/media", params={"kind": "image", "q": "logo"})
    assert listing.status_code == 200
    assert listing.json()["pagination"]["total"] == 1
    assert editor.get(f"/api/v1/media/{media['id']}").status_code == 200

    updated = editor.patch(
        f"/api/v1/media/{media['id']}",
        json={"alt_text": "Updated alt", "revision": 1},
    )
    assert updated.status_code == 200
    assert updated.json()["revision"] == 2
    stale = editor.patch(
        f"/api/v1/media/{media['id']}",
        json={"alt_text": "Stale", "revision": 1},
    )
    assert stale.status_code == 409
    assert editor.delete(f"/api/v1/media/{media['id']}").status_code == 204
    assert editor.get(f"/api/v1/media/{media['id']}").status_code == 404


def test_media_rejects_unsupported_corrupt_and_unsafe_files(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    unsupported = editor.post(
        "/api/v1/media",
        files={"file": ("payload.png", b"<html>not an image</html>", "image/png")},
    )
    assert unsupported.status_code == 415
    corrupted = editor.post(
        "/api/v1/media",
        files={
            "file": (
                "corrupt.png",
                b"\x89PNG\r\n\x1a\n" + b"broken",
                "image/png",
            )
        },
    )
    assert corrupted.status_code == 422
    unsafe = editor.post(
        "/api/v1/media",
        files={"file": ("../escape.png", _png(), "image/png")},
    )
    assert unsafe.status_code == 422
    huge_dimensions = editor.post(
        "/api/v1/media",
        files={"file": ("wide.png", _png(12_001, 1), "image/png")},
    )
    assert huge_dimensions.status_code == 422


def test_media_size_limit_uses_configuration(
    authenticated: Callable[[str], TestClient],
    settings: Settings,
) -> None:
    editor = authenticated("editor")
    settings.upload_max_bytes = 16
    response = editor.post(
        "/api/v1/media",
        files={"file": ("logo.png", _png(), "image/png")},
    )

    assert response.status_code == 413
    assert response.json()["error"]["details"]["max_bytes"] == 16


def test_media_referenced_by_article_cannot_be_deleted(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "News", "slug": "news"},
    ).json()
    media = editor.post(
        "/api/v1/media",
        files={"file": ("cover.png", _png(), "image/png")},
        data={"alt_text": "Cover"},
    ).json()
    article = editor.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Cover article",
            "slug": "cover-article",
            "body_html": (f'<p>Image</p><img src="{media["url"]}" alt="Inline">'),
            "cover_media_id": media["id"],
        },
    )
    assert article.status_code == 201

    blocked = editor.delete(f"/api/v1/media/{media['id']}")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["details"]["reason"] == "MEDIA_IN_USE"


def test_media_accepts_all_supported_magic_numbers(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    payloads: list[tuple[str, bytes, str]] = []
    for image_format, filename, mime_type in (
        ("JPEG", "image.jpg", "image/jpeg"),
        ("GIF", "image.gif", "image/gif"),
        ("WEBP", "image.webp", "image/webp"),
    ):
        buffer = io.BytesIO()
        Image.new("RGB", (3, 3), color=(1, 2, 3)).save(buffer, format=image_format)
        payloads.append((filename, buffer.getvalue(), mime_type))
    payloads.append(("manual.pdf", b"%PDF-1.4\n%%EOF", "application/pdf"))

    for filename, content, mime_type in payloads:
        response = editor.post(
            "/api/v1/media",
            files={"file": (filename, content, mime_type)},
        )
        assert response.status_code == 201, (filename, response.text)
        assert response.json()["mime_type"] == mime_type

    documents = editor.get("/api/v1/media", params={"kind": "document"})
    assert documents.status_code == 200
    assert documents.json()["pagination"]["total"] == 1


def test_media_empty_file_and_long_alt_are_validation_errors(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    empty = editor.post(
        "/api/v1/media",
        files={"file": ("empty.png", b"", "image/png")},
    )
    assert empty.status_code == 422
    long_alt = editor.post(
        "/api/v1/media",
        files={"file": ("logo.png", _png(), "image/png")},
        data={"alt_text": "x" * 201},
    )
    assert long_alt.status_code == 422


def test_high_resolution_decompression_bomb_is_rejected_before_decode(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    response = editor.post(
        "/api/v1/media",
        files={"file": ("bomb.png", _png(10_000, 6_000), "image/png")},
    )

    assert response.status_code == 422
    assert response.json()["error"]["details"]["reason"] == "IMAGE_DIMENSIONS"


def test_media_reference_with_query_and_fragment_still_blocks_delete(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "Query", "slug": "query"},
    ).json()
    media = editor.post(
        "/api/v1/media",
        files={"file": ("inline.png", _png(), "image/png")},
    ).json()
    article = editor.post(
        "/api/v1/articles",
        json={
            "channel_id": channel["id"],
            "title": "Query image",
            "slug": "query-image",
            "body_html": (f'<img src="{urlsplit(media["url"]).path}?v=2#preview" alt="Inline">'),
        },
    )
    assert article.status_code == 201
    assert editor.delete(f"/api/v1/media/{media['id']}").status_code == 409
