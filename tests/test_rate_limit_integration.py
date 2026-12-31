# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Integration tests for the general-API rate-limiting taxonomy.

These exercise the pieces added when rate limiting was extended beyond auth:

- per-user keying (JWT ``sub`` from header/cookie, falling back to IP),
- the four config-driven limit buckets and their env-var overrides,
- ``429`` responses carrying ``Retry-After`` + ``X-RateLimit-*`` headers,
- audit-logging of threshold breaches (metadata only, no bodies),
- exemption of undecorated routes (health/read).

The application wires rate limits at *decoration* time (the ``DynamicLimiter``
returns the function unchanged when disabled), and the test suite imports the
app with rate limiting disabled. To get deterministic, fast coverage we build a
small self-contained FastAPI app here with a *real* limiter and memory storage,
mirroring the production wiring (``app.state.limiter`` + the exception handler),
and drive it with real JWTs minted by ``JWTService``.
"""

import pytest
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from slowapi.errors import RateLimitExceeded

from src.services.auth.jwt_service import JWTService
from src.web.middleware import rate_limit as rl


class _SettingsOverride:
    """Delegates to the real settings but overrides the write budget.

    ``auth_settings`` is a frozen pydantic model, so we wrap the module-level
    reference the builders (and the JWT key function) read from, overriding only
    the write-bucket fields. All other attributes — including the JWT signing
    keys used by ``get_rate_limit_key`` — pass through to the real settings.
    This mirrors the per-field env-var override available in production.
    """

    def __init__(self, base, attempts: int, window_seconds: int):
        self._base = base
        self.rate_limit_write_attempts = attempts
        self.rate_limit_write_window_seconds = window_seconds

    def __getattr__(self, name):
        return getattr(self._base, name)


def _override_write_budget(monkeypatch, attempts: int, window_seconds: int = 60):
    """Override the write-bucket budget the limit builders read from."""
    override = _SettingsOverride(rl.auth_settings, attempts, window_seconds)
    monkeypatch.setattr(rl, "auth_settings", override)


def _auth_headers(user_id: str, username: str) -> dict[str, str]:
    """Mint a real Bearer token for the given user."""
    from src.config import auth_config

    jwt_service = JWTService(auth_config.auth_settings)
    token = jwt_service.generate_access_token(
        user_id=user_id,
        username=username,
        email=f"{username}@example.com",
        role="editor",
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def enable_rate_limiting(monkeypatch):
    """Force rate limiting ON regardless of ENVIRONMENT for the test body."""
    monkeypatch.setenv("DISABLE_RATE_LIMITING", "false")
    yield


def _build_app(limit_callable) -> FastAPI:
    """Build a self-contained app with a real limiter and one write endpoint."""
    limiter = rl.create_limiter()
    app = FastAPI()
    app.state.limiter = limiter
    app.add_exception_handler(RateLimitExceeded, rl.rate_limit_exceeded_handler)

    @app.post("/api/thing")
    @limiter.limit(limit_callable)
    async def create_thing(request: Request):
        return JSONResponse(content={"ok": True})

    @app.get("/api/health")
    async def health(request: Request):
        return JSONResponse(content={"status": "ok"})

    return app


class TestPerUserIsolation:
    """A throttled user must not affect a different user's budget."""

    def test_users_have_independent_budgets(self, enable_rate_limiting, monkeypatch):
        # Tiny write budget: 2 per minute.
        _override_write_budget(monkeypatch, attempts=2)
        app = _build_app(rl.write_limit)
        client = TestClient(app)

        user_a = _auth_headers("user-a", "usera")
        user_b = _auth_headers("user-b", "userb")

        # User A exhausts the budget.
        assert client.post("/api/thing", headers=user_a).status_code == 200
        assert client.post("/api/thing", headers=user_a).status_code == 200
        assert client.post("/api/thing", headers=user_a).status_code == 429

        # User B, keyed by a different JWT sub, is unaffected.
        assert client.post("/api/thing", headers=user_b).status_code == 200
        assert client.post("/api/thing", headers=user_b).status_code == 200
        assert client.post("/api/thing", headers=user_b).status_code == 429


