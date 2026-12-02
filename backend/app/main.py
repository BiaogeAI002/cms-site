"""FastAPI 应用入口。

启动命令（本地）：`make dev`，等价于
`uvicorn app.main:app --reload --app-dir backend`。
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app import models as _models  # noqa: F401
from app.api import health, public
from app.api.auth import login_router
from app.api.body_limit import RequestBodyLimitMiddleware
from app.api.router import management_router
from app.audit import AuditContextMiddleware
from app.config import Settings, get_settings
from app.errors import RequestIDMiddleware, register_exception_handlers


def create_app(settings: Settings | None = None) -> FastAPI:
    """构建应用实例；测试可传入独立配置，避免共享全局状态。"""
    resolved = settings or get_settings()
    logging.basicConfig(level=resolved.log_level.upper())
    if resolved.env == "dev":
        logging.getLogger(__name__).warning(
            "CMS_ENV=dev：当前使用非生产配置（临时签名密钥、非 Secure Cookie、开放文档）；"
            "生产部署必须显式设置 CMS_ENV=prod。"
        )

    # 生产环境不暴露交互式文档，减少管理面暴露；契约仍由 /openapi.json 提供给构建流水线。
    docs_enabled = not resolved.is_production
    app = FastAPI(
        title="CMS Site API",
        version=__version__,
        description="单站点企业官网 CMS 的管理端与公开端接口。",
        docs_url="/docs" if docs_enabled else None,
        redoc_url=None,
        openapi_url="/openapi.json",
    )

    # 请求追踪中间件必须早于业务处理，异常响应才能带上同一个 request_id。
    app.add_middleware(RequestIDMiddleware)
    app.add_middleware(AuditContextMiddleware, settings=resolved)
    app.add_middleware(
        RequestBodyLimitMiddleware,
        json_max_bytes=resolved.json_max_bytes,
        multipart_max_bytes=resolved.upload_max_bytes + resolved.multipart_overhead_bytes,
    )
    if resolved.allowed_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=resolved.allowed_origins,
            allow_credentials=True,
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=[
                "Content-Type",
                "X-CSRF-Token",
                "X-Request-ID",
                "Idempotency-Key",
                "X-Preview-Token",
            ],
            expose_headers=["X-Request-ID"],
        )

    register_exception_handlers(app)

    @app.middleware("http")
    async def public_security_headers(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        response = await call_next(request)
        if request.url.path.startswith(("/public/v1", "/preview/")):
            response.headers["Cache-Control"] = "no-store"
            response.headers["Referrer-Policy"] = "no-referrer"
            response.headers["X-Content-Type-Options"] = "nosniff"
        elif request.url.path.startswith("/api/v1"):
            response.headers["Cache-Control"] = "no-store"
        return response

    app.include_router(health.router)
    app.include_router(login_router)
    app.include_router(public.router)
    app.include_router(public.preview_router)
    app.include_router(management_router)
    return app


app = create_app()
