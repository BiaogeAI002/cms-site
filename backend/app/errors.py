"""统一错误响应与请求追踪。

所有错误（业务异常、参数校验失败、未捕获异常）都输出同一种结构：

    {"error": {"code": "...", "message": "...", "details": {...}, "request_id": "..."}}

`request_id` 同时写入响应头 `X-Request-ID`，便于把用户反馈与后端日志对应起来。
"""

from __future__ import annotations

import logging
import re
import uuid
from collections.abc import Awaitable, Callable
from enum import StrEnum
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response

from app.audit import set_current_request_id

logger = logging.getLogger(__name__)

REQUEST_ID_HEADER = "X-Request-ID"
_REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,128}$")

# details 只允许输出约定的机器可读字段，避免把 SQL、原始输入或内部对象透传给客户端。
ALLOWED_DETAIL_KEYS = frozenset(
    {
        "required_permission",
        "reason",
        "errors",
        "current_revision",
        "expected_revision",
        "field",
        "block_type",
        "schema_version",
        "media_type",
        "max_bytes",
    }
)
_ALLOWED_VALIDATION_KEYS = frozenset({"loc", "msg", "type"})


class ErrorCode(StrEnum):
    """契约中公开的稳定错误码，前端按 code 而不是 message 做分支。"""

    BAD_REQUEST = "BAD_REQUEST"
    UNAUTHENTICATED = "UNAUTHENTICATED"
    FORBIDDEN = "FORBIDDEN"
    NOT_FOUND = "NOT_FOUND"
    METHOD_NOT_ALLOWED = "METHOD_NOT_ALLOWED"
    CONFLICT = "CONFLICT"
    PRECONDITION_FAILED = "PRECONDITION_FAILED"
    VALIDATION_ERROR = "VALIDATION_ERROR"
    UNSUPPORTED_MEDIA_TYPE = "UNSUPPORTED_MEDIA_TYPE"
    PAYLOAD_TOO_LARGE = "PAYLOAD_TOO_LARGE"
    RATE_LIMITED = "RATE_LIMITED"
    SERVICE_UNAVAILABLE = "SERVICE_UNAVAILABLE"
    INTERNAL_ERROR = "INTERNAL_ERROR"


_STATUS_CODE_MAP: dict[int, ErrorCode] = {
    400: ErrorCode.BAD_REQUEST,
    401: ErrorCode.UNAUTHENTICATED,
    403: ErrorCode.FORBIDDEN,
    404: ErrorCode.NOT_FOUND,
    405: ErrorCode.METHOD_NOT_ALLOWED,
    409: ErrorCode.CONFLICT,
    412: ErrorCode.PRECONDITION_FAILED,
    413: ErrorCode.PAYLOAD_TOO_LARGE,
    415: ErrorCode.UNSUPPORTED_MEDIA_TYPE,
    422: ErrorCode.VALIDATION_ERROR,
    429: ErrorCode.RATE_LIMITED,
}

_DEFAULT_MESSAGES: dict[ErrorCode, str] = {
    ErrorCode.BAD_REQUEST: "请求格式不正确",
    ErrorCode.UNAUTHENTICATED: "请先登录",
    ErrorCode.FORBIDDEN: "没有执行该操作的权限",
    ErrorCode.NOT_FOUND: "资源不存在",
    ErrorCode.METHOD_NOT_ALLOWED: "请求方法不被支持",
    ErrorCode.CONFLICT: "请求与当前资源状态冲突",
    ErrorCode.PRECONDITION_FAILED: "前置条件不满足",
    ErrorCode.VALIDATION_ERROR: "请求参数校验失败",
    ErrorCode.UNSUPPORTED_MEDIA_TYPE: "不支持的文件类型",
    ErrorCode.PAYLOAD_TOO_LARGE: "请求体超过大小限制",
    ErrorCode.RATE_LIMITED: "请求过于频繁，请稍后再试",
    ErrorCode.SERVICE_UNAVAILABLE: "服务暂时不可用，请稍后再试",
    ErrorCode.INTERNAL_ERROR: "服务器内部错误",
}


