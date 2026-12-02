"""认证、会话、CSRF 与 RBAC 行为测试。"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from io import BytesIO

from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.models import AuditLog
from app.security.dependencies import ROLE_PERMISSIONS
from tests.conftest import TEST_PASSWORD


def test_login_sets_secure_attributes_and_me_returns_session(
    client: TestClient,
    authenticated: Callable[[str], TestClient],
) -> None:
    del authenticated
    response = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@example.test", "password": TEST_PASSWORD},
    )

    assert response.status_code == 200
    assert response.json()["user"]["role"] == "admin"
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie
    assert "samesite=lax" in cookie
    assert "path=/" in cookie

    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    assert me.json()["csrf_token"]


def test_management_endpoints_require_session(client: TestClient) -> None:
    response = client.get("/api/v1/site")

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHENTICATED"


def test_every_runtime_management_operation_requires_session(app: FastAPI) -> None:
    operations: list[tuple[str, str]] = []
    for path, item in app.openapi()["paths"].items():
        if not path.startswith("/api/v1/") or path == "/api/v1/auth/login":
            continue
        for method in item:
            if method.upper() in {"GET", "POST", "PUT", "PATCH", "DELETE"}:
                operations.append((method.upper(), path))
    assert operations
    with TestClient(app) as unauthenticated:
        for method, template in operations:
            path = template.replace("{channel_id}", str(uuid.uuid4()))
            path = path.replace("{page_id}", str(uuid.uuid4()))
            path = path.replace("{article_id}", str(uuid.uuid4()))
            path = path.replace("{tag_id}", str(uuid.uuid4()))
            path = path.replace("{media_id}", str(uuid.uuid4()))
            response = unauthenticated.request(
                method, path, json={} if method != "DELETE" else None
            )
            assert response.status_code == 401, (method, template, response.text)


def test_invalid_and_unknown_login_are_indistinguishable(client: TestClient) -> None:
    wrong_password = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@example.test", "password": "WrongPass123!"},
    )
    unknown_user = client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@example.test", "password": "WrongPass123!"},
    )

    assert wrong_password.status_code == unknown_user.status_code == 401
    assert wrong_password.json()["error"]["message"] == unknown_user.json()["error"]["message"]


def test_login_is_rate_limited_after_five_failures(client: TestClient) -> None:
    for _ in range(5):
        response = client.post(
            "/api/v1/auth/login",
            json={"email": "author@example.test", "password": "WrongPass123!"},
        )
        assert response.status_code == 401
    blocked = client.post(
        "/api/v1/auth/login",
        json={"email": "author@example.test", "password": "WrongPass123!"},
    )

    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "RATE_LIMITED"


def test_login_ip_limit_blocks_email_rotation(
    client: TestClient,
    settings: Settings,
) -> None:
    settings.login_ip_rate_limit = 2
    for index in range(2):
        response = client.post(
            "/api/v1/auth/login",
            json={
                "email": f"unknown-{index}@example.test",
                "password": "WrongPass123!",
            },
        )
        assert response.status_code == 401
    blocked = client.post(
        "/api/v1/auth/login",
        json={"email": "third@example.test", "password": "WrongPass123!"},
    )
    assert blocked.status_code == 429


def test_csrf_is_required_and_mismatch_is_forbidden(
    authenticated: Callable[[str], TestClient],
) -> None:
    editor = authenticated("editor")
    editor.headers.pop("X-CSRF-Token")
    missing = editor.post(
        "/api/v1/tags",
        json={"name": "News", "slug": "news"},
    )
    assert missing.status_code == 403
    assert missing.json()["error"]["details"]["reason"] == "CSRF_INVALID"

    editor.headers["X-CSRF-Token"] = "wrong-token-value"
    wrong = editor.post(
        "/api/v1/tags",
        json={"name": "News", "slug": "news"},
    )
    assert wrong.status_code == 403


def test_role_matrix_and_logout_revocation(
    authenticated: Callable[[str], TestClient],
) -> None:
    reviewer = authenticated("reviewer")
    forbidden = reviewer.post(
        "/api/v1/tags",
        json={"name": "Reviewer tag", "slug": "reviewer-tag"},
    )
    assert forbidden.status_code == 403
    assert forbidden.json()["error"]["details"]["required_permission"] == "tag.manage"

    admin = authenticated("admin")
    logout = admin.post("/api/v1/auth/logout")
    assert logout.status_code == 204
    assert admin.get("/api/v1/auth/me").status_code == 401


def test_role_permission_sets_match_spec() -> None:
    common_read = {
        "site.read",
        "channel.read",
        "content.read",
        "media.read",
        "block.read",
    }
    assert ROLE_PERMISSIONS["author"] == common_read | {"content.write", "media.write"}
    assert ROLE_PERMISSIONS["reviewer"] == common_read | {"content.review"}
    assert ROLE_PERMISSIONS["editor"] == common_read | {
        "channel.manage",
        "content.write",
        "content.review",
        "content.publish",
        "tag.manage",
        "media.write",
        "publish.read",
        "publish.manage",
    }
    assert ROLE_PERMISSIONS["admin"] == ROLE_PERMISSIONS["editor"] | {"site.manage"}


def test_endpoint_permission_matrix_representatives(
    authenticated: Callable[[str], TestClient],
) -> None:
    clients = {role: authenticated(role) for role in ("admin", "editor", "author", "reviewer")}
    for client in clients.values():
        assert client.get("/api/v1/site").status_code == 200

    admin_site = clients["admin"].patch(
        "/api/v1/site",
        json={"name": "Matrix CMS", "revision": 1},
    )
    assert admin_site.status_code == 200
    for role in ("editor", "author", "reviewer"):
        response = clients[role].patch(
            "/api/v1/site",
            json={"name": "Denied", "revision": 2},
        )
        assert response.status_code == 403

    for role in ("admin", "editor"):
        tag = clients[role].post(
            "/api/v1/tags",
            json={"name": f"{role} tag", "slug": f"{role}-tag"},
        )
        assert tag.status_code == 201
    for role in ("author", "reviewer"):
        assert (
            clients[role]
            .post(
                "/api/v1/tags",
                json={"name": f"{role} tag", "slug": f"{role}-tag"},
            )
            .status_code
            == 403
        )

    channel = (
        clients["editor"]
        .post(
            "/api/v1/channels",
            json={"name": "Matrix", "slug": "matrix"},
        )
        .json()
    )
    page = clients["author"].post(
        "/api/v1/pages",
        json={"channel_id": channel["id"], "title": "Matrix page", "slug": "matrix-page"},
    )
    assert page.status_code == 201
    assert clients["reviewer"].get(f"/api/v1/pages/{page.json()['id']}").status_code == 200

    image_buffer = BytesIO()
    Image.new("RGB", (1, 1)).save(image_buffer, format="PNG")
    for role in ("admin", "editor", "author"):
        media = clients[role].post(
            "/api/v1/media",
            files={"file": (f"{role}.png", image_buffer.getvalue(), "image/png")},
        )
        assert media.status_code == 201
    assert (
        clients["reviewer"]
        .post(
            "/api/v1/media",
            files={"file": ("reviewer.png", image_buffer.getvalue(), "image/png")},
        )
        .status_code
        == 403
    )


def test_author_cannot_read_or_update_another_authors_draft(
    authenticated: Callable[[str], TestClient],
) -> None:
    author = authenticated("author")
    editor = authenticated("editor")
    channel = editor.post(
        "/api/v1/channels",
        json={"name": "News", "slug": "news"},
    )
    assert channel.status_code == 201
    page = editor.post(
        "/api/v1/pages",
        json={
            "channel_id": channel.json()["id"],
            "title": "Editor page",
            "slug": "editor-page",
        },
    )
    assert page.status_code == 201

    assert author.get(f"/api/v1/pages/{page.json()['id']}").status_code == 403
    assert author.delete(f"/api/v1/pages/{page.json()['id']}").status_code == 403


def test_login_rotates_prior_cookie_and_rejects_untrusted_origin(
    client: TestClient,
    app: FastAPI,
) -> None:
    first = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@example.test", "password": TEST_PASSWORD},
    )
    old_token = client.cookies.get("cms_session")
    assert first.status_code == 200
    second = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@example.test", "password": TEST_PASSWORD},
    )
    assert second.status_code == 200
    assert client.cookies.get("cms_session") != old_token

    with TestClient(app) as replay:
        replay.cookies.set("cms_session", old_token or "")
        assert replay.get("/api/v1/auth/me").status_code == 401
    rejected = client.post(
        "/api/v1/auth/login",
        headers={"Origin": "https://evil.example.test"},
        json={"email": "admin@example.test", "password": TEST_PASSWORD},
    )
    assert rejected.status_code == 403


def test_long_request_id_is_persisted_in_audit(
    client: TestClient,
    session_factory: sessionmaker[Session],
) -> None:
    request_id = "r" * 120
    response = client.post(
        "/api/v1/auth/login",
        headers={"X-Request-ID": request_id},
        json={"email": "missing@example.test", "password": "WrongPass123!"},
    )
    assert response.status_code == 401
    with session_factory() as db:
        stored = db.scalar(select(AuditLog).where(AuditLog.request_id == request_id))
        assert stored is not None
