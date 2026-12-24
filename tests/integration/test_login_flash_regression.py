# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Regression tests: signed-in page loads must not flash the login page.

The access token lives 15 minutes while the refresh session lasts days. Page
routes used to accept only the access-token cookie, so reloading after expiry
redirected through /auth/login (shown on screen) before the client refreshed
and returned. These tests pin first-paint behavior for direct visits, reloads,
deep links and protected pages, plus the signed-out and revoked-session cases.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import jwt
import pytest
from fastapi.testclient import TestClient

from src.config import auth_config
from src.services.auth.jwt_service import JWTService
from tests.integration.test_shell_markup import Node, parse


def _expired_access_token(access_token: str) -> str:
    """Re-sign a real access token with an expiry in the past."""
    service = JWTService(auth_config.auth_settings)
    claims = jwt.decode(access_token, options={"verify_signature": False})
    claims["exp"] = datetime.now(UTC) - timedelta(minutes=1)
    return jwt.encode(claims, service._load_private_key(), algorithm="ES256")


def _main(html: str) -> Node:
    root = parse(html)
    mains = [n for n in root.find_all("main") if n.get("id") == "main-content"]
    assert len(mains) == 1
    return mains[0]


def _sign_in(skill_api, role: str = "admin") -> dict[str, str]:
    """Create and sign in a user with real cookies (access + refresh)."""
    skill_api.make_user("flash-user-id", "flash_user", role=role)
    response = skill_api.client.post(
        "/api/auth/login",
        json={
            "username_or_email": "flash_user",
            "password": "SeedUserP@ssw0rd123",
        },
    )
    assert response.status_code == 200, response.text
    data = response.json()
    return {
        "access_token": data["access_token"],
        "refresh_token": data["refresh_token"],
        "Authorization": f"Bearer {data['access_token']}",
    }


def _set_cookie(client: TestClient, name: str, value: str, path: str = "/") -> None:
    client.cookies.set(name, value, domain="testserver.local", path=path)


def _expire_access_token(client: TestClient, tokens: dict[str, str]) -> None:
    """Leave the session's refresh cookie valid but expire the access cookie."""
    _set_cookie(client, "access_token", _expired_access_token(tokens["access_token"]))


@pytest.fixture
def signed_in(skill_api):
    tokens = _sign_in(skill_api, role="admin")
    return {"client": skill_api.client, "tokens": tokens}


class TestExpiredAccessTokenWithLiveRefreshSession:
    """Reloading any signed-in page renders it directly, never the login form."""

    @pytest.mark.parametrize(
        "path,view",
        [
            ("/", "library"),
            ("/favorites", "favorites"),
            ("/shared", "shared"),
            ("/skills", "skills"),
        ],
    )
    def test_library_view_renders_without_login_redirect(self, signed_in, path, view):
        client: TestClient = signed_in["client"]
        _expire_access_token(client, signed_in["tokens"])

        # Twice: a direct visit and a reload of the same page.
        for _ in range(2):
            response = client.get(path, follow_redirects=False)

            assert response.status_code == 200
            assert "location" not in response.headers
            assert 'id="login-form"' not in response.text
            assert _main(response.text).get("data-library-view") == view

    @pytest.mark.parametrize(
        "path,view",
        [
            ("/prompts/42", "library"),
            ("/favorites/prompts/42", "favorites"),
            ("/shared/prompts/42", "shared"),
        ],
    )
    def test_deep_link_renders_with_the_selected_reference(self, signed_in, path, view):
        client: TestClient = signed_in["client"]
        _expire_access_token(client, signed_in["tokens"])

        response = client.get(path, follow_redirects=False)

        assert response.status_code == 200
        assert 'id="login-form"' not in response.text
        main = _main(response.text)
        assert main.get("data-library-view") == view
        assert main.get("data-selected-ref") == "42"

    @pytest.mark.parametrize(
        "path",
        [
            "/auth/profile",
            "/profile",
            "/manage-tags",
            "/manage-categories",
            "/admin/users",
            "/admin/sessions",
        ],
    )
    def test_protected_pages_render_directly(self, signed_in, path):
        client: TestClient = signed_in["client"]
        _expire_access_token(client, signed_in["tokens"])

        response = client.get(path, follow_redirects=False)

        assert response.status_code == 200
        assert 'id="login-form"' not in response.text

    def test_login_page_redirects_to_next_without_serving_the_form(self, signed_in):
        client: TestClient = signed_in["client"]
        _expire_access_token(client, signed_in["tokens"])

        response = client.get(
            "/auth/login", params={"next": "/prompts/42"}, follow_redirects=False
        )

        assert response.status_code == 302
        assert response.headers["location"] == "/prompts/42"
        assert 'id="login-form"' not in response.text