class ApiError(Exception):
    """可直接映射为统一错误响应的业务异常。"""

    def __init__(
        self,
        status_code: int,
        code: ErrorCode,
        message: str | None = None,
        details: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        self.status_code = status_code
        self.code = code
        self.message = message or _DEFAULT_MESSAGES[code]
        self.details = details
        self.headers = headers
        super().__init__(self.message)


class RequestIDMiddleware(BaseHTTPMiddleware):
    """为每个请求分配或沿用安全的 `X-Request-ID`。"""

    async def dispatch(
        self,
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        incoming = request.headers.get(REQUEST_ID_HEADER, "")
        request_id = incoming if _REQUEST_ID_PATTERN.fullmatch(incoming) else uuid.uuid4().hex
        request.state.request_id = request_id
        set_current_request_id(request_id)
        response = await call_next(request)
        response.headers[REQUEST_ID_HEADER] = request_id
        return response


def _request_id(request: Request) -> str:
    return str(getattr(request.state, "request_id", ""))


def _sanitize_details(details: dict[str, Any] | None) -> dict[str, Any] | None:
    """按白名单裁剪错误细节；校验错误只保留 loc/msg/type。"""
    if details is None:
        return None
    sanitized = {key: value for key, value in details.items() if key in ALLOWED_DETAIL_KEYS}
    if isinstance(sanitized.get("errors"), list):
        sanitized["errors"] = [
            {key: value for key, value in item.items() if key in _ALLOWED_VALIDATION_KEYS}
            if isinstance(item, dict)
            else item
            for item in sanitized["errors"]
        ]
    return sanitized or None


def error_payload(
    request: Request,
    code: ErrorCode,
    message: str,
    details: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """构造契约规定的错误响应体。"""
    error: dict[str, Any] = {
        "code": code.value,
        "message": message,
        "request_id": _request_id(request),
    }
    sanitized_details = _sanitize_details(details)
    if sanitized_details is not None:
        error["details"] = sanitized_details
    return {"error": error}


def _json_error(
    request: Request,
    status_code: int,
    code: ErrorCode,
    message: str,
    details: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content=error_payload(request, code, message, details),
        headers=headers,
    )


def _sanitized_validation_details(exc: RequestValidationError) -> dict[str, Any]:
    """只保留定位信息，避免把密码等原始输入回显到响应或日志。"""
    errors = [
        {
            "loc": list(error.get("loc", ())),
            "msg": error.get("msg", ""),
            "type": error.get("type", ""),
        }
        for error in exc.errors()
    ]
    return {"errors": errors}


def register_exception_handlers(app: FastAPI) -> None:
    """把各类异常收敛为统一错误格式。"""

    @app.exception_handler(ApiError)
    async def handle_api_error(request: Request, exc: ApiError) -> JSONResponse:
        return _json_error(
            request, exc.status_code, exc.code, exc.message, exc.details, exc.headers
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return _json_error(
            request,
            422,
            ErrorCode.VALIDATION_ERROR,
            _DEFAULT_MESSAGES[ErrorCode.VALIDATION_ERROR],
            _sanitized_validation_details(exc),
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_error(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _STATUS_CODE_MAP.get(exc.status_code)
        if code is None:
            code = ErrorCode.INTERNAL_ERROR if exc.status_code >= 500 else ErrorCode.BAD_REQUEST
        message = _DEFAULT_MESSAGES[code]
        if isinstance(exc.detail, str) and exc.detail and code is ErrorCode.BAD_REQUEST:
            message = exc.detail
        return _json_error(
            request,
            exc.status_code,
            code,
            message,
            headers=dict(exc.headers) if exc.headers else None,
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("未处理异常 request_id=%s path=%s", _request_id(request), request.url.path)
        return _json_error(
            request, 500, ErrorCode.INTERNAL_ERROR, _DEFAULT_MESSAGES[ErrorCode.INTERNAL_ERROR]
        )

    @app.exception_handler(IntegrityError)
    async def handle_integrity_error(request: Request, exc: IntegrityError) -> JSONResponse:
        logger.warning(
            "数据库约束冲突 request_id=%s path=%s", _request_id(request), request.url.path
        )
        return _json_error(
            request,
            409,
            ErrorCode.CONFLICT,
            _DEFAULT_MESSAGES[ErrorCode.CONFLICT],
        )
