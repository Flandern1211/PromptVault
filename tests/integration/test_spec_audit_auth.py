# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Authentication requirements the spec-vs-code audit could not confirm (#239).

Already covered elsewhere, so not repeated here:

- Account lockout after five failures, its 15-minute expiry and the reset on a
  good login (SEC-AUTH-007, AC-AUTH-012): ``tests/test_auth_security.py``
  ``TestAccountLockout`` and ``tests/test_auth_api.py::test_login_account_lockout``.
- Refresh-token reuse revokes the whole family (AC-AUTH-005):
  ``tests/test_auth_security.py::TestTokenFamilyTracking`` and
  ``tests/test_auth_api.py::test_refresh_token_reuse_detection``.
- ``MAX_SESSIONS_PER_USER``: ``tests/test_auth_security.py::TestSessionLimits``.
- Password reset gives the same answer for a known and an unknown address:
  ``tests/test_auth_api.py::test_password_reset_request_response_identical_for_known_and_unknown``.
"""

import inspect

import pytest
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from fixtures.skills.api_helpers import SkillApi
from slowapi.errors import RateLimitExceeded

from src.config.auth_config import auth_settings
from src.web.middleware import rate_limit as rl
from src.web.routers import auth_session_router

WRONG_PASSWORD = "WrongPassword123!"


@pytest.fixture
def api(api_client_context) -> SkillApi:
    return SkillApi(client=api_client_context["client"])


def _login(api: SkillApi, identifier: str, password: str = WRONG_PASSWORD):
    response = api.client.post(
        "/api/auth/login",
        json={"username_or_email": identifier, "password": password},
    )
    return response.status_code, response.json()


class TestLoginRateLimit:
    """SEC-AUTH-006 and AC-AUTH-011: login is rate limited and over-limit gets 429."""

    def test_default_budget_is_five_attempts_per_fifteen_minutes(self):
        assert auth_settings.rate_limit_login_attempts == 5
        assert auth_settings.rate_limit_login_window_seconds == 900
        assert rl.get_auth_login_limit() == "5/15minutes"

    def test_the_login_route_is_registered_with_the_limiter(self):
        # The limiter returns a function unchanged while rate limiting is
        # disabled (as in the test suite), so read the decorator from source.
        source = inspect.getsource(auth_session_router.login)
        assert "@limiter.limit(auth_login_limit)\ndef login(" in source

    def test_attempt_over_the_budget_gets_429_with_retry_after(self, monkeypatch):
        monkeypatch.setenv("DISABLE_RATE_LIMITING", "false")
        limiter = rl.create_limiter()
        app = FastAPI()
        app.state.limiter = limiter
        app.add_exception_handler(RateLimitExceeded, rl.rate_limit_exceeded_handler)

        @app.post("/api/auth/login")
        @limiter.limit(rl.auth_login_limit)
        async def login(request: Request):
            return JSONResponse(
                status_code=401, content={"detail": "Invalid credentials"}
            )

        client = TestClient(app)
        budget = auth_settings.rate_limit_login_attempts

        statuses = [client.post("/api/auth/login").status_code for _ in range(budget)]
        assert statuses == [401] * budget

        blocked = client.post("/api/auth/login")
        assert blocked.status_code == 429
        assert int(blocked.headers["Retry-After"]) > 0


class TestNoUserEnumeration:
    """SEC-AUTH-010: a caller who has not proved the password learns nothing."""

    def test_wrong_password_and_unknown_user_get_the_same_answer(self, api: SkillApi):
        api.make_user("enum-known-id", "enum_known")

        known = _login(api, "enum_known")
        unknown = _login(api, "enum_nobody")

        assert known == unknown == (401, {"detail": "Invalid credentials"})

    def test_email_and_username_are_treated_alike(self, api: SkillApi):
        api.make_user("enum-mail-id", "enum_mail")

        assert _login(api, "enum_mail") == _login(api, "enum_mail@example.com")

    @pytest.mark.xfail(
        strict=True,
        reason="#277: lockout is announced for existing accounts only",
    )
    def test_a_locked_account_answers_like_an_unknown_one(self, api: SkillApi):
        api.make_user("enum-locked-id", "enum_locked")
        for _ in range(auth_settings.max_login_attempts + 1):
            locked = _login(api, "enum_locked")

        assert locked == _login(api, "enum_nobody")

    @pytest.mark.xfail(
        strict=True,
        reason="#277: a deactivated account is announced before the password is checked",
    )
    def test_a_deactivated_account_answers_like_an_unknown_one(self, api: SkillApi):
        from src.db.models.user import User
        from src.db.session import SessionLocal

        api.make_user("enum-off-id", "enum_off")
        with SessionLocal() as session:
            session.query(User).filter_by(id="enum-off-id").update({"is_active": False})
            session.commit()

        assert _login(api, "enum_off") == _login(api, "enum_nobody")