class TestRateLimitHeaders:
    """A 429 must carry Retry-After and the X-RateLimit-* headers."""

    def test_429_headers_present(self, enable_rate_limiting, monkeypatch):
        _override_write_budget(monkeypatch, attempts=1)
        app = _build_app(rl.write_limit)
        client = TestClient(app)
        headers = _auth_headers("user-h", "userh")

        assert client.post("/api/thing", headers=headers).status_code == 200
        resp = client.post("/api/thing", headers=headers)
        assert resp.status_code == 429
        assert "Retry-After" in resp.headers
        assert "X-RateLimit-Limit" in resp.headers
        assert "X-RateLimit-Remaining" in resp.headers
        assert "X-RateLimit-Reset" in resp.headers
        # The limit header must be a clean numeric value, not a repr of the
        # slowapi Limit wrapper object.
        assert resp.headers["X-RateLimit-Limit"] == "1"
        assert "object at 0x" not in resp.headers["X-RateLimit-Limit"]
        assert resp.headers["X-RateLimit-Remaining"] == "0"
        # Retry-After and the body reflect the 1/minute bucket window.
        assert resp.headers["Retry-After"] == "60"
        body = resp.json()
        assert (
            body["error"] == "Too many requests. Please slow down and try again later."
        )
        assert body["detail"] == body["error"]
        assert body["details"]["retry_after_seconds"] == 60


class TestEnvVarOverrides:
    """The bucket budgets must honor env-var / settings overrides."""

    def test_write_limit_override_changes_threshold(
        self, enable_rate_limiting, monkeypatch
    ):
        # Override to 3/minute and assert the endpoint throttles at 3.
        _override_write_budget(monkeypatch, attempts=3)
        assert rl.write_limit() == "3/minute"

        app = _build_app(rl.write_limit)
        client = TestClient(app)
        headers = _auth_headers("user-o", "usero")

        for _ in range(3):
            assert client.post("/api/thing", headers=headers).status_code == 200
        assert client.post("/api/thing", headers=headers).status_code == 429


class TestExemptRoutes:
    """Undecorated routes (health/read) must never be throttled."""

    def test_health_never_throttled(self, enable_rate_limiting, monkeypatch):
        _override_write_budget(monkeypatch, attempts=1)
        app = _build_app(rl.write_limit)
        client = TestClient(app)

        # Far more requests than any write budget — all succeed.
        for _ in range(10):
            assert client.get("/api/health").status_code == 200


class TestAuditOnBreach:
    """A breach must emit a rate_limit.exceeded audit event, no bodies."""

    def test_breach_is_audit_logged(self, enable_rate_limiting, monkeypatch):
        _override_write_budget(monkeypatch, attempts=1)
        recorded = []

        def _capture(**kwargs):
            recorded.append(kwargs)

        monkeypatch.setattr(
            "src.services.logging_service.logging_service.log_audit_event",
            _capture,
        )

        app = _build_app(rl.write_limit)
        client = TestClient(app)
        headers = _auth_headers("user-audit", "useraudit")

        assert client.post("/api/thing", headers=headers).status_code == 200
        assert client.post("/api/thing", headers=headers).status_code == 429

        breaches = [r for r in recorded if r.get("action") == "rate_limit.exceeded"]
        assert breaches, "expected a rate_limit.exceeded audit event"
        entry = breaches[0]
        assert entry["resource_type"] == "rate_limit"
        assert entry["resource_id"] == "user:user-audit"
        assert entry["endpoint"] == "/api/thing"
        assert entry["method"] == "POST"
        # No prompt/note bodies leak into the audit payload.
        assert "prompt" not in entry
        assert "body" not in entry


