# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Observe recognized HTTP responses without performing I/O on the request path."""

import logging
import time
from collections.abc import Sequence

from fastapi.routing import iter_route_contexts
from starlette._utils import get_route_path
from starlette.routing import BaseRoute, Host, Match, Mount, Route, compile_path
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from src.services.endpoint_metrics_service import utc_minute

logger = logging.getLogger(__name__)
EXCLUDED = {"/health", "/api/health", "/sw.js"}


def _match_route(routes: Sequence[BaseRoute], scope: Scope) -> str | None:
    """Find a full method-and-path match without invoking any route handler."""
    path = get_route_path(scope)
    for context in iter_route_contexts(routes):
        route = context.original_route
        if isinstance(route, (Host, Mount)):
            match, child_scope = route.matches(scope)
            if match == Match.FULL:
                child = _match_route(route.routes, {**scope, **child_scope})
                if child and isinstance(route, Mount):
                    return route.path_format.removesuffix("/{path}") + child
                return child
        elif isinstance(route, Route) and context.path and context.path_format:
            if context.methods and scope["method"] not in context.methods:
                continue
            if context.path == route.path:
                matched = route.matches(scope)[0] == Match.FULL
            else:
                matched = compile_path(context.path)[0].fullmatch(path) is not None
            if matched:
                return context.path_format
    return None


class EndpointMetricsMiddleware:
    def __init__(self, app: ASGIApp, routes: Sequence[BaseRoute]):
        self.app = app
        self.routes = routes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = time.monotonic()
        application = scope.get("app")
        collector = (
            getattr(application.state, "endpoint_metrics", None)
            if application
            else None
        )
        path = get_route_path(scope)
        if (
            collector is None
            or path in EXCLUDED
            or path.startswith("/static/")
            or path == "/static"
        ):
            await self.app(scope, receive, send)
            return

        root = scope.get("root_path", "")
        response_started = False

        def record(status: int, elapsed_ms: float, minute: int) -> None:
            try:
                # FastAPI preserves the original route object for included routers.
                # Its effective routing context has the full registered prefix.
                effective = scope.get("fastapi", {}).get("effective_route_context")
                route = getattr(effective or scope.get("route"), "path_format", None)
                if route is None or scope.get("root_path", "") != root:
                    route = _match_route(self.routes, {**scope, "root_path": root})
                if route and route not in EXCLUDED:
                    collector.observe(
                        scope["method"], route, status, elapsed_ms, minute
                    )
            except Exception:
                logger.warning(
                    "Endpoint observation failed",
                    extra={"event": "endpoint_metrics.observe_failed"},
                )

        async def send_with_metrics(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start" and not response_started:
                elapsed_ms = (time.monotonic() - started) * 1000
                minute = utc_minute()
                response_started = True
                await send(message)
                record(message["status"], elapsed_ms, minute)
            else:
                await send(message)

        try:
            await self.app(scope, receive, send_with_metrics)
        except Exception:
            if not response_started:
                record(500, (time.monotonic() - started) * 1000, utc_minute())
            raise
