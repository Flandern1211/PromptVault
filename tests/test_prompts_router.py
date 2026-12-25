# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""
Characterization tests for src/web/routers/prompts.py write paths.

These lock in current black-box HTTP behavior of the direct db.add()/db.commit()
paths (create, update, delete, toggle-favorite, copy-with-version, ownership
checks) before Phase 1 moves those writes behind repository methods. The goal
is regression coverage, not new behavior.
"""

from datetime import UTC, datetime, timedelta

import pytest


@pytest.fixture
def api_client(api_client_context):
    return api_client_context["client"]


@pytest.fixture
def api_auth_headers(api_client_context) -> dict[str, str]:
    """Access token for the seeded owner user ('apiuser')."""
    from src.config import auth_config
    from src.services.auth.jwt_service import JWTService

    jwt_service = JWTService(auth_config.auth_settings)
    access_token = jwt_service.generate_access_token(
        user_id="api-test-user-id",
        family_id="api-test-family",
        username="apiuser",
        email="api@example.com",
        role="editor",
    )
    return {"Authorization": f"Bearer {access_token}"}


@pytest.fixture
def other_user_auth_headers(api_client_context) -> dict[str, str]:
    """Access token for a second, non-owner user created on the fly."""
    from src.config import auth_config
    from src.config.auth_config import auth_settings
    from src.db.models.user import User
    from src.db.models.user_session import UserSession
    from src.db.session import SessionLocal
    from src.services.auth.jwt_service import JWTService
    from src.services.auth.password_service import PasswordService

    password_service = PasswordService(auth_settings)
    password_hash = password_service.hash_password("OtherUserP@ssw0rd123")

    session = SessionLocal()
    try:
        other_user = session.query(User).filter_by(id="api-other-user-id").first()
        if not other_user:
            other_user = User(
                id="api-other-user-id",
                username="otheruser",
                email="other@example.com",
                password_hash=password_hash,
                role="editor",
                is_active=True,
                email_verified=True,
                created_at=datetime.now(UTC),
                updated_at=datetime.now(UTC),
            )
            session.add(other_user)
            session.flush()

            other_session = UserSession(
                user_id=other_user.id,
                family_id="api-other-test-family",
                refresh_token_jti="api-other-test-jti",
                ip_address="127.0.0.1",
                device_info="Test Agent",
                created_at=datetime.now(UTC),
                expires_at=datetime.now(UTC) + timedelta(days=30),
                is_revoked=False,
            )
            session.add(other_session)
            session.commit()
    finally:
        session.close()

    jwt_service = JWTService(auth_config.auth_settings)
    access_token = jwt_service.generate_access_token(
        user_id="api-other-user-id",
        family_id="api-other-test-family",
        username="otheruser",
        email="other@example.com",
        role="editor",
    )
    return {"Authorization": f"Bearer {access_token}"}


@pytest.fixture
def seeded_prompt_id(api_client):
    response = api_client.get("/api/prompts")
    assert response.status_code == 200
    prompts = response.json()["prompts"]
    for prompt_id, payload in prompts.items():
        if payload["title"] == "API Prompt 1":
            return prompt_id
    pytest.fail("Seeded prompt 'API Prompt 1' not found")


@pytest.fixture
def owned_prompt_id(api_client, api_auth_headers):
    """A prompt freshly created by the owner user, for ownership tests."""
    response = api_client.post(
        "/api/prompts",
        headers=api_auth_headers,
        data={
            "title": "Owner's Prompt",
            "prompt": "Owner content",
            "category": "Ownership",
            "tags": "",
        },
    )
    assert response.status_code == 201
    return response.json()["prompt_id"]


def test_list_and_search_return_preview_without_prompt_body(
    api_client, api_auth_headers
):
    token = "PreviewNeedle"
    body = f"{token} first line\n" + ("x" * 400)
    created = api_client.post(
        "/api/prompts",
        headers=api_auth_headers,
        data={
            "title": "Preview contract",
            "prompt": body,
            "category": "",
            "tags": "",
            "semantic_version": "1.2.3",
        },
    )
    assert created.status_code == 201
    prompt_id = str(created.json()["prompt_id"])

    for url in ("/api/prompts", f"/api/prompts/search?search={token}"):
        response = api_client.get(url, headers=api_auth_headers)
        assert response.status_code == 200
        payload = response.json()
        summary = payload["prompts"][prompt_id]
        # The body is never sent in a list; the key stays as an explicit null
        # so clients written against the old shape keep parsing (see
        # docs/agents/api.md).
        assert summary["prompt"] is None
        assert summary["preview"].startswith(token)
        assert len(summary["preview"]) <= 161
        assert summary["semantic_version"] == "1.2.3"
        assert prompt_id in payload["order"]

    detail = api_client.get(f"/api/prompts/{prompt_id}", headers=api_auth_headers)
    assert detail.status_code == 200
    assert detail.json()["prompt"] == body


class TestOwnershipEnforcement:
    """Single-prompt writes enforce visibility and ownership."""

    def test_update_by_stranger_is_hidden(
        self, api_client, other_user_auth_headers, owned_prompt_id
    ):
        response = api_client.put(
            f"/api/prompts/{owned_prompt_id}",
            headers=other_user_auth_headers,
            data={
                "title": "Hijacked",
                "prompt": "Hijacked body",
                "category": "",
                "tags": "",
                "commit_message": "hijack attempt",
            },
        )
        assert response.status_code == 404

    def test_delete_by_stranger_is_hidden(
        self, api_client, other_user_auth_headers, owned_prompt_id
    ):
        response = api_client.delete(
            f"/api/prompts/{owned_prompt_id}", headers=other_user_auth_headers
        )
        assert response.status_code == 404

    def test_toggle_favorite_by_stranger_is_hidden(
        self, api_client, other_user_auth_headers, owned_prompt_id
    ):
        response = api_client.put(
            f"/api/prompts/{owned_prompt_id}/favorite",
            headers=other_user_auth_headers,
        )
        assert response.status_code == 404

    def test_update_by_owner_succeeds(
        self, api_client, api_auth_headers, owned_prompt_id
    ):
        response = api_client.put(
            f"/api/prompts/{owned_prompt_id}",
            headers=api_auth_headers,
            data={
                "title": "Owner Edit",
                "prompt": "Edited by owner",
                "category": "",
                "tags": "",
                "commit_message": "owner edit",
            },
        )
        assert response.status_code == 200


def test_save_assigns_version_numbers_and_defaults_for_blank_notes(
    api_client, api_auth_headers
):
    prompt_fields = {"title": "Versioned prompt", "prompt": "Original content"}
    created = api_client.post(
        "/api/prompts",
        headers=api_auth_headers,
        data={**prompt_fields, "semantic_version": "2.0.0", "commit_message": ""},
    )
    assert created.status_code == 201
    prompt_id = created.json()["prompt_id"]
    prompt_url = f"/api/prompts/{prompt_id}"

    for content, note in (
        ("Updated content", "   "),
        ("Final content", "Clarified wording"),
    ):
        saved = api_client.put(
            prompt_url,
            headers=api_auth_headers,
            data={**prompt_fields, "prompt": content, "commit_message": note},
        )
        assert saved.status_code == 200

    history = api_client.get(f"{prompt_url}/versions", headers=api_auth_headers)
    assert history.status_code == 200
    versions = history.json()["versions"]
    assert [
        (version["version_number"], version["message"], version["semantic_version"])
        for version in versions
    ] == [
        (3, "Clarified wording", "2.0.0"),
        (2, "Edited", "2.0.0"),
        (1, "Created", "2.0.0"),
    ]

    listing = api_client.get("/api/prompts", headers=api_auth_headers)
    assert listing.status_code == 200
    assert listing.json()["prompts"][str(prompt_id)]["semantic_version"] == "2.0.0"


class TestSemanticVersionOnUpdate:
    """PUT semantic_version: omitted preserves, present and empty clears."""

    FIELDS = {"title": "Labelled prompt", "prompt": "Body"}

    def _create(self, api_client, api_auth_headers, version="1.2.3"):
        created = api_client.post(
            "/api/prompts",
            headers=api_auth_headers,
            data={**self.FIELDS, "semantic_version": version},
        )
        assert created.status_code == 201
        return f"/api/prompts/{created.json()['prompt_id']}"

    def _stored(self, api_client, api_auth_headers, url):
        return api_client.get(url, headers=api_auth_headers).json()["semantic_version"]

    def _history(self, api_client, api_auth_headers, url):
        versions = api_client.get(f"{url}/versions", headers=api_auth_headers).json()[
            "versions"
        ]
        return [(v["version_number"], v["semantic_version"]) for v in versions]

    def test_omitted_field_preserves_the_version(self, api_client, api_auth_headers):
        url = self._create(api_client, api_auth_headers)

        saved = api_client.put(
            url, headers=api_auth_headers, data={**self.FIELDS, "prompt": "Edited"}
        )

        assert saved.status_code == 200
        assert self._stored(api_client, api_auth_headers, url) == "1.2.3"
        assert self._history(api_client, api_auth_headers, url) == [
            (2, "1.2.3"),
            (1, "1.2.3"),
        ]

    @pytest.mark.parametrize("empty", ["", "   "])
    def test_empty_field_clears_the_version_and_history_is_untouched(
        self, api_client, api_auth_headers, empty
    ):
        url = self._create(api_client, api_auth_headers)

        saved = api_client.put(
            url,
            headers=api_auth_headers,
            data={**self.FIELDS, "semantic_version": empty},
        )

        assert saved.status_code == 200
        assert "X-Version-Downgrade" not in saved.headers
        assert self._stored(api_client, api_auth_headers, url) is None
        assert self._history(api_client, api_auth_headers, url) == [
            (2, None),
            (1, "1.2.3"),
        ]

    def test_a_cleared_version_can_be_set_again(self, api_client, api_auth_headers):
        url = self._create(api_client, api_auth_headers)
        api_client.put(
            url,
            headers=api_auth_headers,
            data={**self.FIELDS, "semantic_version": ""},
        )

        saved = api_client.put(
            url,
            headers=api_auth_headers,
            data={**self.FIELDS, "semantic_version": "0.1.0"},
        )

        assert saved.status_code == 200
        assert "X-Version-Downgrade" not in saved.headers
        assert self._stored(api_client, api_auth_headers, url) == "0.1.0"

    def test_invalid_value_is_rejected_and_keeps_the_version(
        self, api_client, api_auth_headers
    ):
        url = self._create(api_client, api_auth_headers)

        rejected = api_client.put(
            url,
            headers=api_auth_headers,
            data={**self.FIELDS, "semantic_version": "1.0"},
        )

        assert rejected.status_code == 422
        assert self._stored(api_client, api_auth_headers, url) == "1.2.3"


class TestVersionDowngradeHeader:
    """update_prompt's X-Version-Downgrade response header behavior."""

    def test_version_upgrade_no_header(
        self, api_client, api_auth_headers, owned_prompt_id
    ):
        api_client.put(
            f"/api/prompts/{owned_prompt_id}",
            headers=api_auth_headers,
            data={
                "title": "v1",
                "prompt": "body",
                "category": "",
                "tags": "",
                "commit_message": "set v1",
                "semantic_version": "1.0.0",
            },
        )
        response = api_client.put(
            f"/api/prompts/{owned_prompt_id}",
            headers=api_auth_headers,
            data={
                "title": "v2",
                "prompt": "body",
                "category": "",
                "tags": "",
                "commit_message": "bump to v2",
                "semantic_version": "2.0.0",
            },
        )
        assert response.status_code == 200
        assert "X-Version-Downgrade" not in response.headers

    def test_version_downgrade_sets_header(
        self, api_client, api_auth_headers, owned_prompt_id
    ):
        api_client.put(
            f"/api/prompts/{owned_prompt_id}",
            headers=api_auth_headers,
            data={
                "title": "v2",
                "prompt": "body",
                "category": "",
                "tags": "",
                "commit_message": "set v2",
                "semantic_version": "2.0.0",
            },
        )
        response = api_client.put(
            f"/api/prompts/{owned_prompt_id}",
            headers=api_auth_headers,
            data={
                "title": "v1",
                "prompt": "body",
                "category": "",
                "tags": "",
                "commit_message": "downgrade to v1",
                "semantic_version": "1.0.0",
            },
        )
        assert response.status_code == 200
        assert response.headers.get("X-Version-Downgrade") == "true"