class TestKeyFunctionJwtDecode:
    """get_rate_limit_key must resolve the JWT sub statelessly."""

    def test_key_uses_jwt_sub_from_header(self):
        from starlette.requests import Request as StarletteRequest

        headers = _auth_headers("sub-xyz", "subuser")
        scope = {
            "type": "http",
            "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()],
            "state": {},
            "client": ("127.0.0.1", 0),
        }
        request = StarletteRequest(scope)
        assert rl.get_rate_limit_key(request) == "user:sub-xyz"

    def test_key_falls_back_to_ip_without_token(self):
        from starlette.requests import Request as StarletteRequest

        scope = {
            "type": "http",
            "headers": [],
            "state": {},
            "client": ("203.0.113.7", 0),
        }
        request = StarletteRequest(scope)
        assert rl.get_rate_limit_key(request) == "ip:203.0.113.7"


def test_multiple_budgets_emit_one_header_set(enable_rate_limiting, monkeypatch):
    monkeypatch.setattr(rl, "create_redis_client", lambda: None)
    limiter = rl.DynamicLimiter()
    app = FastAPI()
    app.state.limiter = limiter
    app.add_exception_handler(RateLimitExceeded, rl.rate_limit_exceeded_handler)

    def source_key(request: Request) -> str:
        return request.headers["x-source"]

    def address_key(request: Request) -> str:
        return request.headers["x-address"]

    @app.post("/reset")
    @limiter.limit("1/minute", key_func=source_key, additional_key_funcs=(address_key,))
    async def reset(request: Request):
        return JSONResponse({"ok": True})

    with TestClient(app) as client:
        response = client.post(
            "/reset", headers={"x-source": "ip1", "x-address": "address1"}
        )
        assert response.status_code == 200
        assert response.headers.get_list("X-RateLimit-Limit") == ["1"]
        assert response.headers.get_list("X-RateLimit-Remaining") == ["0"]
        assert len(response.headers.get_list("X-RateLimit-Reset")) == 1
        assert (
            client.post(
                "/reset", headers={"x-source": "ip1", "x-address": "address2"}
            ).status_code
            == 429
        )
        assert (
            client.post(
                "/reset", headers={"x-source": "ip2", "x-address": "address1"}
            ).status_code
            == 429
        )


class TestLoginRateLimitContract:
    """The login 429 reports the login window from the real slowapi Limit."""

    def test_login_429_reports_window_and_detail(self, enable_rate_limiting):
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
        budget = rl.auth_settings.rate_limit_login_attempts
        window = rl.auth_settings.rate_limit_login_window_seconds
        assert window == 300

        for _ in range(budget):
            assert client.post("/api/auth/login").status_code == 401

        blocked = client.post("/api/auth/login")
        assert blocked.status_code == 429
        assert blocked.headers["Retry-After"] == str(window)
        assert blocked.headers["X-RateLimit-Limit"] == str(budget)
        body = blocked.json()
        assert (
            body["error"] == "Too many requests. Please slow down and try again later."
        )
        assert body["detail"] == body["error"]
        assert body["details"]["retry_after_seconds"] == window
        assert body["details"]["endpoint"] == "/api/auth/login"


