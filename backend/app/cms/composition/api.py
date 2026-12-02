"""区块 schema 注册表读取端点。"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Request

from app.cms.composition import registry
from app.errors import ApiError, ErrorCode
from app.schemas import BlockSchemaList
from app.security.dependencies import require_permission

router = APIRouter(prefix="/blocks", tags=["blocks"])
BlockType = Annotated[str, Path(pattern=r"^[a-z][a-z0-9_]{1,63}$")]


@router.get(
    "/schemas",
    response_model=BlockSchemaList,
    dependencies=[Depends(require_permission("block.read"))],
)
def list_block_schemas(request: Request) -> BlockSchemaList:
    del request
    return BlockSchemaList(items=registry.all_block_views())


@router.get(
    "/schemas/{block_type}",
    response_model=BlockSchemaList,
    dependencies=[Depends(require_permission("block.read"))],
)
def get_block_schemas(block_type: BlockType, request: Request) -> BlockSchemaList:
    del request
    views = registry.block_views_for_type(block_type)
    if not views:
        raise ApiError(404, ErrorCode.NOT_FOUND)
    return BlockSchemaList(items=views)