class TestCopyPromptWithVersion:
    """/api/prompts/{id}/copy-with-version — zero prior coverage."""

    def test_copy_with_version_success(
        self, api_client, api_auth_headers, owned_prompt_id
    ):
        api_client.put(
            f"/api/prompts/{owned_prompt_id}",
            headers=api_auth_headers,
            data={
                "title": "Versioned",
                "prompt": "Body to copy",
                "category": "",
                "tags": "",
                "commit_message": "set version",
                "semantic_version": "1.2.3",
            },
        )

        response = api_client.post(
            f"/api/prompts/{owned_prompt_id}/copy-with-version",
            headers=api_auth_headers,
        )
        assert response.status_code == 200
        data = response.json()
        assert data["semantic_version"] == "1.2.3"
        assert "Body to copy" in data["content"]
        assert "prompt-version: 1.2.3" in data["content"]

    def test_copy_with_version_no_version_set(
        self, api_client, api_auth_headers, owned_prompt_id
    ):
        response = api_client.post(
            f"/api/prompts/{owned_prompt_id}/copy-with-version",
            headers=api_auth_headers,
        )
        assert response.status_code == 409
        assert response.json()["error"] == "no_version_set"

    def test_copy_with_version_not_found(self, api_client, api_auth_headers):
        response = api_client.post(
            "/api/prompts/999999/copy-with-version",
            headers=api_auth_headers,
        )
        assert response.status_code == 404

    def test_copy_with_version_unauthenticated_hidden(
        self, api_client, api_auth_headers, owned_prompt_id
    ):
        """An anonymous caller cannot copy a private prompt."""
        api_client.put(
            f"/api/prompts/{owned_prompt_id}",
            headers=api_auth_headers,
            data={
                "title": "Versioned",
                "prompt": "Body to copy",
                "category": "",
                "tags": "",
                "commit_message": "set version",
                "semantic_version": "1.0.0",
            },
        )
        response = api_client.post(f"/api/prompts/{owned_prompt_id}/copy-with-version")
        assert response.status_code == 404