class TestRetryAfterRemainingWindow:
    """429 must report the bucket's remaining TTL, not its full window length."""

    def _build_app(self, monkeypatch, fake_clock, limit_str="5/60seconds"):

        # MemoryStorage records expirations with `time.time() + expiry`; patch
        # it inside `limits.storage.memory` and in our middleware consistently.
        monkeypatch.setattr("limits.storage.memory.time.time", lambda: fake_clock[0])
        monkeypatch.setattr(rl.time, "time", lambda: fake_clock[0])

        limiter = rl.create_limiter()
        app = FastAPI()
        app.state.limiter = limiter
        app.add_exception_handler(RateLimitExceeded, rl.rate_limit_exceeded_handler)

        @app.post("/api/auth/login")
        @limiter.limit(limit_str)
        async def login(request: Request):
            return JSONResponse(status_code=401, content={"detail": "bad"})

        return TestClient(app)

    def test_late_rejection_reports_remaining_seconds_and_releases_on_time(
        self, enable_rate_limiting, monkeypatch
    ):
        fake_clock = [1_700_000_000.0]
        client = self._build_app(monkeypatch, fake_clock)

        # 5 requests at t=0 open a 60s bucket expiring at t=60.
        for _ in range(5):
            assert client.post("/api/auth/login").status_code == 401

        # 55 seconds into the window: remaining TTL is 5s, not 60s.
        fake_clock[0] += 55.0
        blocked = client.post("/api/auth/login")
        assert blocked.status_code == 429
        assert blocked.headers["Retry-After"] == "5"
        body = blocked.json()
        assert body["details"]["retry_after_seconds"] == 5
        reset_ts = int(blocked.headers["X-RateLimit-Reset"])
        assert reset_ts == 1_700_000_060
        assert reset_ts - int(fake_clock[0]) == 5

        # Just before the reset it is still throttled (remaining clamps to >=1s);
        # after waiting Retry-After seconds the request goes through.
        fake_clock[0] += 4.1
        still_blocked = client.post("/api/auth/login")
        assert still_blocked.status_code == 429
        assert 1 <= int(still_blocked.headers["Retry-After"]) <= 5

        fake_clock[0] = 1_700_000_060.0
        released = client.post("/api/auth/login")
        assert released.status_code == 401

    def test_remaining_seconds_round_up_fractional_ttl(
        self, enable_rate_limiting, monkeypatch
    ):
        fake_clock = [1_700_000_000.0]
        client = self._build_app(monkeypatch, fake_clock)

        for _ in range(5):
            client.post("/api/auth/login")

        fake_clock[0] += 58.2  # 1.8s left in a 60s window -> ceil = 2
        blocked = client.post("/api/auth/login")
        assert blocked.status_code == 429
        assert blocked.headers["Retry-After"] == "2"
        assert blocked.json()["details"]["retry_after_seconds"] == 2

    def test_redis_style_bucket_ttl_is_relative_to_epoch_now(
        self, enable_rate_limiting, monkeypatch
    ):
        """limits' RedisStorage.get_expiry() is `max(redis.ttl, 0) + time.time()`.

        Both that expiry and our helper read the same `time.time` clock.
        """
        from limits import RateLimitItemPerMinute
        from limits.strategies import FixedWindowRateLimiter
        from slowapi.wrappers import Limit
        from starlette.requests import Request as StarletteRequest

        fake_now = [1_700_000_100.0]

        class _FakeRedis:
            def ttl(self, _key):
                return 5  # Redis integer TTL seconds remaining on the key

        from limits.storage.memory import MemoryStorage
        from limits.storage.redis import RedisStorage

        class _FakeRedisStorage(MemoryStorage):
            def prefixed_key(self, key):
                return f"LIMITS:{key}"

            def get_connection(self, _with_options=False):
                return _FakeRedis()

        storage = _FakeRedisStorage()
        storage.get_expiry = lambda key: RedisStorage.get_expiry(storage, key)
        rate_limiter = FixedWindowRateLimiter(storage)

        limiter_stub = type("LimiterStub", (), {"limiter": rate_limiter})()
        app_stub = type("App", (), {"state": type("State", (), {})()})()
        app_stub.state.limiter = limiter_stub
        scope = {
            "type": "http",
            "method": "POST",
            "path": "/api/auth/login",
            "headers": [],
            "app": app_stub,
        }
        req = StarletteRequest(scope)

        limit_wrapper = Limit(
            limit=RateLimitItemPerMinute(5),
            key_func=lambda: "ip:203.0.113.9",
            scope=None,
            per_method=False,
            methods=None,
            error_message=None,
            exempt_when=None,
            cost=1,
            override_defaults=True,
        )
        exc = RateLimitExceeded(limit_wrapper)

        monkeypatch.setattr("time.time", lambda: fake_now[0])
        assert rl._retry_after_seconds(req, exc) == 5
        fake_now[0] += 3
        assert rl._retry_after_seconds(req, exc) == 5


