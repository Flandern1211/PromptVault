# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Contract tests for DELETE /api/auth/me (REQ-AUTH-009, AC-AUTH-007)."""

import importlib.util
import sys
import time
from pathlib import Path
from typing import Any

import pyotp
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from src.db.models.prompt import Prompt
from src.db.models.prompt_share import PromptShare
from src.db.models.user import User
from src.db.models.user_session import UserSession

PASSWORD = "SecureP@ssw0rd123"


@pytest.fixture
def auth_client(test_db_engine, temp_data_dir: str, monkeypatch):
    import src.config.auth_config as auth_config_module
    from src.config.auth_config import AuthConfig

    patched = AuthConfig(
        **{
            **auth_config_module.auth_settings.model_dump(),
            "totp_encryption_key": "test-server-secret-value-12345",
        }
    )
    monkeypatch.setattr(auth_config_module, "auth_settings", patched)

    from src.db import session as session_module

    path = Path(__file__).parent.parent.parent / "src" / "web" / "routers" / "auth.py"
    spec = importlib.util.spec_from_file_location("auth_router_self_delete", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["auth_router_self_delete"] = module
    spec.loader.exec_module(module)

    original = session_module.SessionLocal
    session_module.SessionLocal = sessionmaker(bind=test_db_engine)
    app = FastAPI()
    app.include_router(module.router, prefix="/api")
    try:
        # Keep requests on one portal so SQLite's thread-local pool keeps
        # the connection held by the assertion session between requests.
        with TestClient(app) as client:
            yield client
    finally:
        session_module.SessionLocal = original


@pytest.fixture
def db(test_db_engine):
    session = sessionmaker(bind=test_db_engine)()
    yield session
    session.close()


def _register(client: TestClient, name: str) -> dict[str, Any]:
    r = client.post(
        "/api/auth/register",
        json={
            "username": name,
            "email": f"{name}@example.com",
            "password": PASSWORD,
            "confirm_password": PASSWORD,
        },
    )
    assert r.status_code == 201
    data = r.json()
    data["headers"] = {"Authorization": f"Bearer {data['access_token']}"}
    return data


@pytest.fixture
def user(auth_client):
    return _register(auth_client, "doomed")


def _delete(client, headers, **body):
    return client.request("DELETE", "/api/auth/me", json=body, headers=headers)


@pytest.mark.usefixtures("enforce_sqlite_foreign_keys")
class TestDeleteOwnAccount:
    def test_happy_path_deletes_user_and_revokes_sessions(self, auth_client, user, db):
        r = _delete(auth_client, user["headers"], password=PASSWORD)
        assert r.status_code == 204
        assert db.query(User).filter_by(id=user["user"]["id"]).count() == 0
        assert db.query(UserSession).filter_by(user_id=user["user"]["id"]).count() == 0
        assert (
            auth_client.get("/api/auth/me/stats", headers=user["headers"]).status_code
            == 401
        )

    def test_wrong_password_leaves_account_untouched(self, auth_client, user, db):
        r = _delete(auth_client, user["headers"], password="wrong-password")
        assert r.status_code == 401
        assert db.query(User).filter_by(id=user["user"]["id"]).count() == 1

    def test_requires_authentication(self, auth_client):
        r = auth_client.request("DELETE", "/api/auth/me", json={"password": "x"})
        assert r.status_code == 401

    def test_requires_totp_code_when_2fa_enabled(self, auth_client, user, db):
        secret = auth_client.post(
            "/api/auth/2fa/enroll", headers=user["headers"]
        ).json()["secret"]
        auth_client.post(
            "/api/auth/2fa/verify",
            json={"code": pyotp.TOTP(secret).now()},
            headers=user["headers"],
        )

        missing = _delete(auth_client, user["headers"], password=PASSWORD)
        assert missing.status_code == 401
        assert db.query(User).filter_by(id=user["user"]["id"]).count() == 1

        totp = pyotp.TOTP(secret)
        code = totp.at(time.time() + totp.interval)
        ok = _delete(auth_client, user["headers"], password=PASSWORD, code=code)
        assert ok.status_code == 204
        assert db.query(User).filter_by(id=user["user"]["id"]).count() == 0

    def test_last_active_admin_is_refused(self, auth_client, user, db):
        db.query(User).filter_by(id=user["user"]["id"]).update({"role": "admin"})
        db.commit()
        r = _delete(auth_client, user["headers"], password=PASSWORD)
        assert r.status_code == 409
        assert db.query(User).filter_by(id=user["user"]["id"]).count() == 1

    def test_admin_may_delete_when_another_active_admin_exists(
        self, auth_client, user, db
    ):
        other = _register(auth_client, "otheradmin")
        db.query(User).filter(
            User.id.in_([user["user"]["id"], other["user"]["id"]])
        ).update({"role": "admin"})
        db.commit()
        r = _delete(auth_client, user["headers"], password=PASSWORD)
        assert r.status_code == 204

    def test_prompts_remain_ownerless_and_grants_are_removed(
        self, auth_client, user, db
    ):
        owner = _register(auth_client, "owner")
        mine = Prompt(title="Mine", prompt="x", user_id=user["user"]["id"])
        theirs = Prompt(title="Theirs", prompt="y", user_id=owner["user"]["id"])
        db.add_all([mine, theirs])
        db.flush()
        db.add(
            PromptShare(
                prompt_id=theirs.id,
                grantee_user_id=user["user"]["id"],
                permission="read",
                granted_by=owner["user"]["id"],
            )
        )
        db.commit()
        mine_id, theirs_id = mine.id, theirs.id

        assert (
            _delete(auth_client, user["headers"], password=PASSWORD).status_code == 204
        )

        db.expire_all()
        assert db.get(Prompt, mine_id).user_id is None
        assert db.query(PromptShare).filter_by(prompt_id=theirs_id).count() == 0
        assert db.get(Prompt, theirs_id) is not None