class TestCreatePromptAnonymous:
    """With authentication enabled, creating a prompt requires signing in."""

    def test_create_prompt_without_auth_is_refused(self, api_client):
        response = api_client.post(
            "/api/prompts",
            data={
                "title": "Anonymous Prompt",
                "prompt": "No auth",
                "category": "",
                "tags": "",
            },
        )
        assert response.status_code == 401


@pytest.mark.parametrize(
    "path",
    ["/search?search=API&ranked=false", "", "/{id}", "/{id}/versions"],
    ids=["search", "list", "single", "versions"],
)
def test_prompt_reads_resume_after_access_token_expires(
    api_client, owned_prompt_id, path
):
    from src.config import auth_config
    from src.services.auth.jwt_service import JWTService

    url = "/api/prompts" + path.format(id=owned_prompt_id)
    if path.endswith("/versions"):
        assert api_client.get(url).status_code == 404

    login = api_client.post(
        "/api/auth/login",
        json={"username_or_email": "apiuser", "password": "ApiUserP@ssw0rd123"},
    )
    assert login.status_code == 200

    initial_response = api_client.get(url)
    assert initial_response.status_code == 200
    initial_body = initial_response.json()
    if "prompts" in initial_body:
        assert initial_body["prompts"]
    if "versions" in initial_body:
        assert initial_body["versions"]

    expired_config = auth_config.auth_settings.model_copy(
        update={"jwt_access_token_expire_seconds": -60}
    )
    expired_token = JWTService(expired_config).generate_access_token(
        user_id="api-test-user-id",
        family_id="api-test-family",
        username="apiuser",
        email="api@example.com",
        role="editor",
    )
    api_client.cookies.set(
        "access_token", expired_token, domain="testserver.local", path="/"
    )

    response = api_client.get(url)
    assert (
        response.status_code == 401
    ), f"Expected an authentication challenge, got HTTP {response.status_code}"

    refresh = api_client.post(
        "/api/auth/refresh", json={"refresh_token": login.json()["refresh_token"]}
    )
    assert refresh.status_code == 200
    response = api_client.get(url)
    assert response.status_code == 200
    assert response.json() == initial_body


@pytest.mark.parametrize(
    "path",
    [
        "/prompts/{id}/versions/compare?v1=missing&v2=missing",
        "/prompts/{id}/versions/missing",
        "/skills/0",
        "/skills/0/files/content?path=SKILL.md",
        "/skills/0/files/raw?path=SKILL.md",
        "/skills/0/download",
    ],
)
def test_optional_reads_challenge_invalid_credentials(
    api_client, owned_prompt_id, path
):
    url = "/api" + path.format(id=owned_prompt_id)
    assert api_client.get(url).status_code == 404

    response = api_client.get(url, headers={"Authorization": "Bearer invalid"})
    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"] == 'Bearer error="invalid_token"'
