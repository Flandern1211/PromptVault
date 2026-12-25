# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""NUL characters and out-of-range numeric IDs are rejected up front (#315).

The guard tests run against a stub app (no database). The final test sends the
same inputs through the real application. The PostgreSQL leg lives in
``tests/integration/test_input_guard_postgres.py``.
"""

import json

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from src.web.middleware.input_guard import InputGuardMiddleware


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.add_middleware(InputGuardMiddleware)

    @app.post("/echo")
    async def echo(request: Request):
        return {"len": len(await request.body())}

    @app.get("/api/items/{item_id}")
    async def item(item_id: int, q: str = ""):
        return {"id": item_id, "q": q}

    @app.post("/upload")
    async def upload(request: Request):
        return {"len": len(await request.body())}

    return TestClient(app)


def _assert_nul_rejected(response) -> None:
    assert response.status_code == 422
    assert "NUL" in response.json()["detail"]


def test_json_nul_escape_rejected(client):
    response = client.post(
        "/echo",
        content='{"title": "a\\u0000b"}',
        headers={"Content-Type": "application/json"},
    )
    _assert_nul_rejected(response)


def test_json_raw_nul_byte_rejected(client):
    response = client.post(
        "/echo",
        content=b'{"a": "x\x00y"}',
        headers={"Content-Type": "application/json"},
    )
    _assert_nul_rejected(response)


def test_escaped_backslash_before_u0000_is_plain_text(client):
    body = json.dumps({"a": "\\u0000"})  # backslash + "u0000", not a NUL
    assert "\\\\u0000" in body
    response = client.post(
        "/echo", content=body, headers={"Content-Type": "application/json"}
    )
    assert response.status_code == 200


def test_form_nul_rejected(client):
    response = client.post("/echo", data={"username": "a\x00b"})
    _assert_nul_rejected(response)


def test_query_and_path_nul_rejected(client):
    _assert_nul_rejected(client.get("/api/items/1", params={"q": "a\x00b"}))
    _assert_nul_rejected(client.get("/api/items/1?q=a%00b"))
    _assert_nul_rejected(client.get("/api/items/a%00b"))


def test_multipart_is_not_scanned(client):
    response = client.post("/upload", files={"f": ("a.bin", b"\x00\x01\x02")})
    assert response.status_code == 200


@pytest.mark.parametrize(
    ("item_id", "status"),
    [("2147483647", 200), ("2147483648", 404), ("99999999999999999999", 404)],
)
def test_numeric_path_segment_range(client, item_id, status):
    assert client.get(f"/api/items/{item_id}").status_code == status


def test_clean_json_body_reaches_the_route_intact(client):
    body = json.dumps({"title": "héllo", "n": 1})
    response = client.post(
        "/echo", content=body, headers={"Content-Type": "application/json"}
    )
    assert response.json() == {"len": len(body)}


def test_real_app_rejects_nul_and_big_ids(api_client):
    login = api_client.post(
        "/api/auth/login",
        json={"username_or_email": "bob\u0000", "password": "whatever"},
    )
    assert login.status_code == 422
    assert api_client.get("/api/prompts/99999999999999999999").status_code == 404
    assert api_client.get("/api/prompts/search?q=a%00b").status_code == 422
