# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

from unittest.mock import Mock

from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import PlainTextResponse, StreamingResponse
from fastapi.testclient import TestClient
from starlette.staticfiles import StaticFiles

from src.web.middleware.endpoint_metrics import EndpointMetricsMiddleware


def test_observes_normalized_routes_and_early_rejections(tmp_path):
    app = FastAPI()
    router = APIRouter()
    collector = Mock()
    app.state.endpoint_metrics = collector

    @router.get("/things/new")
    async def literal():
        return {}

    @router.get("/things/{ref}")
    async def resource():
        raise HTTPException(404)

    @router.post("/things/{ref}")
    async def create_resource():
        return {}

    @app.get("/health")
    async def health():
        return {}

    @app.middleware("http")
    async def early_response(request: Request, call_next):
        if request.headers.get("reject"):
            return PlainTextResponse("limited", status_code=429)
        return await call_next(request)

    mounted = FastAPI()

    @mounted.get("/reports/{ref}")
    async def mounted_report():
        return {}

    app.mount("/static", StaticFiles(directory=tmp_path))
    app.mount("/teams/{team}", mounted)
    app.include_router(router, prefix="/api")
    app.add_middleware(EndpointMetricsMiddleware, routes=app.routes)
    client = TestClient(app)

    assert client.get("/api/things/secret").status_code == 404
    assert client.get("/api/things/new", headers={"reject": "1"}).status_code == 429
    assert client.post("/api/things/new", headers={"reject": "1"}).status_code == 429
    assert client.get("/teams/secret/reports/other").status_code == 200
    assert (
        client.get("/teams/secret/reports/other", headers={"reject": "1"}).status_code
        == 429
    )
    assert client.put("/api/things/new", headers={"reject": "1"}).status_code == 429
    assert client.get("/missing").status_code == 404
    assert client.get("/static/missing").status_code == 404
    assert client.get("/health").status_code == 200
    assert [call.args[:3] for call in collector.observe.call_args_list] == [
        ("GET", "/api/things/{ref}", 404),
        ("GET", "/api/things/new", 429),
        ("POST", "/api/things/{ref}", 429),
        ("GET", "/teams/{team}/reports/{ref}", 200),
        ("GET", "/teams/{team}/reports/{ref}", 429),
    ]


def test_counts_headers_once_and_preserves_failures():
    app = FastAPI()
    collector = Mock()
    app.state.endpoint_metrics = collector

    @app.get("/fails")
    async def fails():
        raise RuntimeError("before headers")

    @app.get("/stream")
    async def stream():
        async def chunks():
            assert collector.observe.call_args.args[2] == 200
            yield b"chunk"
            raise RuntimeError("after headers")

        return StreamingResponse(chunks())

    app.add_middleware(EndpointMetricsMiddleware, routes=app.routes)
    client = TestClient(app, raise_server_exceptions=False)
    assert client.get("/fails").status_code == 500
    assert client.get("/stream").status_code == 200
    assert [call.args[:3] for call in collector.observe.call_args_list] == [
        ("GET", "/fails", 500),
        ("GET", "/stream", 200),
    ]
    collector.observe.side_effect = ValueError
    assert client.get("/stream").status_code == 200
