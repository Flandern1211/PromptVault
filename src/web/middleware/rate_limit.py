# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Rate limiting middleware for PromptVault.

This module provides comprehensive rate limiting functionality using slowapi
with Redis backend. It protects authentication endpoints from brute force
attacks and general API endpoints from abuse.

Features:
    - Redis-backed rate limiting with persistence
    - IP-based rate limiting by default
    - User-based rate limiting when authenticated
    - Graceful fallback if Redis is unavailable
    - X-RateLimit-* headers in responses
    - 429 Too Many Requests with Retry-After header
    - Pre-configured limiters for different endpoint types
    - Dynamic disable via DISABLE_RATE_LIMITING environment variable

Integration with FastAPI:
    >>> from fastapi import FastAPI, Request
    >>> from src.web.middleware.rate_limit import limiter, rate_limit_exceeded_handler
    >>> from slowapi import _rate_limit_exceeded_handler
    >>> from slowapi.errors import RateLimitExceeded
    >>>
    >>> app = FastAPI()
    >>> app.state.limiter = limiter
    >>> app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)
    >>>
    >>> # Use in routes
    >>> @app.get("/api/auth/login")
    >>> @limiter.limit("5/minute")
    >>> async def login(request: Request):
    >>>     return {"status": "ok"}

Environment Variables:
    REDIS_URL: Redis connection URL (default: redis://localhost:6379/0)
    RATE_LIMIT_LOGIN_ATTEMPTS: Login attempts per window (default: 10)
    RATE_LIMIT_LOGIN_WINDOW_SECONDS: Login window in seconds (default: 300)
    RATE_LIMIT_REGISTER_ATTEMPTS: Registration attempts per window (default: 3)
    RATE_LIMIT_REGISTER_WINDOW_SECONDS: Registration window in seconds (default: 3600)
    RATE_LIMIT_PASSWORD_RESET_ATTEMPTS: Password reset attempts per window (default: 3)
    RATE_LIMIT_PASSWORD_RESET_WINDOW_SECONDS: Password reset window in seconds (default: 3600)
    RATE_LIMIT_READ_ATTEMPTS / RATE_LIMIT_READ_WINDOW_SECONDS: Read bucket (default: 300 / 60)
    RATE_LIMIT_WRITE_ATTEMPTS / RATE_LIMIT_WRITE_WINDOW_SECONDS: Write bucket (default: 60 / 60)
    RATE_LIMIT_EXPENSIVE_ATTEMPTS / RATE_LIMIT_EXPENSIVE_WINDOW_SECONDS: Expensive bucket (default: 10 / 60)
    RATE_LIMIT_BULK_ATTEMPTS / RATE_LIMIT_BULK_WINDOW_SECONDS: Bulk bucket (default: 5 / 60)
    DISABLE_RATE_LIMITING: Set to "true" to disable rate limiting (development only)
"""

import inspect
import logging
import math
import os
import re
import time
from collections.abc import Callable
from typing import Any

from fastapi import Request, Response
from redis import Redis
from redis.exceptions import RedisError
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from src.config.auth_config import auth_settings
from src.services.exceptions import RateLimitExceededError

logger = logging.getLogger(__name__)

_TRUE_VALUES = ("true", "1", "yes", "y", "on")
_FALSE_VALUES = ("false", "0", "no", "n", "off")


def _parse_bool_env(name: str) -> bool | None:
    """Parse an environment variable as a boolean.

    Returns:
        True/False when the variable is present and parseable, otherwise None.
    """
    raw = os.getenv(name)
    if raw is None:
        return None
    value = raw.strip().lower()
    if not value:
        return None
    if value in _TRUE_VALUES:
        return True
    if value in _FALSE_VALUES:
        return False
    return None


def is_rate_limiting_disabled() -> bool:
    """Decide whether rate limiting should be disabled.

    Precedence:
      1. `DISABLE_RATE_LIMITING` (explicit on/off)
      2. `.env` / settings value (if present)
      3. `ENVIRONMENT` in development/testing (implicit disable)

    This keeps production safe by requiring an explicit opt-out.
    """
    explicit = _parse_bool_env("DISABLE_RATE_LIMITING")
    if explicit is not None:
        return explicit

    # Support `.env` without requiring a separate dotenv loader: auth_settings
    # reads from env_file=".env" (and is overridden by real env vars).
    try:
        if bool(getattr(auth_settings, "disable_rate_limiting", False)):
            return True
    except Exception:
        # If settings initialization fails for any reason, fall back to env vars.
        pass

    env = os.getenv("ENVIRONMENT") or getattr(auth_settings, "environment", None)
    if env and env.strip().lower() in (
        "development",
        "dev",
        "local",
        "testing",
        "test",
    ):
        return True

    return False


def _jwt_subject_from_request(request: Request) -> str | None:
    """Extract the JWT subject (user id) from a request without a DB hit.

    Decodes the ``access_token`` from either the ``Authorization: Bearer``
    header or the ``access_token`` cookie, mirroring the stateless decode used
    by the logging middleware. Any decode failure (missing/invalid/expired
    token) returns ``None`` so the caller can fall back to IP-based keying.

    Args:
        request: FastAPI Request object

    Returns:
        The ``sub`` claim (user id) as a string, or None if unavailable.
    """
    # Import lazily to avoid a circular import at module load time.
    from src.services.auth.jwt_service import JWTService

    try:
        jwt_service = JWTService(auth_settings)
    except Exception:  # pragma: no cover - misconfiguration guard
        return None

    token: str | None = None
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.split(" ", 1)[1]
    if not token:
        token = request.cookies.get("access_token")
    if not token:
        return None

    try:
        payload = jwt_service.validate_access_token(token)
    except Exception:
        # Invalid or expired token — degrade to IP-based keying.
        return None

    sub = payload.get("sub")
    return str(sub) if sub else None


def get_rate_limit_key(request: Request) -> str:
    """Extract rate limit key from request.

    Uses the authenticated user ID when available for per-user rate limiting,
    falling back to the client IP address for anonymous requests. The user id
    is resolved from ``request.state.user`` (if any middleware set it), then a
    test-only ``X-User-ID`` header, then a stateless JWT decode, and finally IP.

    Args:
        request: FastAPI Request object

    Returns:
        Rate limit key string (``user:<id>`` or ``ip:<addr>``)

    Example:
        >>> key = get_rate_limit_key(request)
        >>> # Returns "user:123" if authenticated
        >>> # Returns "ip:192.168.1.100" if not authenticated
    """
    # Prefer an authenticated user object if some middleware populated it.
    user = getattr(request.state, "user", None)
    if user and hasattr(user, "id"):
        return f"user:{user.id}"

    # Test hook: allow forcing a user key via header.
    user_id = request.headers.get("X-User-ID")
    if user_id:
        return f"user:{user_id}"

    # Resolve the JWT subject statelessly (header or cookie).
    sub = _jwt_subject_from_request(request)
    if sub:
        return f"user:{sub}"

    # Fall back to IP address for anonymous requests.
    ip = get_remote_address(request)
    return f"ip:{ip}"


def create_redis_client() -> Redis | None:
    """Create Redis client for rate limiting storage.

    Attempts to connect to Redis using configuration from auth_settings.
    Returns None if connection fails, allowing graceful fallback.

    Returns:
        Redis client instance or None if connection fails

    Example:
        >>> redis_client = create_redis_client()
        >>> if redis_client:
        >>>     redis_client.ping()  # Test connection
    """
    try:
        redis_client = Redis(
            host=auth_settings.redis_host,
            port=auth_settings.redis_port,
            db=auth_settings.redis_db,
            password=auth_settings.redis_password,
            decode_responses=True,
            socket_connect_timeout=5,
            socket_timeout=5,
            retry_on_timeout=True,
            health_check_interval=30,
        )
        # Test connection
        redis_client.ping()
        logger.info(
            f"Successfully connected to Redis at {auth_settings.redis_host}:{auth_settings.redis_port}"
        )
        return redis_client
    except RedisError as e:
        logger.warning(
            f"Failed to connect to Redis for rate limiting: {e}. "
            "Rate limiting will be disabled (fallback mode)."
        )
        return None
    except Exception as e:
        logger.error(
            f"Unexpected error connecting to Redis: {e}. "
            "Rate limiting will be disabled (fallback mode)."
        )
        return None


def create_limiter() -> Limiter:
    """Create and configure slowapi Limiter with Redis backend.

    Initializes limiter with Redis storage if available, otherwise falls back
    to in-memory storage (which won't persist across requests in production).

    Can be disabled for development by setting DISABLE_RATE_LIMITING=true.

    Returns:
        Configured Limiter instance

    Example:
        >>> limiter = create_limiter()
        >>> @limiter.limit("10/minute")
        >>> async def my_endpoint(request: Request):
        >>>     return {"status": "ok"}
    """
    if is_rate_limiting_disabled():
        logger.warning(
            "⚠️  RATE LIMITING IS DISABLED "
            f"(DISABLE_RATE_LIMITING={os.getenv('DISABLE_RATE_LIMITING')!r}, "
            f"ENVIRONMENT={os.getenv('ENVIRONMENT')!r}). "
            "This is only safe for development environments. "
            "Do NOT use in production!"
        )
        # Create a dummy limiter with unlimited storage
        # Use in-memory storage but with very high limits
        limiter = Limiter(
            key_func=get_rate_limit_key,
            storage_uri="memory://",
            default_limits=[
                "10000000/minute"
            ],  # Very high limit effectively disables limiting
            headers_enabled=False,
            strategy="fixed-window",
            swallow_errors=True,
        )
        return limiter

    redis_client = create_redis_client()

    if redis_client:
        logger.info("Initializing rate limiter with Redis backend")
        storage_uri = auth_settings.redis_url
    else:
        logger.warning(
            "Redis not available. Rate limiting will use in-memory storage "
            "(not suitable for production with multiple workers)."
        )
        storage_uri = "memory://"

    # Create limiter with custom key function
    limiter = Limiter(
        key_func=get_rate_limit_key,
        storage_uri=storage_uri,
        default_limits=["100/minute"],  # Default rate limit for all endpoints
        headers_enabled=True,  # Enable X-RateLimit-* headers
        strategy="fixed-window",  # Use fixed window strategy
        swallow_errors=True,  # Don't crash on storage errors
    )

    return limiter


class DynamicLimiter:
    """Wrapper around Limiter that dynamically enables/disables rate limiting.

    This class allows rate limiting to be disabled at runtime (e.g., for tests)
    while still supporting the decorator syntax @limiter.limit("X/minute").
    When DISABLE_RATE_LIMITING is true, decorators become no-ops.
    """

    def __init__(self):
        """Initialize the dynamic limiter."""
        self._actual_limiter = create_limiter()

    def _is_disabled(self) -> bool:
        """Check if rate limiting is disabled."""
        return is_rate_limiting_disabled()

    def limit(
        self,
        limit_string: str | Callable[..., str],
        *,
        key_func: Callable[..., str] | None = None,
        additional_key_funcs: tuple[Callable[..., str], ...] = (),
    ):
        """Decorator for rate limiting that respects DISABLE_RATE_LIMITING.

        Args:
            limit_string: Rate limit string (e.g., "5/minute") or a callable
                returning one, as accepted by slowapi's Limiter.limit.

        Returns:
            Decorator function
        """

        def decorator(func: Callable[..., Any]) -> Callable[..., Any]:
            if self._is_disabled():
                # If rate limiting is disabled, return the function unchanged
                return func
            # Register all budgets against the original endpoint. Only one
            # wrapper checks them and appends the response headers.
            for additional_key in additional_key_funcs:
                self._actual_limiter.limit(limit_string, key_func=additional_key)(func)
            return self._actual_limiter.limit(limit_string, key_func=key_func)(func)

        return decorator

    def __getattr__(self, name: str) -> Any:
        """Proxy other attributes to the actual limiter."""
        return getattr(self._actual_limiter, name)


# Global limiter instance (uses DynamicLimiter)
limiter = DynamicLimiter()


def get_auth_login_limit() -> str:
    """Get rate limit string for login endpoint.

    Returns:
        Rate limit string in format "attempts/window"

    Example:
        >>> limit = get_auth_login_limit()
        >>> # Returns "10/5minutes" (10 attempts per 5 minutes by default)
    """
    attempts = auth_settings.rate_limit_login_attempts
    window_seconds = auth_settings.rate_limit_login_window_seconds

    # Convert seconds to appropriate time unit
    if window_seconds < 60:
        return f"{attempts}/{window_seconds}seconds"
    elif window_seconds < 3600:
        minutes = window_seconds // 60
        return f"{attempts}/{minutes}minutes" if minutes > 1 else f"{attempts}/minute"
    else:
        hours = window_seconds // 3600
        return f"{attempts}/{hours}hour{hours > 1 and 's' or ''}"


def get_auth_register_limit() -> str:
    """Get rate limit string for registration endpoint.

    Returns:
        Rate limit string in format "attempts/window"

    Example:
        >>> limit = get_auth_register_limit()
        >>> # Returns "3/1hour" (3 attempts per hour)
    """
    attempts = auth_settings.rate_limit_register_attempts
    window_seconds = auth_settings.rate_limit_register_window_seconds

    if window_seconds < 60:
        return f"{attempts}/{window_seconds}seconds"
    elif window_seconds < 3600:
        minutes = window_seconds // 60
        return f"{attempts}/{minutes}minutes" if minutes > 1 else f"{attempts}/minute"
    else:
        hours = window_seconds // 3600
        return f"{attempts}/hour" if hours == 1 else f"{attempts}/{hours}hours"


def get_password_reset_limit() -> str:
    """Get rate limit string for password reset endpoint.

    Returns:
        Rate limit string in format "attempts/window"

    Example:
        >>> limit = get_password_reset_limit()
        >>> # Returns "3/1hour" (3 attempts per hour)
    """
    attempts = auth_settings.rate_limit_password_reset_attempts
    window_seconds = auth_settings.rate_limit_password_reset_window_seconds

    if window_seconds < 60:
        return f"{attempts}/{window_seconds}seconds"
    elif window_seconds < 3600:
        minutes = window_seconds // 60
        return f"{attempts}/{minutes}minutes" if minutes > 1 else f"{attempts}/minute"
    else:
        hours = window_seconds // 3600
        return f"{attempts}/{hours}hours" if hours > 1 else f"{attempts}/hour"


def _format_limit(attempts: int, window_seconds: int) -> str:
    """Format an attempts/window pair as a slowapi limit string.

    Chooses the largest whole time unit (hour/minute/second) that the window
    divides into, mirroring the auth limit builders above.

    Args:
        attempts: Number of allowed requests in the window.
        window_seconds: Length of the window in seconds.

    Returns:
        A slowapi-compatible limit string, e.g. "60/minute" or "10/2minutes".
    """
    if window_seconds < 60:
        return f"{attempts}/{window_seconds}seconds"
    if window_seconds < 3600:
        minutes = window_seconds // 60
        return f"{attempts}/{minutes}minutes" if minutes > 1 else f"{attempts}/minute"
    hours = window_seconds // 3600
    return f"{attempts}/hour" if hours == 1 else f"{attempts}/{hours}hours"


def get_read_limit() -> str:
    """Get the rate limit string for read endpoints (default 300/minute)."""
    return _format_limit(
        auth_settings.rate_limit_read_attempts,
        auth_settings.rate_limit_read_window_seconds,
    )


def get_write_limit() -> str:
    """Get the rate limit string for write endpoints (default 60/minute)."""
    return _format_limit(
        auth_settings.rate_limit_write_attempts,
        auth_settings.rate_limit_write_window_seconds,
    )


def get_expensive_limit() -> str:
    """Get the rate limit string for expensive ops (default 10/minute)."""
    return _format_limit(
        auth_settings.rate_limit_expensive_attempts,
        auth_settings.rate_limit_expensive_window_seconds,
    )


def get_bulk_limit() -> str:
    """Get the rate limit string for bulk ops (default 5/minute)."""
    return _format_limit(
        auth_settings.rate_limit_bulk_attempts,
        auth_settings.rate_limit_bulk_window_seconds,
    )


# Pre-configured rate limit decorators for common use cases
def auth_login_limit() -> str:
    """Rate limit for login endpoints (10 attempts per 5 minutes by default).

    Example:
        >>> @app.post("/api/auth/login")
        >>> @limiter.limit(auth_login_limit)
        >>> async def login(request: Request):
        >>>     return {"status": "ok"}
    """
    return get_auth_login_limit()


def auth_register_limit() -> str:
    """Rate limit for registration endpoints (3 attempts per hour by default).

    Example:
        >>> @app.post("/api/auth/register")
        >>> @limiter.limit(auth_register_limit)
        >>> async def register(request: Request):
        >>>     return {"status": "ok"}
    """
    return get_auth_register_limit()


def password_reset_limit() -> str:
    """Rate limit for password reset endpoints (3 attempts per hour by default).

    Example:
        >>> @app.post("/api/auth/password-reset")
        >>> @limiter.limit(password_reset_limit)
        >>> async def reset_password(request: Request):
        >>>     return {"status": "ok"}
    """
    return get_password_reset_limit()


def read_limit() -> str:
    """Rate limit for read endpoints (default 300/minute, configurable).

    Example:
        >>> @app.get("/api/prompts/{prompt_id}")
        >>> @limiter.limit(read_limit)
        >>> async def get_prompt(request: Request):
        >>>     return {"prompt": {}}
    """
    return get_read_limit()


def write_limit() -> str:
    """Rate limit for write endpoints (default 60/minute, configurable).

    Covers create/update/delete/revert of individual resources.

    Example:
        >>> @app.post("/api/prompts")
        >>> @limiter.limit(write_limit)
        >>> async def create_prompt(request: Request):
        >>>     return {"prompt_id": "..."}
    """
    return get_write_limit()


def expensive_limit() -> str:
    """Rate limit for expensive ops (default 10/minute, configurable).

    Covers import/export and backup create/restore/verify.

    Example:
        >>> @app.post("/api/import")
        >>> @limiter.limit(expensive_limit)
        >>> async def import_prompts(request: Request):
        >>>     return {"imported": 0}
    """
    return get_expensive_limit()


def bulk_limit() -> str:
    """Rate limit for bulk ops (default 5/minute, configurable).

    Covers bulk delete, delete-all, and compression.

    Example:
        >>> @app.delete("/api/prompts/bulk")
        >>> @limiter.limit(bulk_limit)
        >>> async def bulk_delete(request: Request):
        >>>     return {"deleted": 0}
    """
    return get_bulk_limit()


_WINDOW_UNIT_SECONDS = (("hour", 3600), ("minute", 60), ("second", 1))


def _unit_to_seconds(number: int, unit: str) -> int:
    for prefix, seconds in _WINDOW_UNIT_SECONDS:
        if unit.startswith(prefix):
            return number * seconds
    return number


def _parse_limit_string_window(limit_str: str) -> int | None:
    """Parse a limit description such as ``"10 per 5 minutes"`` or ``"5/minute"``."""
    text = limit_str.strip().lower()
    if not text:
        return None

    if "/" in text:
        # "10/5minutes" (attempts/window) or "5/minute" (implicit 1).
        window = text.split("/", 1)[1]
        match = re.search(r"(\d*)\s*(hours?|minutes?|seconds?)", window)
        if match:
            amount = int(match.group(1)) if match.group(1) else 1
            return _unit_to_seconds(amount, match.group(2))
        return None

    # "10 per 5 minutes": the number directly before the unit is the window.
    match = re.search(r"(\d+)\s*(hours?|minutes?|seconds?)", text)
    if match:
        return _unit_to_seconds(int(match.group(1)), match.group(2))

    # "5 per minute" style, where the window is implied to be 1.
    match = re.search(r"(hours?|minutes?|seconds?)", text)
    if match:
        return _unit_to_seconds(1, match.group(1))
    return None


def _window_seconds(rate_item: Any, limit: Any) -> int | None:
    """Return the configured window length (in seconds) of a rate limit."""
    get_expiry = getattr(rate_item, "get_expiry", None)
    if callable(get_expiry):
        try:
            seconds = int(get_expiry())
        except TypeError, ValueError:
            seconds = 0
        if seconds > 0:
            return seconds
    try:
        return _parse_limit_string_window(str(limit))
    except Exception as e:  # pragma: no cover - defensive fallback
        logger.debug(f"Failed to parse rate limit window from {limit!r}: {e}")
        return None


def _bucket_identifiers(
    request: Request, limit_wrapper: Any, limiter_obj: Any = None
) -> list[str] | None:
    """Recompute the exact identifier list slowapi used for the limit bucket.

    Mirrors ``slowapi.extension.Limiter.__evaluate_limits``:
    ``[key_prefix?, limit_key, scope]`` where scope is ``limit_wrapper.scope``
    or, when empty, depends on ``limiter._key_style``: ``request["path"]``
    (default ``"url"`` style) or ``"<module>.<function>"`` (``"endpoint"`` style).
    """
    key_func = getattr(limit_wrapper, "key_func", None)
    if not callable(key_func):
        return None

    if "request" in inspect.signature(key_func).parameters:
        limit_key = key_func(request)
    else:
        limit_key = key_func()

    app_state = getattr(getattr(request, "app", None), "state", None)
    limiter_obj = limiter_obj or getattr(app_state, "limiter", None)
    if isinstance(limiter_obj, DynamicLimiter):
        limiter_obj = limiter_obj._actual_limiter

    scope = limit_wrapper.scope
    if not scope:
        if getattr(limiter_obj, "_key_style", "url") == "url":
            scope = request["path"] or ""
        else:
            endpoint = request.scope.get("endpoint")
            if endpoint is None:
                scope = request["path"] or ""
            else:
                scope = f"{endpoint.__module__}.{endpoint.__name__}"

    args: list[str] = [str(limit_key), scope]
    if limit_wrapper.per_method and request.method:
        args[-1] = f"{args[-1]}:{request.method}"

    if not all(args):
        return None

    key_prefix = getattr(limiter_obj, "_key_prefix", "")
    if key_prefix:
        args = [str(key_prefix), *args]
    return args


def _retry_after_seconds(request: Request | None, exc: RateLimitExceeded) -> int | None:
    """Resolve remaining seconds until the exceeded bucket resets.

    ``get_expiry()`` is the bucket's full TTL, not its remaining lifetime: in a
    fixed window it always equals the window length (e.g. 300s for login) even on the
    last second. Instead, ask the limiter backend for the real bucket
    ``reset_time`` via ``get_window_stats`` (for memory storage this is
    ``expirations[key]`` recorded with ``time.time() + expiry``; for Redis it is
    ``max(redis.ttl(key), 0) + time.time()``) and compute
    ``ceil(reset_time - time.time())``. Both ``limits``'s clock and
    ``X-RateLimit-Reset`` use Unix epoch ``time.time()``, so they share a clock.

    Falls back to the full window length when the storage bucket is unavailable
    (e.g. unit tests passing a synthetic ``RateLimitExceeded``), logging a
    warning on storage read errors so a short hint never causes retry storms.
    """
    limit = getattr(exc, "limit", None)
    if limit is None:
        return None

    rate_item = getattr(limit, "limit", limit)
    window = _window_seconds(rate_item, limit)

    if request is not None and callable(getattr(rate_item, "get_expiry", None)):
        try:
            app_state = getattr(getattr(request, "app", None), "state", None)
            limiter_obj = getattr(app_state, "limiter", None)
            if isinstance(limiter_obj, DynamicLimiter):
                limiter_obj = limiter_obj._actual_limiter
            rate_limiter = getattr(limiter_obj, "limiter", None)

            # slowapi records the exact (rate_item, identifiers) bucket that
            # tripped on request.state.view_rate_limit before raising.
            view_limit = getattr(
                getattr(request, "state", None), "view_rate_limit", None
            )
            identifiers = None
            if (
                isinstance(view_limit, tuple)
                and len(view_limit) == 2
                and view_limit[0] == rate_item
            ):
                identifiers = list(view_limit[1])
            if identifiers is None:
                identifiers = _bucket_identifiers(request, limit, limiter_obj)

            get_window_stats = getattr(rate_limiter, "get_window_stats", None)
            if identifiers and callable(get_window_stats):
                reset_time = get_window_stats(rate_item, *identifiers).reset_time
                # Sample now AFTER reading storage: for Redis, reset_time was
                # computed as ttl + time.time() inside get_expiry(), so a later
                # now keeps the delta <= ttl and never rounds up by an extra sec.
                now = time.time()
                remaining = math.ceil(reset_time - now)
                if reset_time > now and remaining >= 1:
                    return min(remaining, window) if window is not None else remaining
                # Bucket already expired in storage: a single attempt fits.
                return 1
        except Exception as e:
            # Keep the full-window upper bound on storage read failure: returning
            # 1s would instruct clients (and scripts obeying Retry-After) to retry
            # once per second while the bucket may still be blocked, amplifying a
            # backend outage into a retry storm. Window length guarantees the
            # bucket has reset by the time the client retries.
            logger.warning(
                "Failed to read rate limit bucket reset time; "
                "falling back to full window length",
                extra={"error": str(e), "limit": str(limit)},
            )

    return window


async def rate_limit_exceeded_handler(
    request: Request, exc: RateLimitExceeded
) -> Response:
    """Custom exception handler for rate limit exceeded errors.

    Converts slowapi RateLimitExceeded to our custom RateLimitExceededError
    with proper HTTP headers and user-friendly error messages.

    Args:
        request: FastAPI Request object
        exc: RateLimitExceeded exception from slowapi

    Returns:
        Response with 429 status code and Retry-After header

    Example:
        >>> app.add_exception_handler(RateLimitExceeded, rate_limit_exceeded_handler)
    """
    from fastapi.responses import JSONResponse

    # Remaining seconds until the exceeded bucket resets (same value is used
    # for Retry-After, details.retry_after_seconds, and X-RateLimit-Reset).
    retry_after = _retry_after_seconds(request, exc)
    if retry_after is None:
        retry_after = 60  # Default: 1 minute
    reset_timestamp = int(time.time() + retry_after)

    # Log rate limit violation
    key = get_rate_limit_key(request)
    logger.warning(
        f"Rate limit exceeded for {key} on {request.url.path}. "
        f"Retry after {retry_after} seconds."
    )

    # Audit-log the threshold breach (actor/endpoint metadata only — no bodies).
    try:
        from src.services.logging_service import logging_service

        logging_service.log_audit_event(
            action="rate_limit.exceeded",
            resource_type="rate_limit",
            resource_id=key,
            status="warning",
            endpoint=str(request.url.path),
            method=request.method,
            retry_after=retry_after,
        )
    except Exception as e:  # pragma: no cover - never let auditing break the 429
        logger.debug(f"Failed to audit-log rate limit breach: {e}")

    # Create custom error with retry_after
    error = RateLimitExceededError(
        message=f"Rate limit exceeded for {request.url.path}",
        user_message="Too many requests. Please slow down and try again later.",
        retry_after=retry_after,
        context={
            "endpoint": str(request.url.path),
            "method": request.method,
            "key": key,
        },
    )

    # Extract the numeric limit for the X-RateLimit-Limit header. slowapi's
    # exc.limit is a Limit wrapper whose .limit is a limits.RateLimitItem with an
    # `.amount`; fall back gracefully rather than leaking a repr like
    # "<slowapi.wrappers.Limit object at 0x...>".
    limit_header = "unknown"
    try:
        exc_limit = getattr(exc, "limit", None)
        rate_item = getattr(exc_limit, "limit", exc_limit)
        amount = getattr(rate_item, "amount", None)
        if amount is not None:
            limit_header = str(amount)
        elif rate_item is not None:
            limit_header = str(rate_item)
    except Exception:  # pragma: no cover - header is best-effort
        pass

    # Keep the documented `error`/`details` shape and also expose FastAPI's
    # conventional `detail` string, so clients that read `data.detail` show the
    # user-facing message instead of a generic fallback.
    response_payload = error.to_dict()
    response_payload["detail"] = error.user_message

    # Build response with proper headers
    response = JSONResponse(
        status_code=429,
        content=response_payload,
        headers={
            "Retry-After": str(retry_after),
            "X-RateLimit-Limit": limit_header,
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": str(reset_timestamp),
        },
    )

    return response


def add_rate_limit_headers(
    response: Response,
    limit: int,
    remaining: int,
    reset: int,
) -> None:
    """Add X-RateLimit-* headers to response.

    Args:
        response: FastAPI Response object
        limit: Maximum number of requests allowed
        remaining: Number of requests remaining in current window
        reset: Unix timestamp when rate limit resets

    Example:
        >>> response = JSONResponse(content={"status": "ok"})
        >>> add_rate_limit_headers(response, limit=100, remaining=99, reset=int(time.time() + 60))
    """
    response.headers["X-RateLimit-Limit"] = str(limit)
    response.headers["X-RateLimit-Remaining"] = str(remaining)
    response.headers["X-RateLimit-Reset"] = str(reset)


# Export all public functions and classes
__all__ = [
    "limiter",
    "get_rate_limit_key",
    "create_limiter",
    "create_redis_client",
    "auth_login_limit",
    "auth_register_limit",
    "password_reset_limit",
    "read_limit",
    "write_limit",
    "expensive_limit",
    "bulk_limit",
    "rate_limit_exceeded_handler",
    "add_rate_limit_headers",
    "get_auth_login_limit",
    "get_auth_register_limit",
    "get_password_reset_limit",
    "get_read_limit",
    "get_write_limit",
    "get_expensive_limit",
    "get_bulk_limit",
]
