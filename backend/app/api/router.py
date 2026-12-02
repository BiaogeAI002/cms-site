"""管理端路由聚合：认证和 CSRF 默认挂载到所有受保护端点。"""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api import auth, content, media
from app.api.publishing import router as publishing_router
from app.cms.composition.api import router as blocks_router
from app.security.dependencies import require_csrf, require_session

management_router = APIRouter(
    prefix="/api/v1",
    dependencies=[Depends(require_session), Depends(require_csrf)],
)
management_router.include_router(auth.protected_router)
management_router.include_router(content.router)
management_router.include_router(media.router)
management_router.include_router(blocks_router)
management_router.include_router(publishing_router)
