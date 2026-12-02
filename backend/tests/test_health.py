"""健康检查与请求追踪的脚手架级测试。"""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_healthz_returns_service_status(client: TestClient) -> None:
    response = client.get("/healthz")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "cms-site-backend",
        "version": "0.1.0",
    }


def test_healthz_always_returns_request_id_header(client: TestClient) -> None:
    response = client.get("/healthz")

    assert response.headers["X-Request-ID"]


def test_safe_incoming_request_id_is_reused(client: TestClient) -> None:
    response = client.get("/healthz", headers={"X-Request-ID": "trace-abc.123"})

    assert response.headers["X-Request-ID"] == "trace-abc.123"


def test_invalid_incoming_request_id_is_replaced(client: TestClient) -> None:
    response = client.get("/healthz", headers={"X-Request-ID": "bad value!"})

    assert response.headers["X-Request-ID"] != "bad value!"