class TestRetryAfterFallbackEdges:
    """Regression tests for scope recomputation, clock timing, and read errors."""

    def _client_without_view_rate_limit(self, key_style: str = "url"):
        limiter = rl.create_limiter()
        limiter._key_style = key_style
        app = FastAPI()
        app.state.limiter = limiter

        async def _handler_without_view_limit(request: Request, exc: RateLimitExceeded):
            # Drop slowapi's exact bucket reference to exercise the recomputation path.
            if hasattr(request.state, "view_rate_limit"):
                del request.state.view_rate_limit
            return await rl.rate_limit_exceeded_handler(request, exc)

        app.add_exception_handler(RateLimitExceeded, _handler_without_view_limit)

        @app.post("/check/{item_id}")
        @limiter.limit("5/60seconds")
        async def check_item(item_id: str, request: Request):
            return JSONResponse(status_code=401, content={"item": item_id})

        return TestClient(app)

    @pytest.mark.parametrize("key_style", ["url", "endpoint"])
    def test_scope_fallback_finds_real_bucket(
        self, enable_rate_limiting, monkeypatch, key_style
    ):

        fake_clock = [1_700_000_000.0]
        monkeypatch.setattr("limits.storage.memory.time.time", lambda: fake_clock[0])
        monkeypatch.setattr(rl.time, "time", lambda: fake_clock[0])

        client = self._client_without_view_rate_limit(key_style)
        for _ in range(5):
            assert client.post("/check/abc").status_code == 401

        fake_clock[0] += 55.0
        blocked = client.post("/check/abc")
        assert blocked.status_code == 429
        assert blocked.headers["Retry-After"] == "5"
        assert blocked.json()["details"]["retry_after_seconds"] == 5
        # url key_style scopes by full path; endpoint key_style shares one bucket per route function.
        assert client.post("/check/def").status_code == (
            401 if key_style == "url" else 429
        )

    def test_redis_ttl_not_inflated_by_read_latency(
        self, enable_rate_limiting, monkeypatch
    ):
        from limits import RateLimitItemPerMinute
        from limits.storage.memory import MemoryStorage
        from limits.storage.redis import RedisStorage
        from limits.strategies import FixedWindowRateLimiter
        from slowapi.wrappers import Limit
        from starlette.requests import Request as StarletteRequest

        clock = [1_700_000_100.0]

        def slow_time():
            # Each clock read models a 1ms Redis round-trip advancing epoch time.
            clock[0] += 0.001
            return clock[0]

        class _FakeRedis:
            def ttl(self, _key):
                return 5

        class _FakeRedisStorage(MemoryStorage):
            def prefixed_key(self, key):
                return f"LIMITS:{key}"

            def get_connection(self, _with_options=False):
                return _FakeRedis()

        storage = _FakeRedisStorage()
        storage.get_expiry = lambda key: RedisStorage.get_expiry(storage, key)
        rate_limiter = FixedWindowRateLimiter(storage)
        app_stub = type("App", (), {"state": type("State", (), {})()})()
        app_stub.state.limiter = type("LimiterStub", (), {"limiter": rate_limiter})()
        req = StarletteRequest(
            {
                "type": "http",
                "method": "POST",
                "path": "/check",
                "headers": [],
                "app": app_stub,
            }
        )
        limit_wrapper = Limit(
            limit=RateLimitItemPerMinute(5),
            key_func=lambda: "ip:203.0.113.9",
            scope=None,
            per_method=False,
            methods=None,
            error_message=None,
            exempt_when=None,
            cost=1,
            override_defaults=True,
        )
        exc = RateLimitExceeded(limit_wrapper)
        monkeypatch.setattr("time.time", slow_time)
        assert rl._retry_after_seconds(req, exc) == 5

    def test_storage_read_error_falls_back_to_full_window_and_warns(
        self, enable_rate_limiting, monkeypatch, caplog
    ):
        import logging

        from limits import RateLimitItemPerMinute
        from slowapi.wrappers import Limit
        from starlette.requests import Request as StarletteRequest

        def broken_stats(*_args):
            raise RuntimeError("redis unavailable")

        rate_limiter = type("BrokenLimiter", (), {"get_window_stats": broken_stats})()
        app_stub = type("App", (), {"state": type("State", (), {})()})()
        app_stub.state.limiter = type("LimiterStub", (), {"limiter": rate_limiter})()
        req = StarletteRequest(
            {
                "type": "http",
                "method": "POST",
                "path": "/check",
                "headers": [],
                "app": app_stub,
            }
        )
        limit_wrapper = Limit(
            limit=RateLimitItemPerMinute(5),
            key_func=lambda: "ip:203.0.113.9",
            scope="/check",
            per_method=False,
            methods=None,
            error_message=None,
            exempt_when=None,
            cost=1,
            override_defaults=True,
        )
        exc = RateLimitExceeded(limit_wrapper)
        with caplog.at_level(logging.WARNING, logger=rl.__name__):
            assert rl._retry_after_seconds(req, exc) == 60
        assert any("full window length" in r.getMessage() for r in caplog.records)