class TestSignedOutAndRevokedSessions:
    """Only a live session gets the direct page; everyone else still signs in."""

    @pytest.mark.parametrize(
        "path,expected_location",
        [
            ("/", "/auth/login"),
            ("/prompts/42", "/auth/login?next=%2Fprompts%2F42"),
            (
                "/favorites/prompts/42",
                "/auth/login?next=%2Ffavorites%2Fprompts%2F42",
            ),
        ],
    )
    def test_signed_out_visitors_are_still_redirected_to_login(
        self, skill_api, path, expected_location
    ):
        skill_api.client.cookies.clear()

        response = skill_api.client.get(path, follow_redirects=False)

        assert response.status_code == 302
        assert response.headers["location"] == expected_location
        assert "no-store" in response.headers["cache-control"]

    def test_signed_out_login_page_still_renders_the_form(self, skill_api):
        skill_api.client.cookies.clear()

        response = skill_api.client.get("/auth/login", follow_redirects=False)

        assert response.status_code == 200
        assert 'id="login-form"' in response.text

    @pytest.mark.parametrize("refresh_value", [None, "not-a-valid-refresh-token"])
    def test_expired_access_without_live_refresh_still_redirects(
        self, signed_in, refresh_value
    ):
        client: TestClient = signed_in["client"]
        _expire_access_token(client, signed_in["tokens"])
        if refresh_value is None:
            client.cookies.delete("refresh_token")
        else:
            _set_cookie(client, "refresh_token", refresh_value)

        response = client.get("/", follow_redirects=False)

        assert response.status_code == 302
        assert response.headers["location"] == "/auth/login"

    def test_revoked_refresh_session_still_redirects(self, signed_in):
        client: TestClient = signed_in["client"]
        tokens = signed_in["tokens"]
        logout = client.post(
            "/api/auth/logout",
            headers={"Authorization": tokens["Authorization"]},
            json={"refresh_token": tokens["refresh_token"]},
        )
        assert logout.status_code == 200, logout.text
        _set_cookie(
            client, "access_token", _expired_access_token(tokens["access_token"])
        )
        _set_cookie(client, "refresh_token", tokens["refresh_token"])

        response = client.get("/", follow_redirects=False)

        assert response.status_code == 302
        assert response.headers["location"] == "/auth/login"

    def test_rotated_out_refresh_token_is_not_accepted(self, signed_in):
        client: TestClient = signed_in["client"]
        tokens = signed_in["tokens"]
        refreshed = client.post(
            "/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]}
        )
        assert refreshed.status_code == 200, refreshed.text
        assert refreshed.json()["refresh_token"] != tokens["refresh_token"]
        # Replay the old refresh cookie alongside an expired access token.
        _set_cookie(
            client, "access_token", _expired_access_token(tokens["access_token"])
        )
        _set_cookie(client, "refresh_token", tokens["refresh_token"])

        response = client.get("/", follow_redirects=False)

        assert response.status_code == 302
        assert response.headers["location"] == "/auth/login"


class TestRefreshCookieScope:
    """The refresh cookie is shared with page routes, not just /api/auth."""

    def test_login_sets_refresh_cookie_on_root_path(self, skill_api):
        skill_api.make_user("flash-cookie-id", "flash_cookie", role="viewer")
        response = skill_api.client.post(
            "/api/auth/login",
            json={
                "username_or_email": "flash_cookie",
                "password": "SeedUserP@ssw0rd123",
            },
        )
        assert response.status_code == 200, response.text

        refresh_headers = [
            header
            for header in response.headers.get_list("set-cookie")
            if header.startswith("refresh_token=")
        ]
        assert any(
            "Path=/" in header and "Max-Age=0" not in header
            for header in refresh_headers
        ), refresh_headers
        # Pre-existing cookies scoped to the old path are cleared so the two
        # do not shadow each other on /api/auth requests.
        assert any(
            "Path=/api/auth" in header and "Max-Age=0" in header
            for header in refresh_headers
        ), refresh_headers
