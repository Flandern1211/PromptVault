# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Theme preference persistence and first-paint rendering tests.

Covers the server-readable ``promptvault_theme`` cookie, the server-rendered
``dark`` class/background on auth pages, and cookie sync on login, refresh,
profile update and logout.
"""

from __future__ import annotations

import re

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request
from starlette.responses import Response

from src.web.utils.theme import apply_theme_cookie

AUTH_PAGES = (
    "/auth/login",
    "/auth/register",
    "/auth/forgot-password",
    "/auth/reset-password",
)


def _html_tag(html: str) -> str:
    match = re.search(r"<html\b[^>]*>", html)
    assert match, "rendered page has no <html> tag"
    return match.group(0)


def _register(client: TestClient, username: str = "themeuser") -> dict:
    response = client.post(
        "/api/auth/register",
        json={
            "username": username,
            "email": f"{username}@example.com",
            "password": "SecureP@ssw0rd123",
            "confirm_password": "SecureP@ssw0rd123",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


class TestAuthPageThemeRendering:
    """The auth pages must paint the saved theme without waiting for JS."""

    @pytest.mark.parametrize("route", AUTH_PAGES)
    def test_dark_cookie_renders_dark_root_before_first_paint(
        self, api_client: TestClient, route: str
    ) -> None:
        response = api_client.get(route, cookies={"promptvault_theme": "dark"})
        assert response.status_code == 200
        html = response.text
        assert 'class="dark"' in _html_tag(html)
        assert "background-color: #0b0f14" in _html_tag(html)
        assert 'name="color-scheme"' in html
        assert 'content="dark"' in html
        assert "promptvault_theme" in html
        assert "html.dark" in html
        assert "cookie" in response.headers.get("vary", "").lower()

    @pytest.mark.parametrize("route", AUTH_PAGES)
    def test_light_cookie_never_renders_dark_root(
        self, api_client: TestClient, route: str
    ) -> None:
        response = api_client.get(route, cookies={"promptvault_theme": "light"})
        assert response.status_code == 200
        html = response.text
        html_tag = _html_tag(html)
        assert "dark" not in html_tag
        assert "background-color: #f7f8fa" in html_tag
        assert 'content="light"' in html

    def test_missing_or_unknown_cookie_falls_back_to_system(
        self, api_client: TestClient
    ) -> None:
        for cookies in ({}, {"promptvault_theme": "midnight"}):
            response = api_client.get("/auth/login", cookies=cookies)
            html = response.text
            html_tag = _html_tag(html)
            assert "dark" not in html_tag
            assert "background-color" not in html_tag
            assert 'content="light dark"' in html

    def test_login_page_is_private_and_inline_bootstrap_precedes_stylesheets(
        self, api_client: TestClient
    ) -> None:
        response = api_client.get("/auth/login", cookies={"promptvault_theme": "dark"})
        cache_control = response.headers.get("cache-control", "")
        assert "private" in cache_control
        assert "no-store" in cache_control
        html = response.text
        script_index = html.index("storePromptVaultTheme")
        assert script_index < html.index('name="theme-color"')
        assert script_index < html.index("<style>")
        assert script_index < html.index("<body")


class TestThemeCookieLifecycle:
    """Account theme changes are mirrored into the long-lived theme cookie."""

    def test_login_and_profile_update_sync_theme_cookie(
        self, api_client: TestClient
    ) -> None:
        registered = _register(api_client)
        token = registered["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        login = api_client.post(
            "/api/auth/login",
            json={
                "username_or_email": "themeuser",
                "password": "SecureP@ssw0rd123",
                "remember_me": True,
            },
        )
        assert login.status_code == 200
        assert login.cookies.get("promptvault_theme") == "system"

        updated = api_client.patch(
            "/api/auth/me", headers=headers, json={"theme": "dark"}
        )
        assert updated.status_code == 200, updated.text
        assert updated.json()["theme"] == "dark"
        assert updated.cookies.get("promptvault_theme") == "dark"

        fresh_login = api_client.post(
            "/api/auth/login",
            json={
                "username_or_email": "themeuser",
                "password": "SecureP@ssw0rd123",
                "remember_me": True,
            },
        )
        assert fresh_login.status_code == 200
        assert fresh_login.cookies.get("promptvault_theme") == "dark"

    def test_logout_keeps_theme_cookie_and_login_page_stays_dark(
        self, api_client: TestClient
    ) -> None:
        registered = _register(api_client, username="logouttheme")
        token = registered["access_token"]
        headers = {"Authorization": f"Bearer {token}"}
        updated = api_client.patch(
            "/api/auth/me", headers=headers, json={"theme": "dark"}
        )
        assert updated.status_code == 200

        login = api_client.post(
            "/api/auth/login",
            json={
                "username_or_email": "logouttheme",
                "password": "SecureP@ssw0rd123",
                "remember_me": True,
            },
        )
        assert login.status_code == 200
        assert login.cookies.get("promptvault_theme") == "dark"

        logout = api_client.post(
            "/api/auth/logout",
            json={"refresh_token": login.json()["refresh_token"]},
        )
        assert logout.status_code == 200
        assert "promptvault_theme" not in (logout.headers.get("set-cookie") or "")
        assert api_client.cookies.get("promptvault_theme") == "dark"

        login_page = api_client.get("/auth/login")
        assert login_page.status_code == 200
        assert 'class="dark"' in _html_tag(login_page.text)

    def test_refresh_keeps_theme_cookie_in_sync(self, api_client: TestClient) -> None:
        registered = _register(api_client, username="refreshtheme")
        token = registered["access_token"]
        api_client.patch(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {token}"},
            json={"theme": "light"},
        )

        refreshed = api_client.post(
            "/api/auth/refresh",
            json={"refresh_token": registered["refresh_token"]},
        )
        assert refreshed.status_code == 200, refreshed.text
        assert refreshed.cookies.get("promptvault_theme") == "light"

    def test_login_cookie_secure_flag_follows_https(
        self, api_client: TestClient
    ) -> None:
        _register(api_client, username="securetheme")

        def theme_cookie_header(headers: dict[str, str] | None = None) -> str:
            response = api_client.post(
                "/api/auth/login",
                headers=headers or {},
                json={
                    "username_or_email": "securetheme",
                    "password": "SecureP@ssw0rd123",
                    "remember_me": True,
                },
            )
            assert response.status_code == 200, response.text
            matches = [
                header
                for header in response.headers.get_list("set-cookie")
                if header.startswith("promptvault_theme=")
            ]
            assert matches, "login must set the theme cookie"
            return matches[0]

        assert "secure" not in theme_cookie_header().lower()
        assert "secure" in theme_cookie_header({"X-Forwarded-Proto": "https"}).lower()


def _request(scheme: str, headers: dict[str, str] | None = None) -> Request:
    raw_headers = [
        (name.lower().encode("latin-1"), value.encode("latin-1"))
        for name, value in (headers or {}).items()
    ]
    return Request(
        {
            "type": "http",
            "scheme": scheme,
            "http_version": "1.1",
            "method": "GET",
            "path": "/",
            "raw_path": b"/",
            "query_string": b"",
            "headers": raw_headers,
            "client": ("127.0.0.1", 12345),
            "server": ("testserver", 443 if scheme == "https" else 80),
        }
    )


class TestThemeCookieSecureFlag:
    """The theme cookie is only marked Secure when the request is HTTPS."""

    @pytest.mark.parametrize(
        ("scheme", "headers", "expect_secure"),
        [
            ("http", None, False),
            ("https", None, True),
            ("http", {"X-Forwarded-Proto": "https"}, True),
            ("http", {"X-Forwarded-Proto": "https, http"}, True),
            ("https", {"X-Forwarded-Proto": "http"}, True),
        ],
    )
    def test_secure_matches_request_scheme(
        self,
        scheme: str,
        headers: dict[str, str] | None,
        expect_secure: bool,
    ) -> None:
        response = Response()
        apply_theme_cookie(response, "dark", _request(scheme, headers))
        set_cookie = response.headers["set-cookie"]
        assert "promptvault_theme=dark" in set_cookie
        assert ("; secure" in set_cookie.lower()) is expect_secure