class TestSkillVersionRoutesWithRealLimiter:
    """The skill version write routes must work under slowapi's header injection.

    With ``headers_enabled=True`` slowapi writes the ``X-RateLimit-*`` headers
    into the route's ``response: Response`` argument when the handler returns a
    dict. A route missing that argument raises inside ``_inject_headers`` after
    the handler already ran (a 500 in production, even though the change was
    saved). The routers are imported while ``DISABLE_RATE_LIMITING=true`` makes
    their decorators no-ops, so these routes are re-wrapped with a real limiter
    here.
    """

    def _build_skills_app(self, monkeypatch, calls):
        import importlib
        from types import SimpleNamespace

        skills_router = importlib.import_module("src.web.routers.skills_router")

        fresh = rl.DynamicLimiter()
        app = FastAPI()
        app.state.limiter = fresh
        app.add_exception_handler(RateLimitExceeded, rl.rate_limit_exceeded_handler)
        app.dependency_overrides[skills_router.get_current_user_or_default] = (
            lambda: SimpleNamespace(
                id="rate-limit-user", username="tester", role="editor"
            )
        )

        class _FakeService:
            def update_version_message(self, skill_id, version_number, message, user):
                calls.append(("update", skill_id, version_number, message))
                return {"version_number": version_number, "message": message}

            def restore_version(self, skill_id, version_number, user, message=None):
                calls.append(("restore", skill_id, version_number, message))
                return {"id": skill_id, "item_type": "skill", "title": "t"}

        monkeypatch.setattr(skills_router, "_service", lambda: _FakeService())

        app.add_api_route(
            "/api/skills/{skill_id}/versions/{version_number}/restore",
            fresh.limit(rl.write_limit)(skills_router.restore_skill_version),
            methods=["POST"],
        )
        app.add_api_route(
            "/api/skills/{skill_id}/versions/{version_number}",
            fresh.limit(rl.write_limit)(skills_router.update_skill_version_message),
            methods=["PATCH"],
        )
        return app

    def test_patch_and_restore_succeed_with_rate_limit_headers(
        self, enable_rate_limiting, monkeypatch
    ):
        calls = []
        app = self._build_skills_app(monkeypatch, calls)
        client = TestClient(app)

        patched = client.patch("/api/skills/23/versions/2", json={"message": "Edited"})
        assert patched.status_code == 200, patched.text
        assert patched.json()["message"] == "Edited"
        for header in (
            "X-RateLimit-Limit",
            "X-RateLimit-Remaining",
            "X-RateLimit-Reset",
        ):
            assert header in patched.headers

        restored = client.post(
            "/api/skills/23/versions/1/restore", json={"message": "Back"}
        )
        assert restored.status_code == 200, restored.text
        assert restored.json()["id"] == 23
        for header in (
            "X-RateLimit-Limit",
            "X-RateLimit-Remaining",
            "X-RateLimit-Reset",
        ):
            assert header in restored.headers

        assert calls == [("update", 23, 2, "Edited"), ("restore", 23, 1, "Back")]
