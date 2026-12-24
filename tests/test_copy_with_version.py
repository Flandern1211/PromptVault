# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Unit tests for POST /api/prompts/{id}/copy-with-version endpoint."""

from datetime import UTC, datetime

import pytest
from sqlalchemy.orm import sessionmaker

from src.db.models.prompt import Prompt
from src.db.models.prompt_version import PromptVersion


def _insert_prompt(engine, semantic_version=None, content="Hello world") -> int:
    """Insert a minimal prompt directly into the test DB; return its ID."""
    TestSession = sessionmaker(bind=engine)
    session = TestSession()
    try:
        prompt = Prompt(
            title="Test Prompt",
            prompt=content,
            note="",
            favorite=False,
            semantic_version=semantic_version,
            user_id="api-test-user-id",
            created_at=datetime.now(UTC),
        )
        session.add(prompt)
        session.flush()

        version = PromptVersion(
            prompt_id=prompt.id,
            version_id=f"cv-test-{prompt.id}",
            version_number=1,
            title=prompt.title,
            prompt=prompt.prompt,
            note=prompt.note,
            tags=[],
            favorite=prompt.favorite,
            semantic_version=semantic_version,
            author="test",
            message="Initial commit",
            created_at=datetime.now(UTC),
        )
        session.add(version)
        session.commit()
        return prompt.id
    finally:
        session.close()


@pytest.fixture
def client(api_client_context):
    """TestClient signed in as the owner of the inserted prompts."""
    from src.config import auth_config
    from src.services.auth.jwt_service import JWTService

    token = JWTService(auth_config.auth_settings).generate_access_token(
        user_id="api-test-user-id",
        family_id="api-test-family",
        username="apiuser",
        email="api@example.com",
        role="editor",
    )
    test_client = api_client_context["client"]
    test_client.headers["Authorization"] = f"Bearer {token}"
    return test_client


class TestCopyWithVersionEndpoint:
    def test_200_with_version(self, client, test_db_engine):
        prompt_id = _insert_prompt(test_db_engine, semantic_version="1.1.0")

        response = client.post(f"/api/prompts/{prompt_id}/copy-with-version")
        assert response.status_code == 200

        data = response.json()
        assert data["semantic_version"] == "1.1.0"
        assert "Hello world" in data["content"]
        assert "<!-- prompt-version: 1.1.0" in data["content"]
        assert "This line is metadata" in data["content"]

    def test_409_without_version(self, client, test_db_engine):
        prompt_id = _insert_prompt(test_db_engine, semantic_version=None)

        response = client.post(f"/api/prompts/{prompt_id}/copy-with-version")
        assert response.status_code == 409

        data = response.json()
        assert data["error"] == "no_version_set"
        assert "semantic version" in data["message"].lower()

    def test_404_unknown_prompt(self, client):
        response = client.post("/api/prompts/999999/copy-with-version")
        assert response.status_code == 404

    def test_metadata_format(self, client, test_db_engine):
        prompt_id = _insert_prompt(test_db_engine, semantic_version="2.0.1")

        response = client.post(f"/api/prompts/{prompt_id}/copy-with-version")
        assert response.status_code == 200

        content = response.json()["content"]
        lines = content.split("\n")
        last_line = lines[-1]
        assert last_line.startswith("<!-- prompt-version: 2.0.1 |")
        assert last_line.endswith("-->")

    def test_frontmatter_prompt_is_stamped_and_not_modified(
        self, client, test_db_engine
    ):
        content = "---\nname: a\ndescription: b\n---\nHello {{who}}"
        prompt_id = _insert_prompt(
            test_db_engine, semantic_version="1.1.4", content=content
        )

        response = client.post(f"/api/prompts/{prompt_id}/copy-with-version")
        assert response.status_code == 200
        assert response.json() == {
            "content": (
                "---\nname: a\ndescription: b\n"
                'metadata:\n  version: "1.1.4"\n---\nHello {{who}}'
            ),
            "semantic_version": "1.1.4",
        }

        with sessionmaker(bind=test_db_engine)() as session:
            assert session.get(Prompt, prompt_id).prompt == content
