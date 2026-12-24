# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Tests for optional (facultative) authentication via ``AUTH_ENABLED``.

These tests cover two concerns:

1. **Configuration** (always run): the ``auth_enabled`` field defaults to
   ``True`` and rejects invalid values with a ``ValidationError``.

2. **Anonymous mode** (only run when ``AUTH_ENABLED=false``): the auth/admin
   API routes are unmounted (404), data endpoints are publicly accessible, the
   home route serves the app without redirecting, and a startup warning is
   emitted.

To exercise the anonymous-mode tests run::

    AUTH_ENABLED=false pytest tests/test_auth_optional.py --no-cov
"""

import logging
from contextlib import nullcontext
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from src.config.auth_config import AuthConfig, auth_settings


@pytest.mark.parametrize(
    ("auth_enabled", "has_user", "warns"),
    [(True, True, False), (False, False, False), (False, True, True)],
)
def test_anonymous_database_startup_warning(
    monkeypatch, test_db_session, auth_enabled, has_user, warns
):
    from src.db.models.user import User
    from src.db.repositories.user_repository import UserRepository
    from src.web import startup

    UserRepository(test_db_session).get_or_create_default_user()
    if has_user:
        test_db_session.add(
            User(
                username="inactive",
                email="inactive@example.com",
                password_hash="unused",
                role="viewer",
                is_active=False,
            )
        )
        test_db_session.flush()

    session_factory = Mock(return_value=nullcontext(test_db_session))
    logger = Mock()
    monkeypatch.setattr(startup, "SessionLocal", session_factory)
    monkeypatch.setattr(startup, "logger", logger)
    monkeypatch.setattr(startup, "auth_settings", AuthConfig(auth_enabled=auth_enabled))

    startup._warn_if_anonymous_database_has_users()

    assert session_factory.call_count == int(not auth_enabled)
    assert logger.warning.call_count == int(warns)
    if warns:
        assert "Private prompts and backups" in logger.warning.call_args.args[0]


# ---------------------------------------------------------------------------
# Configuration tests (run in every environment)
# ---------------------------------------------------------------------------


def test_default_auth_enabled_is_true(monkeypatch):
    """``auth_enabled`` must default to ``True`` (backward compatible)."""
    monkeypatch.delenv("AUTH_ENABLED", raising=False)
    # Pass _env_file=None to prevent .env from overriding the field default.
    config = AuthConfig(_env_file=None)
    assert config.auth_enabled is True


def test_auth_enabled_accepts_false(monkeypatch):
    """``AUTH_ENABLED=false`` is parsed correctly."""
    monkeypatch.setenv("AUTH_ENABLED", "false")
    config = AuthConfig()
    assert config.auth_enabled is False


def test_invalid_auth_enabled_raises_validation_error(monkeypatch):
    """An unparseable ``AUTH_ENABLED`` value prevents startup."""
    monkeypatch.setenv("AUTH_ENABLED", "not-a-bool")
    with pytest.raises(ValidationError):
        AuthConfig()


# ---------------------------------------------------------------------------
# Anonymous-mode tests (skipped unless AUTH_ENABLED=false)
# ---------------------------------------------------------------------------

anonymous_only = pytest.mark.skipif(
    auth_settings.auth_enabled,
    reason="Requires AUTH_ENABLED=false (anonymous mode)",
)


@anonymous_only
class TestAnonymousMode:
    """Behavioral tests that only apply when authentication is disabled."""

    def test_prompts_accessible_without_credentials(self, api_client: TestClient):
        """``GET /api/prompts`` returns 200 with no credentials."""
        response = api_client.get("/api/prompts")
        assert response.status_code == 200

    def test_create_prompt_without_credentials(self, api_client: TestClient):
        """``POST /api/prompts`` succeeds with no credentials (anonymous mode)."""
        response = api_client.post(
            "/api/prompts",
            data={"title": "Anon prompt", "prompt": "Do the thing"},
        )
        assert response.status_code == 201
        assert response.json()["success"] is True

    def test_update_prompt_without_credentials(self, api_client: TestClient):
        """``PUT /api/prompts/{id}`` succeeds with no credentials (anonymous mode).

        Regression test: mutation endpoints must fall back to the shared
        system user instead of 401ing when AUTH_ENABLED=false, per
        constitution principle III (destructive endpoints stay guarded by
        configuration, not by disabling writes outright).
        """
        create_response = api_client.post(
            "/api/prompts",
            data={"title": "Original", "prompt": "Original content"},
        )
        assert create_response.status_code == 201
        prompt_id = create_response.json()["prompt_id"]

        update_response = api_client.put(
            f"/api/prompts/{prompt_id}",
            data={"title": "Updated", "prompt": "Updated content"},
        )
        assert update_response.status_code == 200
        assert update_response.json()["success"] is True

    def test_toggle_favorite_without_credentials(self, api_client: TestClient):
        """``PUT /api/prompts/{id}/favorite`` succeeds with no credentials."""
        create_response = api_client.post(
            "/api/prompts",
            data={"title": "Fav me", "prompt": "Content"},
        )
        prompt_id = create_response.json()["prompt_id"]

        response = api_client.put(f"/api/prompts/{prompt_id}/favorite")
        assert response.status_code == 200
        assert response.json()["favorite"] is True

    def test_delete_prompt_without_credentials(self, api_client: TestClient):
        """``DELETE /api/prompts/{id}`` succeeds with no credentials."""
        create_response = api_client.post(
            "/api/prompts",
            data={"title": "Delete me", "prompt": "Content"},
        )
        prompt_id = create_response.json()["prompt_id"]

        response = api_client.delete(f"/api/prompts/{prompt_id}")
        assert response.status_code == 200
        assert response.json()["success"] is True

        get_response = api_client.get(f"/api/prompts/{prompt_id}")
        assert get_response.status_code == 404

    def test_favorites_filter_without_credentials(self, api_client: TestClient):
        """``GET /api/prompts/search?favorites=true`` succeeds with no
        credentials (anonymous mode).

        Regression test: the favorites filter previously 401'd unconditionally
        whenever no user was authenticated, even with AUTH_ENABLED=false,
        which broke the favorites checkbox in anonymous-mode deployments and
        sent the client into apiFetch's login-redirect flow.
        """
        response = api_client.get(
            "/api/prompts/search",
            params={"favorites": True, "page": 1, "limit": 25},
        )
        assert response.status_code == 200

    def test_auth_login_returns_404_when_disabled(self, api_client: TestClient):
        """``POST /api/auth/login`` is unmounted (404) in anonymous mode."""
        response = api_client.post(
            "/api/auth/login",
            json={"username": "someone", "password": "whatever"},
        )
        assert response.status_code == 404

    def test_admin_users_returns_404_when_disabled(self, api_client: TestClient):
        """``GET /api/admin/users`` is unmounted (404) in anonymous mode."""
        response = api_client.get("/api/admin/users")
        assert response.status_code == 404

    def test_share_grant_returns_404_when_disabled(self, api_client: TestClient):
        """``POST /api/prompts/{id}/shares`` is unmounted (404) in anonymous mode."""
        response = api_client.post(
            "/api/prompts/1/shares",
            json={"identifier": "anyone", "permission": "read"},
        )
        assert response.status_code == 404

    def test_users_search_returns_404_when_disabled(self, api_client: TestClient):
        """``GET /api/users/search`` is unmounted (404) in anonymous mode."""
        response = api_client.get("/api/users/search", params={"q": "al"})
        assert response.status_code == 404

    def test_home_serves_app_without_redirect(self, api_client: TestClient):
        """``GET /`` serves the app (200) instead of redirecting to login."""
        response = api_client.get("/", follow_redirects=False)
        assert response.status_code == 200

    def test_startup_warning_logged(self, caplog):
        """A WARNING is emitted when authentication is disabled."""
        from src.web.routing_setup import _warn_if_auth_disabled

        # The "promptvault" logger has propagate=False, so attach caplog's
        # handler directly to it instead of relying on root propagation.
        pv_logger = logging.getLogger("promptvault")
        pv_logger.addHandler(caplog.handler)
        try:
            with caplog.at_level(logging.WARNING, logger="promptvault"):
                _warn_if_auth_disabled()
        finally:
            pv_logger.removeHandler(caplog.handler)

        assert any("AUTH_ENABLED=false" in record.message for record in caplog.records)


# ---------------------------------------------------------------------------
# Enabled-mode sanity checks (skipped when AUTH_ENABLED=false)
# ---------------------------------------------------------------------------

enabled_only = pytest.mark.skipif(
    not auth_settings.auth_enabled,
    reason="Requires AUTH_ENABLED=true (default)",
)


@enabled_only
class TestEnabledModeSmoke:
    """Quick backward-compatibility checks for the default (auth enabled) mode."""

    def test_prompts_still_accessible(self, api_client: TestClient):
        """``GET /api/prompts`` remains public (200) when auth is enabled."""
        response = api_client.get("/api/prompts")
        assert response.status_code == 200

    def test_auth_routes_mounted(self, api_client: TestClient):
        """Auth endpoints are mounted (not 404) when auth is enabled."""
        # A GET on the login endpoint returns 405 (method not allowed) when
        # mounted, but 404 when unmounted.
        response = api_client.get("/api/auth/login")
        assert response.status_code != 404
