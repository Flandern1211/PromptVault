# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Integration tests asserting semantic_version is present in prompt and version history responses."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from fixtures.auth_sessions import open_session
from sqlalchemy.orm import sessionmaker

from src.db.models.prompt import Prompt
from src.db.models.prompt_version import PromptVersion
from src.db.repositories.version_repository import VersionRepository


def _insert_prompt(engine, semantic_version=None, user_id=None) -> int:
    TestSession = sessionmaker(bind=engine)
    session = TestSession()
    try:
        prompt = Prompt(
            title="E2E Test Prompt",
            prompt="E2E content",
            note="",
            favorite=False,
            semantic_version=semantic_version,
            user_id=user_id,
            created_at=datetime.now(UTC),
        )
        session.add(prompt)
        session.flush()

        version = PromptVersion(
            prompt_id=prompt.id,
            version_id=f"e2e-v1-{prompt.id}",
            version_number=1,
            title=prompt.title,
            prompt=prompt.prompt,
            note=prompt.note,
            tags=[],
            favorite=prompt.favorite,
            semantic_version=semantic_version,
            author="e2e-test",
            message="Initial",
            created_at=datetime.now(UTC),
        )
        session.add(version)
        session.commit()
        return prompt.id
    finally:
        session.close()


@pytest.fixture
def client(api_client_context):
    return api_client_context["client"]


@pytest.fixture
def auth_headers(api_client_context) -> dict[str, str]:
    """Bearer token for a seeded user — GET /versions now enforces read-level
    access (contract §6), so anonymous requests against these ownerless test
    fixtures 404. The prompts here have no owner and aren't legacy_public,
    so any authenticated user works for the read-only assertions in this file."""
    from datetime import datetime as _dt

    from src.config import auth_config
    from src.db.models.user import User
    from src.db.session import SessionLocal
    from src.services.auth.jwt_service import JWTService

    session = SessionLocal()
    try:
        user = session.query(User).filter_by(id="e2e-history-user-id").first()
        if not user:
            user = User(
                id="e2e-history-user-id",
                username="e2e_history_user",
                email="e2e_history_user@example.com",
                password_hash="x",
                role="editor",
                is_active=True,
                email_verified=True,
                created_at=_dt.now(UTC),
                updated_at=_dt.now(UTC),
            )
            session.add(user)
            session.commit()
    finally:
        session.close()

    jwt_service = JWTService(auth_config.auth_settings)
    access_token = jwt_service.generate_access_token(
        user_id="e2e-history-user-id",
        username="e2e_history_user",
        email="e2e_history_user@example.com",
        role="editor",
        family_id=open_session("e2e-history-user-id"),
    )
    return {"Authorization": f"Bearer {access_token}"}


class TestSemanticVersionInGetPrompt:
    def test_get_prompt_includes_semantic_version_when_set(
        self, client, test_db_engine, auth_headers
    ):
        pid = _insert_prompt(
            test_db_engine, semantic_version="3.2.1", user_id="e2e-history-user-id"
        )

        resp = client.get(f"/api/prompts/{pid}", headers=auth_headers)
        assert resp.status_code == 200
        data = resp.json()
        assert "semantic_version" in data
        assert data["semantic_version"] == "3.2.1"

    def test_get_prompt_semantic_version_null_when_unset(
        self, client, test_db_engine, auth_headers
    ):
        pid = _insert_prompt(
            test_db_engine, semantic_version=None, user_id="e2e-history-user-id"
        )

        resp = client.get(f"/api/prompts/{pid}", headers=auth_headers)
        assert resp.status_code == 200
        data = resp.json()
        assert "semantic_version" in data
        assert data["semantic_version"] is None


