# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""PostgreSQL refusals become 422 instead of 500 (#315).

Runs only when DATABASE_URL is a PostgreSQL test database (``make test-postgres``).
"""

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text

from src.db.models import Prompt
from src.web.middleware_setup import configure_middleware


def _app(session) -> FastAPI:
    app = FastAPI()
    configure_middleware(app, lambda **_: None)

    def _flush() -> None:
        try:
            session.flush()
        except Exception:
            session.rollback()
            raise

    @app.get("/nul")
    def nul():
        # Reaches the database without passing the input guard.
        session.add(Prompt(title="a\x00b", prompt="body"))
        _flush()

    @app.get("/big")
    def big():
        session.execute(text("SELECT CAST(:n AS integer)"), {"n": 99999999999999999999})

    return app


def test_database_nul_refusal_is_422_and_writes_nothing(postgres_db):
    client = TestClient(_app(postgres_db), raise_server_exceptions=False)
    response = client.get("/nul")
    assert response.status_code == 422
    assert "cannot be stored" in response.json()["detail"]
    assert postgres_db.query(Prompt).count() == 0


def test_integer_out_of_range_is_422(postgres_db):
    client = TestClient(_app(postgres_db), raise_server_exceptions=False)
    assert client.get("/big").status_code == 422


def test_guard_rejects_nul_before_the_database(postgres_db):
    client = TestClient(_app(postgres_db), raise_server_exceptions=False)
    assert client.get("/nul", params={"q": "a\x00b"}).status_code == 422
    assert client.get("/api/items/99999999999999999999").status_code == 404
