"""统一错误格式的脚手架级测试。"""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.errors import ApiError, ErrorCode
from app.main import create_app


def _app_with_test_routes() -> FastAPI:
    """挂载仅用于验证异常处理的临时路由，不进入正式契约。"""
    app = create_app()

    @app.get("/_test/validate")
    def validate(page: int) -> dict[str, int]:
        return {"page": page}

    @app.get("/_test/forbidden")
    def forbidden() -> None:
        raise ApiError(
            403,
            ErrorCode.FORBIDDEN,
            details={"required_permission": "site.manage"},
        )

    @app.get("/_test/crash")
    def crash() -> None:
        raise RuntimeError("boom")

    return app


def test_not_found_uses_unified_error_envelope(client: TestClient) -> None:
    response = client.get("/does-not-exist")

    assert response.status_code == 404
    error = response.json()["error"]
    assert error["code"] == "NOT_FOUND"
    assert error["message"]
    assert error["request_id"] == response.headers["X-Request-ID"]


def test_method_not_allowed_uses_unified_error_envelope(client: TestClient) -> None:
    response = client.post("/healthz")

    assert response.status_code == 405
    assert response.json()["error"]["code"] == "METHOD_NOT_ALLOWED"


def test_validation_error_hides_raw_input() -> None:
    with TestClient(_app_with_test_routes()) as client:
        response = client.get("/_test/validate", params={"page": "not-a-number"})

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "VALIDATION_ERROR"
    assert error["details"]["errors"]
    assert all("input" not in item for item in error["details"]["errors"])


def test_api_error_keeps_required_permission_details() -> None:
    with TestClient(_app_with_test_routes()) as client:
        response = client.get("/_test/forbidden")

    assert response.status_code == 403
    error = response.json()["error"]
    assert error["code"] == "FORBIDDEN"
    assert error["details"] == {"required_permission": "site.manage"}


def test_unexpected_error_returns_internal_error_without_leak() -> None:
    with TestClient(_app_with_test_routes(), raise_server_exceptions=False) as client:
        response = client.get("/_test/crash")

    assert response.status_code == 500
    error = response.json()["error"]
    assert error["code"] == "INTERNAL_ERROR"
    assert error["message"] == "服务器内部错误"
    assert "boom" not in response.text