class TestSemanticVersionInVersionHistory:
    def test_version_history_includes_semantic_version(
        self, client, test_db_engine, auth_headers
    ):
        TestSession = sessionmaker(bind=test_db_engine)
        session = TestSession()
        try:
            prompt = Prompt(
                title="History E2E",
                prompt="Content v1",
                note="",
                favorite=False,
                semantic_version="1.0.0",
                user_id="e2e-history-user-id",
                created_at=datetime.now(UTC),
            )
            session.add(prompt)
            session.flush()

            v1 = PromptVersion(
                prompt_id=prompt.id,
                version_id=f"hist-v1-{prompt.id}",
                version_number=1,
                title=prompt.title,
                prompt=prompt.prompt,
                note="",
                tags=[],
                favorite=False,
                semantic_version="1.0.0",
                author="test",
                message="v1",
                created_at=datetime.now(UTC),
            )
            v2 = PromptVersion(
                prompt_id=prompt.id,
                version_id=f"hist-v2-{prompt.id}",
                version_number=2,
                title=prompt.title,
                prompt="Content v2",
                note="",
                tags=[],
                favorite=False,
                semantic_version="1.1.0",
                author="test",
                message="v2",
                created_at=datetime.now(UTC),
                parent_version_id=f"hist-v1-{prompt.id}",
            )
            session.add_all([v1, v2])
            session.commit()
            prompt_id = prompt.id
        finally:
            session.close()

        resp = client.get(f"/api/prompts/{prompt_id}/versions", headers=auth_headers)
        assert resp.status_code == 200
        versions = resp.json()["items"]
        assert len(versions) == 2

        sem_versions = {v["semantic_version"] for v in versions}
        assert "1.0.0" in sem_versions
        assert "1.1.0" in sem_versions

    def test_version_history_null_for_old_entries(
        self, client, test_db_engine, auth_headers
    ):
        pid = _insert_prompt(
            test_db_engine, semantic_version=None, user_id="e2e-history-user-id"
        )

        resp = client.get(f"/api/prompts/{pid}/versions", headers=auth_headers)
        assert resp.status_code == 200
        versions = resp.json()["items"]
        assert len(versions) >= 1
        for v in versions:
            assert "semantic_version" in v
            assert v["semantic_version"] is None


def test_history_paginates_snapshot_metadata(client, test_db_engine, auth_headers):
    prompt_id = _insert_prompt(
        test_db_engine, semantic_version=None, user_id="e2e-history-user-id"
    )
    now = datetime.now(UTC)
    with sessionmaker(bind=test_db_engine)() as session:
        session.add_all(
            PromptVersion(
                prompt_id=prompt_id,
                version_id=f"paged-{prompt_id}-{number}",
                version_number=number,
                title="History",
                prompt="Snapshot content",
                author="test",
                message=f"Edit {number}",
                created_at=now,
            )
            for number in range(2, 24)
        )
        session.commit()

    endpoint = f"/api/prompts/{prompt_id}/versions"
    response = client.get(endpoint, headers=auth_headers)
    assert response.status_code == 200
    first = response.json()
    assert {key: first[key] for key in ("page", "page_size", "total", "has_next")} == {
        "page": 1,
        "page_size": 20,
        "total": 23,
        "has_next": True,
    }
    assert [item["version_number"] for item in first["items"]] == list(range(23, 3, -1))
    assert "data" not in first["items"][0]

    second = client.get(endpoint, params={"page": 2}, headers=auth_headers).json()
    assert [item["version_number"] for item in second["items"]] == [3, 2, 1]
    assert second["has_next"] is False
    empty = client.get(endpoint, params={"page": 3}, headers=auth_headers).json()
    assert empty["items"] == []
    maximum = client.get(endpoint, params={"page_size": 100}, headers=auth_headers)
    assert maximum.status_code == 200
    for params in ({"page_size": 101}, {"page_size": 0}, {"page": 0}):
        assert (
            client.get(endpoint, params=params, headers=auth_headers).status_code == 422
        )


