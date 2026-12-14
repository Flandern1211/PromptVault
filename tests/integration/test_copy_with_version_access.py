# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Who may use POST /api/prompts/{id}/copy-with-version."""

from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fixtures.skills.api_helpers import SkillApi

SECRET = "private body that must not leak"


@pytest.fixture
def api(api_client_context) -> SkillApi:
    return SkillApi(client=api_client_context["client"])


@pytest.fixture
def owner(api: SkillApi) -> dict:
    return api.make_user("copy-owner-id", "copy_owner")


@pytest.fixture
def other(api: SkillApi) -> dict:
    return api.make_user("copy-other-id", "copy_other")


def _seed(
    owner_id: str = "copy-owner-id",
    *,
    version: str | None = "1.0.0",
    legacy_public: bool = False,
) -> int:
    from src.db.models import Prompt
    from src.db.session import SessionLocal

    with SessionLocal() as session:
        prompt = Prompt(
            title="Copy target",
            prompt=SECRET,
            user_id=owner_id,
            semantic_version=version,
            legacy_public=legacy_public,
            favorite=False,
        )
        session.add(prompt)
        session.commit()
        return prompt.id


def _grant(prompt_id: int, user_id: str, permission: str) -> None:
    from src.db.models.prompt_share import PromptShare
    from src.db.session import SessionLocal

    with SessionLocal() as session:
        session.add(
            PromptShare(
                prompt_id=prompt_id,
                grantee_user_id=user_id,
                permission=permission,
                granted_by="copy-owner-id",
            )
        )
        session.commit()


def _copy(api: SkillApi, prompt_id: int, headers: dict | None = None):
    return api.client.post(
        f"/api/prompts/{prompt_id}/copy-with-version", headers=headers or {}
    )


def _token(headers: dict) -> str:
    return headers["Authorization"].removeprefix("Bearer ")


def _expired_token(headers: dict) -> str:
    """Re-sign a real token with an expiry in the past."""
    from src.config import auth_config
    from src.services.auth.jwt_service import JWTService

    service = JWTService(auth_config.auth_settings)
    claims = jwt.decode(_token(headers), options={"verify_signature": False})
    claims["exp"] = datetime.now(UTC) - timedelta(minutes=1)
    return jwt.encode(claims, service._load_private_key(), algorithm="ES256")


def _assert_hidden(response, prompt_id: int) -> None:
    """Same answer as for an id that does not exist."""
    assert response.status_code == 404
    assert response.json()["detail"] == f"Prompt with ID {prompt_id} not found"
    assert SECRET not in response.text


@pytest.mark.parametrize("version", ["1.0.0", None])
def test_anonymous_cannot_see_a_private_prompt(api, owner, version):
    prompt_id = _seed(version=version)

    _assert_hidden(_copy(api, prompt_id), prompt_id)


def test_anonymous_cannot_copy_a_legacy_public_prompt(api, owner):
    """Matches GET /api/prompts/{id}: legacy_public means signed-in users."""
    prompt_id = _seed(legacy_public=True)

    _assert_hidden(_copy(api, prompt_id), prompt_id)


@pytest.mark.parametrize("version", ["1.0.0", None])
def test_user_without_access_cannot_see_the_prompt(api, owner, other, version):
    prompt_id = _seed(version=version)

    _assert_hidden(_copy(api, prompt_id, other), prompt_id)


@pytest.mark.parametrize("permission", ["read", "edit"])
def test_share_grantee_can_copy(api, owner, other, permission):
    prompt_id = _seed()
    _grant(prompt_id, "copy-other-id", permission)

    response = _copy(api, prompt_id, other)

    assert response.status_code == 200
    assert SECRET in response.json()["content"]


def test_owner_can_copy(api, owner):
    response = _copy(api, _seed(), owner)

    assert response.status_code == 200
    assert SECRET in response.json()["content"]


def test_owner_without_a_version_label_gets_409(api, owner):
    response = _copy(api, _seed(version=None), owner)

    assert response.status_code == 409
    assert response.json()["error"] == "no_version_set"


def test_admin_can_copy(api, owner):
    admin = api.make_user("copy-admin-id", "copy_admin", role="admin")

    assert _copy(api, _seed(), admin).status_code == 200


def test_signed_in_user_can_copy_a_legacy_public_prompt(api, owner, other):
    assert _copy(api, _seed(legacy_public=True), other).status_code == 200


def test_web_client_cookie_is_accepted(api, owner):
    prompt_id = _seed()
    api.client.cookies.set("access_token", _token(owner))

    assert _copy(api, prompt_id).status_code == 200


@pytest.mark.parametrize("transport", ["header", "cookie"])
def test_expired_token_asks_the_client_to_refresh(api, owner, transport):
    prompt_id = _seed()
    token = _expired_token(owner)
    headers = {}
    if transport == "header":
        headers = {"Authorization": f"Bearer {token}"}
    else:
        api.client.cookies.set("access_token", token)

    response = _copy(api, prompt_id, headers)

    assert response.status_code == 401
    assert SECRET not in response.text


def test_auth_disabled_keeps_open_access(api, owner, monkeypatch):
    from src.web.dependencies import bypass
    from src.web.routers import prompts_crud_router, prompts_shared

    prompt_id = _seed()
    # Each module holds its own reference to the settings object.
    for module in (bypass, prompts_crud_router, prompts_shared):
        disabled = module.auth_settings.model_copy(update={"auth_enabled": False})
        monkeypatch.setattr(module, "auth_settings", disabled)

    response = _copy(api, prompt_id)

    assert response.status_code == 200
    assert SECRET in response.json()["content"]
