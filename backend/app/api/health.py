"""运行健康检查。"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

from app import __version__
from app.config import get_settings

router = APIRouter(tags=["system"])


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: str
    version: str


@router.get(
    "/healthz",
    response_model=HealthResponse,
    operation_id="getHealth",
    summary="存活探针",
)
def healthz() -> HealthResponse:
    """返回服务名与版本，供容器与网关探活使用；不访问数据库。"""
    settings = get_settings()
    return HealthResponse(status="ok", service=settings.service_name, version=__version__)