def test_revert_returns_new_main_head(
    client, test_db_engine, auth_headers, monkeypatch
):
    draft = {"title": "Original", "prompt": "First", "tags": "original"}
    created = client.post("/api/prompts", data=draft, headers=auth_headers)
    assert created.status_code == 201
    prompt_id = created.json()["prompt_id"]
    path = f"/api/prompts/{prompt_id}"
    with sessionmaker(bind=test_db_engine)() as db:
        initial = db.get(Prompt, prompt_id)
        original_id = initial.branches[0].current_version_id

    edited = client.put(
        path, data={**draft, "prompt": "Second", "tags": "edited"}, headers=auth_headers
    )
    assert edited.status_code == 200
    other_id = _insert_prompt(test_db_engine, user_id="e2e-history-user-id")
    from src.web import app as web_app

    def unexpected_read(*args):
        pytest.fail("Revert must use a targeted database lookup")

    monkeypatch.setattr(web_app.data_service, "load_prompts", unexpected_read)
    monkeypatch.setattr(VersionRepository, "get_versions_for_prompt", unexpected_read)
    rejected = client.post(
        f"{path}/versions/e2e-v1-{other_id}/revert", headers=auth_headers
    )
    assert rejected.status_code == 404

    reverted = client.post(
        f"{path}/versions/{original_id}/revert", headers=auth_headers
    )
    assert reverted.status_code == 200
    reported_id = reverted.json()["new_version_id"]
    with sessionmaker(bind=test_db_engine)() as db:
        prompt = db.get(Prompt, prompt_id)
        first, second, third = prompt.versions
        assert first.version_id == original_id
        assert first.parent_version_id is None
        assert second.parent_version_id == first.version_id
        assert third.parent_version_id == second.version_id
        assert third.version_id == reported_id == prompt.branches[0].current_version_id
        assert (first.prompt, second.prompt, third.prompt) == (
            "First",
            "Second",
            "First",
        )
        assert third.semantic_version is None
        assert prompt.prompt == "First"
        assert [tag.name for tag in prompt.tags] == ["original"]


@pytest.mark.parametrize("operation", ["create", "edit", "revert"])
def test_snapshot_failure_rolls_back_write(
    operation, client, test_db_engine, auth_headers, monkeypatch
):
    draft = {"title": "Rollback test", "prompt": "First", "tags": "original"}
    created = client.post("/api/prompts", data=draft, headers=auth_headers)
    assert created.status_code == 201
    prompt_id = created.json()["prompt_id"]
    path = f"/api/prompts/{prompt_id}"
    edited = client.put(
        path, data={**draft, "prompt": "Second", "tags": "edited"}, headers=auth_headers
    )
    assert edited.status_code == 200
    with sessionmaker(bind=test_db_engine)() as db:
        prompt = db.get(Prompt, prompt_id)
        initial_id, head_id = [version.version_id for version in prompt.versions]

    create_version = VersionRepository.create_version

    def fail_snapshot(self, *args, **kwargs):
        create_version(self, *args, **kwargs)
        raise RuntimeError("Injected snapshot write failure")

    monkeypatch.setattr(VersionRepository, "create_version", fail_snapshot)
    failing_client = TestClient(client.app, raise_server_exceptions=False)
    try:
        if operation == "create":
            response = failing_client.post(
                "/api/prompts",
                data={**draft, "title": "Uncommitted"},
                headers=auth_headers,
            )
        elif operation == "edit":
            response = failing_client.put(path, data=draft, headers=auth_headers)
        else:
            response = failing_client.post(
                f"{path}/versions/{initial_id}/revert", headers=auth_headers
            )

    finally:
        failing_client.close()

    assert response.status_code == 500
    with sessionmaker(bind=test_db_engine)() as db:
        assert db.query(Prompt).filter_by(title="Uncommitted").one_or_none() is None
        prompt = db.get(Prompt, prompt_id)
        assert prompt.prompt == "Second"
        assert [tag.name for tag in prompt.tags] == ["edited"]
        assert [version.version_id for version in prompt.versions] == [
            initial_id,
            head_id,
        ]
        assert prompt.branches[0].current_version_id == head_id


def test_edit_creates_main_head_for_legacy_prompt(client, test_db_engine, auth_headers):
    prompt_id = _insert_prompt(test_db_engine, user_id="e2e-history-user-id")
    response = client.put(
        f"/api/prompts/{prompt_id}",
        headers=auth_headers,
        data={"title": "Legacy prompt", "prompt": "Edited"},
    )
    assert response.status_code == 200
    with sessionmaker(bind=test_db_engine)() as db:
        prompt = db.get(Prompt, prompt_id)
        original, edited = prompt.versions
        assert original.prompt == "E2E content"
        assert edited.prompt == prompt.prompt == "Edited"
        assert edited.semantic_version is None
        assert prompt.branches[0].current_version_id == edited.version_id
