# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Anonymous-mode (AUTH_ENABLED=false) bypass dependencies.

When authentication is disabled, these dependencies short-circuit to None so
that data endpoints remain publicly accessible. When auth is enabled they
enforce the normal requirements (active user / admin role). All callers must
guard ``user`` attribute accesses (``user.id``, ``user.username``) with
``if user:`` or ``user.id if user else None`` fallbacks.

Dependencies:
    - get_current_user_or_none(): Active user or None (bypass-friendly)
    - get_optional_api_user(): Active user, anonymous, or 401 for stale credentials
    - get_current_user_or_default(): Active user or the shared system user
    - require_role_or_bypass(): Role check or bypass (None) when disabled
    - get_user_or_bypass(): Any authenticated user or bypass (None)
    - get_admin_or_bypass(): Admin role or bypass (None)
    - get_editor_or_admin_or_bypass(): Editor/admin role or bypass (None)
    - has_valid_auth_cookie(): Best-effort stateless cookie check
"""

from collections.abc import Callable

from fastapi import Cookie, Depends, Header, HTTPException, Request, status
from sqlalchemy.orm import Session

from src.config.auth_config import auth_settings
from src.db.models.user import User
from src.db.repositories.session_repository import SessionRepository
from src.db.repositories.user_repository import UserRepository
from src.db.session import get_db, get_db_session
from src.services.auth.jwt_service import JWTService
from src.web.dependencies.token import (
    _extract_bearer_or_cookie_token,
    enforce_account_not_locked,
    enforce_totp_enrollment_policy,
    get_jwt_service,
)


def _active_user_from_token(
    authorization: str | None,
    access_token_cookie: str | None,
    jwt_service: JWTService,
    session: Session,
) -> User | None:
    """Return the active user for a valid token, or None for any failure.

    Returns None for invalid credentials so callers can choose whether to
    allow anonymous access or return a 401. Account policy checks happen
    in the caller.
    """
    if not authorization and not access_token_cookie:
        return None

    try:
        try:
            token = _extract_bearer_or_cookie_token(authorization, access_token_cookie)
        except HTTPException:
            return None

        if not token:
            return None

        claims = jwt_service.validate_access_token(token)
        user_id = claims.get("sub")
        if not user_id:
            return None

        user_repo = UserRepository(session)
        user = user_repo.get_by_id(user_id)
        if not user or not user.is_active:
            return None

        if not SessionRepository(session).has_live_session(
            user_id, claims.get("family_id"), issued_at=claims.get("iat")
        ):
            return None

        # Attach family_id from token for session identification (request-scoped,
        # not a persisted column on the User model).
        user.family_id = claims.get("family_id")  # type: ignore[attr-defined]
        return user
    except Exception:
        return None


def _active_user_from_refresh_cookie(request: Request, session: Session) -> User | None:
    """Return the active user behind a current refresh-token cookie, or None.

    The refresh cookie is accepted only when its signature and expiry are
    valid, its session is live, and its JTI is still the session's current
    one. A rotated-out token is rejected instead of being presented to the
    refresh endpoint, where reuse would revoke the whole session family.
    """
    token = request.cookies.get("refresh_token")
    if not token:
        return None

    try:
        claims = JWTService(auth_settings).validate_refresh_token(token)
        user_id = claims.get("sub")
        family_id = claims.get("family_id")
        if not user_id or not family_id:
            return None

        user = UserRepository(session).get_by_id(user_id)
        if not user or not user.is_active:
            return None

        session_row = SessionRepository(session).get_by_family_id(family_id)
        if (
            session_row is None
            or session_row.user_id != user_id
            or session_row.is_revoked
            or session_row.refresh_token_jti != claims.get("jti")
        ):
            return None

        # Attach family_id for callers that identify the current session.
        user.family_id = family_id  # type: ignore[attr-defined]
        return user
    except Exception:
        return None


async def get_current_user_or_none(
    request: Request,
    authorization: str | None = Header(None, description="Optional Bearer token"),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    jwt_service: JWTService = Depends(get_jwt_service),
    session: Session = Depends(get_db),
) -> User | None:
    """Get the current active user, or None when auth is disabled/unauthenticated.

    This is the bypass-friendly variant of :func:`get_current_active_user` used
    on data endpoints that must remain accessible when ``AUTH_ENABLED=false``.

    Behavior:
        - ``AUTH_ENABLED=false``: returns ``None`` immediately (anonymous mode).
        - ``AUTH_ENABLED=true`` with no token: returns ``None``.
        - ``AUTH_ENABLED=true`` with a valid token: returns the active user.
        - Invalid/expired tokens: returns ``None`` (never raises 401).
        - Valid token, but the account is currently locked out: raises 401
          (same rule as :func:`get_current_active_user`).
        - Valid token, but the user's role requires 2FA and they have not
          enrolled: raises 403 (same rule as :func:`get_current_active_user`).

    Returns:
        Optional[User]: The authenticated user, or None.

    Raises:
        HTTPException: 401 when the account is locked out, 403 when 2FA
            enrollment is required by policy.
    """
    if not auth_settings.auth_enabled:
        return None

    user = _active_user_from_token(
        authorization, access_token_cookie, jwt_service, session
    )
    if user is None:
        return None

    # Outside the swallowing helper on purpose: these 401/403 responses must
    # reach the client rather than silently degrading to anonymous access.
    enforce_account_not_locked(user)
    enforce_totp_enrollment_policy(user, request, session)
    return user


async def get_optional_api_user(
    request: Request,
    user: User | None = Depends(get_current_user_or_none),
) -> User | None:
    """Allow anonymous API requests and challenge stale credentials."""
    if (
        auth_settings.auth_enabled
        and user is None
        and (
            request.headers.get("authorization") or request.cookies.get("access_token")
        )
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": 'Bearer error="invalid_token"'},
        )
    return user


async def get_current_user_or_default(
    user: User | None = Depends(get_current_user_or_none),
    session: Session = Depends(get_db),
) -> User:
    """Get the current user, falling back to the shared system user.

    Mutation endpoints (create/update/delete) need an owner to run under.
    When auth is enabled this simply requires a valid authenticated user
    (401 otherwise). When ``AUTH_ENABLED=false`` there is no logged-in user
    by design, so this resolves to the shared 'system' user instead of
    rejecting the request — anonymous/single-user deployments remain fully
    functional while still recording an owner for ownership checks and undo
    history. See constitution principle III: destructive endpoints must stay
    guarded by configuration (network exposure), not by disabling writes.

    Raises:
        HTTPException: 401 if auth is enabled but no user is authenticated.
    """
    if user:
        return user

    if auth_settings.auth_enabled:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user_repo = UserRepository(session)
    return user_repo.get_or_create_default_user()


def _ensure_allowed_role(user: User, allowed_roles: list[str] | None) -> None:
    """Raise 403 unless ``user`` has one of ``allowed_roles`` (None allows all)."""
    if allowed_roles is None or user.role in allowed_roles:
        return
    if len(allowed_roles) == 1:
        role_msg = f"'{allowed_roles[0]}' role"
    else:
        role_list = "', '".join(allowed_roles)
        role_msg = f"one of the following roles: '{role_list}'"
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=f"Access denied. This operation requires {role_msg}. Your role: '{user.role}'",
    )


def require_role_or_bypass(allowed_roles: list[str] | None = None) -> Callable:
    """Create a dependency requiring role(s) when auth is enabled; bypass (None) when disabled.

    Mirrors :func:`src.web.dependencies.roles.require_role`, but short-circuits
    to ``None`` when ``auth_settings.auth_enabled`` is ``False`` instead of
    enforcing authentication. Pass ``allowed_roles=None`` to require any
    authenticated user without a role check.

    Args:
        allowed_roles: Role names permitted, or None to allow any authenticated user.

    Returns:
        Callable: FastAPI dependency function.

    Raises:
        HTTPException: 401 if auth enabled but unauthenticated; 403 if role check fails.
    """

    async def check_user_role_or_bypass(
        user: User | None = Depends(get_current_user_or_none),
    ) -> User | None:
        if not auth_settings.auth_enabled:
            return None
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required",
                headers={"WWW-Authenticate": "Bearer"},
            )
        _ensure_allowed_role(user, allowed_roles)
        return user

    return check_user_role_or_bypass


async def get_user_or_bypass(
    user: User | None = Depends(get_current_user_or_none),
) -> User | None:
    """Require any authenticated user when auth is enabled; bypass (None) when disabled.

    For read endpoints over sensitive data (backups, schedules, audit logs)
    that must stay 401-guarded in normal deployments but remain accessible
    when ``AUTH_ENABLED=false``.

    Raises:
        HTTPException: 401 if auth enabled but unauthenticated.
    """
    return await require_role_or_bypass()(user)


def has_valid_auth_cookie(request: Request) -> bool:
    """Whether the request's access token cookie is valid and its session live.

    Gates the server-rendered pages. It is intentionally lenient about errors:
    any failure (missing cookie, expired, invalid signature, revoked session)
    simply means "not authenticated". A temporary-password session also stays
    on the sign-in page until the password has been changed.

    Args:
        request: FastAPI request object

    Returns:
        bool: True if the access_token cookie may still be used
    """
    token = request.cookies.get("access_token")
    if not token:
        return False

    try:
        claims = JWTService(auth_settings).validate_access_token(token)
        with get_db_session() as session:
            user = UserRepository(session).get_by_id(claims["sub"])
            return bool(
                user
                and not user.must_change_password
                and SessionRepository(session).has_live_session(
                    claims["sub"], claims.get("family_id"), issued_at=claims.get("iat")
                )
            )
    except Exception:
        return False


def has_valid_refresh_cookie(request: Request) -> bool:
    """Whether the request's refresh_token cookie is valid and its session live.

    Like :func:`has_valid_auth_cookie`, errors simply mean "not authenticated".
    The token must still be the session's current refresh token so a stale or
    replayed cookie cannot unlock a page.

    Args:
        request: FastAPI request object

    Returns:
        bool: True if the refresh_token cookie may still be used
    """
    try:
        with get_db_session() as session:
            return _active_user_from_refresh_cookie(request, session) is not None
    except Exception:
        return False


def has_valid_page_session(request: Request) -> bool:
    """Whether a server-rendered page request belongs to a signed-in user.

    A valid access token is accepted directly. So is a live refresh session:
    the access token expires every 15 minutes while the refresh cookie lasts
    days, and serving the requested page on the refresh cookie's strength lets
    the client's existing 401 -> refresh flow renew the access token without
    bouncing through /auth/login (which caused a visible login-page flash on
    every reload after the access token expired).

    Args:
        request: FastAPI request object

    Returns:
        bool: True if the request carries a valid access or refresh cookie
    """
    return has_valid_auth_cookie(request) or has_valid_refresh_cookie(request)


async def get_admin_or_bypass(
    user: User | None = Depends(get_current_user_or_none),
) -> User | None:
    """Require admin when auth is enabled; bypass (None) when disabled.

    Replaces :func:`src.web.dependencies.roles.get_admin_user` on admin-only
    endpoints so they remain functional in anonymous mode. When
    ``AUTH_ENABLED=false`` this returns ``None`` without performing any role
    check.

    Raises:
        HTTPException: 401 if auth enabled but unauthenticated, 403 if not admin.
    """
    return await require_role_or_bypass(["admin"])(user)


async def get_editor_or_admin_or_bypass(
    user: User | None = Depends(get_current_user_or_none),
) -> User | None:
    """Require editor/admin when auth is enabled; bypass (None) when disabled.

    Replaces :func:`src.web.dependencies.roles.get_editor_or_admin_user` on
    editor endpoints so they remain functional in anonymous mode.

    Raises:
        HTTPException: 401 if auth enabled but unauthenticated, 403 if not editor/admin.
    """
    return await require_role_or_bypass(["admin", "editor"])(user)


# ============================================================================
# Page-route dependencies (access token or live refresh session)
# ============================================================================


async def get_current_page_user(
    request: Request,
    authorization: str | None = Header(None, description="Optional Bearer token"),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    jwt_service: JWTService = Depends(get_jwt_service),
    session: Session = Depends(get_db),
) -> User:
    """Resolve an active user for protected HTML pages.

    Falls back to the refresh-token cookie once the short-lived access token
    has expired, so a page reload renders the target page directly instead of
    redirecting to the login screen first. Account checks match
    :func:`get_current_active_user`.

    Raises:
        HTTPException: 401 if unauthenticated/inactive/locked, 403 if 2FA
            enrollment is required by policy.
    """
    user = _active_user_from_token(
        authorization, access_token_cookie, jwt_service, session
    )
    if user is None:
        user = _active_user_from_refresh_cookie(request, session)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    enforce_account_not_locked(user)
    enforce_totp_enrollment_policy(user, request, session)
    return user


async def get_page_user_or_none(
    request: Request,
    authorization: str | None = Header(None, description="Optional Bearer token"),
    access_token_cookie: str | None = Cookie(None, alias="access_token"),
    jwt_service: JWTService = Depends(get_jwt_service),
    session: Session = Depends(get_db),
) -> User | None:
    """Active user for bypassable HTML pages, or None when auth is disabled."""
    if not auth_settings.auth_enabled:
        return None
    user = _active_user_from_token(
        authorization, access_token_cookie, jwt_service, session
    )
    if user is None:
        user = _active_user_from_refresh_cookie(request, session)
    if user is None:
        return None
    enforce_account_not_locked(user)
    enforce_totp_enrollment_policy(user, request, session)
    return user


async def get_admin_page_user(
    user: User = Depends(get_current_page_user),
) -> User:
    """Require an admin user for admin HTML pages (never bypassed)."""
    _ensure_allowed_role(user, ["admin"])
    return user


async def get_editor_or_admin_page_or_bypass(
    user: User | None = Depends(get_page_user_or_none),
) -> User | None:
    """Require editor/admin for management HTML pages, bypassing when disabled."""
    if not auth_settings.auth_enabled:
        return None
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    _ensure_allowed_role(user, ["admin", "editor"])
    return user
