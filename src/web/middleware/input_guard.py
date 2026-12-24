# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""ASGI middleware that rejects input PostgreSQL cannot store (#315).

PostgreSQL text columns cannot hold a NUL (U+0000) character and integer
columns stop at 2**31 - 1. SQLite accepts both, so without this guard the
failure only shows on PostgreSQL, as an HTTP 500 with a traceback. The guard
answers before any route, service or session runs, so nothing is written:

* NUL in the URL path or query string, or in a JSON or form body -> 422
* a numeric `/api/` path segment above the 32-bit integer range -> 404

Multipart bodies (skill archives) are not scanned: file contents may hold
NUL legitimately and the skill file-path checks cover names separately.
"""

import json
import re
from urllib.parse import unquote_to_bytes

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from src.services.logging_service import logging_service

logger = logging_service.get_logger(__name__)

MAX_INT32 = 2**31 - 1

NUL_MESSAGE = (
    "Input contains a NUL (U+0000) character, which cannot be stored. "
    "Remove it and try again."
)

# A JSON "\u0000" escape: an odd run of backslashes before "u0000" (an even
# run is an escaped backslash followed by plain text).
_JSON_NUL_ESCAPE = re.compile(rb"(?<!\\)(?:\\\\)*\\u0000", re.IGNORECASE)
_NUMERIC_SEGMENT = re.compile(r"^\d+$")
_SCANNED_TYPES = ("application/json", "application/x-www-form-urlencoded")


def _has_nul_in_json(body: bytes) -> bool:
    return b"\x00" in body or _JSON_NUL_ESCAPE.search(body) is not None


def _path_out_of_range(path: str) -> bool:
    # Only API routes: page addresses such as /prompts/{ref} deliberately serve
    # the same page for every reference, including huge numbers.
    if not path.startswith("/api/"):
        return False
    return any(
        _NUMERIC_SEGMENT.match(segment) and int(segment) > MAX_INT32
        for segment in path.split("/")
    )


class InputGuardMiddleware:
    """Reject NUL characters and out-of-range numeric IDs before routing."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        if _path_out_of_range(path):
            await self._respond(send, 404, {"detail": "Not Found"})
            return
        query = unquote_to_bytes(scope.get("query_string", b"").replace(b"+", b" "))
        if "\x00" in path or b"\x00" in query:
            await self._reject(scope, send)
            return

        content_type = ""
        for key, value in scope.get("headers", []):
            if key == b"content-type":
                content_type = value.decode("latin-1").split(";")[0].strip().lower()
        if content_type not in _SCANNED_TYPES:
            await self.app(scope, receive, send)
            return

        messages: list[Message] = []
        body = b""
        while True:
            message = await receive()
            messages.append(message)
            if message["type"] != "http.request":
                break  # client disconnected
            body += message.get("body", b"")
            if not message.get("more_body", False):
                break

        if content_type == "application/json":
            found = _has_nul_in_json(body)
        else:
            found = b"\x00" in unquote_to_bytes(body.replace(b"+", b" "))
        if found:
            await self._reject(scope, send)
            return

        replay = iter(messages)

        async def replay_receive() -> Message:
            try:
                return next(replay)
            except StopIteration:
                return await receive()

        await self.app(scope, replay_receive, send)

    async def _reject(self, scope: Scope, send: Send) -> None:
        logger.warning(
            "Rejected request containing a NUL character",
            extra={
                "event": "api.input_rejected",
                "action": scope.get("path", "")[:200],
            },
        )
        await self._respond(
            send,
            422,
            {
                "error": "Validation failed",
                "details": [NUL_MESSAGE],
                "detail": NUL_MESSAGE,
            },
        )

    @staticmethod
    async def _respond(send: Send, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode()
        await send(
            {
                "type": "http.response.start",
                "status": status,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode()),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})
