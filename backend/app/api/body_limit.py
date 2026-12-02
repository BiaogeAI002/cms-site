"""在 multipart/JSON 解析前限制 API 请求体大小。"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Awaitable, Callable
from typing import Any

from starlette.types import ASGIApp, Message, Receive, Scope, Send

REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,128}$")


class RequestBodyLimitMiddleware:
    """缓冲至多上限大小的请求体，超限时在框架解析前返回 413。"""

    def __init__(
        self,
        app: ASGIApp,
        *,
        json_max_bytes: int,
        multipart_max_bytes: int,
    ) -> None:
        self.app = app
        self.json_max_bytes = json_max_bytes
        self.multipart_max_bytes = multipart_max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not scope["path"].startswith("/api/v1/"):
            await self.app(scope, receive, send)
            return

        headers = {
            key.decode("latin-1").lower(): value.decode("latin-1")
            for key, value in scope.get("headers", [])
        }
        content_type = headers.get("content-type", "")
        limit = (
            self.multipart_max_bytes
            if content_type.startswith("multipart/form-data")
            else self.json_max_bytes
        )
        content_length = headers.get("content-length")
        if content_length and content_length.isdigit() and int(content_length) > limit:
            await self._reject(scope, send)
            return

        body = bytearray()
        messages: list[Message] = []
        while True:
            message = await receive()
            messages.append(message)
            if message["type"] == "http.disconnect":
                await self.app(scope, self._replay(messages), send)
                return
            body.extend(message.get("body", b""))
            if len(body) > limit:
                await self._reject(scope, send)
                return
            if not message.get("more_body", False):
                break
        await self.app(scope, self._replay(messages), send)

    @staticmethod
    def _replay(messages: list[Message]) -> Callable[[], Awaitable[Message]]:
        remaining = iter(messages)

        async def replay() -> Message:
            try:
                return next(remaining)
            except StopIteration:
                return {"type": "http.disconnect"}

        return replay

    async def _reject(self, scope: Scope, send: Send) -> None:
        incoming = ""
        for key, value in scope.get("headers", []):
            if key.lower() == b"x-request-id":
                incoming = value.decode("latin-1")
                break
        request_id = incoming if REQUEST_ID_PATTERN.fullmatch(incoming) else uuid.uuid4().hex
        payload: dict[str, Any] = {
            "error": {
                "code": "PAYLOAD_TOO_LARGE",
                "message": "请求体超过大小限制",
                "request_id": request_id,
            }
        }
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode("ascii")),
                    (b"x-request-id", request_id.encode("ascii")),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})
