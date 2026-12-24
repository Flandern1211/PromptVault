# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""HTML page routes for serving authentication and admin templates.

This module provides GET routes that serve HTML pages for the user interface.
All routes use Jinja2 templates and return HTML responses.

Routes:
    Authentication Pages (Public):
    - GET /auth/login - Login page
    - GET /auth/register - Registration page
    - GET /auth/forgot-password - Forgot password page
    - GET /auth/reset-password - Password reset page

    Authentication Pages (Protected):
    - GET /auth/profile - User profile page (requires authentication)

    Admin Pages (Protected):
    - GET /admin/users - User management page (requires admin role)
    - GET /admin/sessions - Session management page (requires admin role)

Security:
    - Public pages are accessible without authentication
    - Profile page requires active user authentication
    - Admin pages require admin role via RBAC
    - All HTML responses use proper Content-Type headers

Example Usage:
    >>> # In browser or client
    >>> GET http://localhost:8000/auth/login
    >>> # Returns login.html template
    >>>
    >>> GET http://localhost:8000/auth/profile
    >>> Authorization: Bearer <access_token>
    >>> # Returns profile.html template
    >>>
    >>> GET http://localhost:8000/admin/users
    >>> Authorization: Bearer <admin_access_token>
    >>> # Returns users.html template
"""

import os
from typing import Any, Literal

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates

from src.config.auth_config import (
    auth_settings,
    password_reset_link_emails_enabled,
)
from src.db.models.user import User
from src.web.dependencies.auth import (
    get_admin_or_bypass,
    get_admin_page_user,
    get_current_page_user,
    get_editor_or_admin_page_or_bypass,
)
from src.web.dependencies.auth import (
    has_valid_page_session as _has_valid_page_session,
)
from src.web.return_path import return_path_or_root
from src.web.utils.i18n import localize_html, request_locale
from src.web.utils.manifest import get_asset_path, is_production, load_manifest
from src.web.utils.theme import (
    apply_theme_cookie,
    normalize_theme,
    register_theme_template_globals,
    theme_preference_from_request,
)
from src.web.utils.version import get_app_version

# ============================================================================
# Router Configuration
# ============================================================================

router = APIRouter(tags=["Pages"])

# Initialize Jinja2 templates
templates = Jinja2Templates(directory="src/web/templates")
templates.env.globals["load_manifest"] = load_manifest
templates.env.globals["get_asset_path"] = get_asset_path
templates.env.globals["is_production"] = is_production
templates.env.globals["is_dev"] = (
    lambda: os.getenv("ENV", "production") == "development"
)
templates.env.globals["use_vite_assets"] = (
    lambda: os.getenv("USE_VITE_ASSETS", "false").lower() == "true"
)
templates.env.globals["app_version"] = get_app_version()
register_theme_template_globals(templates)


def localized_template_response(
    request: Request,
    name: str,
    context: dict[str, Any],
    headers: dict[str, str] | None = None,
    *,
    user: Any | None = None,
) -> HTMLResponse:
    """Render a page localized and themed before first paint.

    Pages that know the signed-in user also refresh the theme cookie so it
    cannot drift from the account preference (for example after a preference
    change on another device or an upgrade from a pre-cookie session).
    """
    preference = theme_preference_from_request(request, user)
    template_context = {**context, "theme_preference": preference}
    response = templates.TemplateResponse(
        request, name, template_context, headers=headers
    )
    if user is not None and normalize_theme(getattr(user, "theme", None)) is not None:
        apply_theme_cookie(response, preference, request)
    localized = localize_html(
        bytes(response.body).decode("utf-8"), request_locale(request)
    )
    response.body = localized.encode("utf-8")
    response.headers["content-length"] = str(len(response.body))
    vary = response.headers.get("vary", "")
    response.headers["vary"] = (
        f"{vary}, Cookie, Accept-Language" if vary else "Cookie, Accept-Language"
    )
    return response


LibraryView = Literal["library", "favorites", "shared", "skills"]
ShellSection = Literal["settings", "admin"]


def shell_context(
    *,
    view: LibraryView | None = None,
    section: ShellSection | None = None,
    item: str | None = None,
    is_admin_page: bool = False,
) -> dict[str, Any]:
    """Build the app shell template context for a signed-in page.

    The shell macro (``macros/app_shell.html``) reads these values to mark the
    current location and to hide items that do not apply.

    Args:
        view: Library view that is current (``library``, ``favorites``,
            ``shared`` or ``skills``), or ``None`` on non-library pages.
        section: Group trigger that is current (``settings`` or ``admin``),
            or ``None``. Admin pages use ``admin``.
        item: Key of the current page inside its group (for example
            ``backups`` or ``admin-users``), or ``None``.
        is_admin_page: True on ``/admin/*`` pages so the Admin entry renders
            visible without waiting for the role check.

    Returns:
        dict[str, Any]: ``view``, ``section``, ``item``, ``is_admin_page`` and
        ``auth_enabled`` (from the auth settings), ready to merge into a
        template context.
    """
    return {
        "view": view,
        "section": section,
        "item": item,
        "is_admin_page": is_admin_page,
        "auth_enabled": auth_settings.auth_enabled,
    }


# ============================================================================
# Authentication Pages (Public)
# ============================================================================


@router.get("/auth/login", response_class=HTMLResponse)
async def login_page(request: Request):
    """Serve the login page.

    This is a public page accessible without authentication.
    Users can enter their credentials to log in.

    If a user with a valid session navigates here (e.g. via the browser
    back/forward buttons), they are redirected to the home page so that a
    stale login entry in the history cannot trap them on the login screen.

    Args:
        request: FastAPI request object (injected)

    Returns:
        HTMLResponse or RedirectResponse: Rendered login.html template, or a
        redirect to the library when an authenticated session is detected

    Template:
        src/web/templates/auth/login.html
    """
    # Authenticated users should never get stuck on the login page when
    # navigating through browser history. Redirect them back to the app, to the
    # requested library page when ``next`` names one.
    if _has_valid_page_session(request):
        return RedirectResponse(
            url=return_path_or_root(request.query_params.get("next")),
            status_code=302,
        )

    response = localized_template_response(
        request,
        "auth/login.html",
        {"auth_enabled": auth_settings.auth_enabled},
    )
    # Prevent the browser (and intermediate caches) from caching the login
    # page so that back/forward navigation always re-evaluates auth state.
    response.headers["Cache-Control"] = (
        "private, no-store, no-cache, must-revalidate, max-age=0"
    )
    response.headers["Pragma"] = "no-cache"
    response.headers["Expires"] = "0"
    return response


@router.get("/auth/register", response_class=HTMLResponse)
async def register_page(request: Request):
    """Serve the registration page.

    This is a public page accessible without authentication.
    Users can create a new account.

    Args:
        request: FastAPI request object (injected)

    Returns:
        HTMLResponse: Rendered register.html template

    Template:
        src/web/templates/auth/register.html
    """
    return localized_template_response(
        request,
        "auth/register.html",
        {"auth_enabled": auth_settings.auth_enabled},
    )


@router.get("/auth/forgot-password", response_class=HTMLResponse)
async def forgot_password_page(request: Request):
    """Serve the forgot password page.

    This is a public page accessible without authentication.
    Users can request a password reset link.

    Args:
        request: FastAPI request object (injected)

    Returns:
        HTMLResponse: Rendered forgot_password.html template

    Template:
        src/web/templates/auth/forgot_password.html
    """
    return localized_template_response(
        request,
        "auth/forgot_password.html",
        {
            "password_reset_email_enabled": auth_settings.auth_enabled
            and auth_settings.password_reset_email_enabled
            and password_reset_link_emails_enabled()
        },
    )


@router.get("/auth/reset-password", response_class=HTMLResponse)
async def reset_password_page(request: Request):
    """Serve the password reset page.

    This is a public page accessible without authentication.
    Users arrive here via email link with a reset token in the query string.

    Args:
        request: FastAPI request object (injected)

    Returns:
        HTMLResponse: Rendered reset_password.html template

    Template:
        src/web/templates/auth/reset_password.html

    Note:
        The reset token is passed as a query parameter (e.g., ?token=abc123)
    """
    return localized_template_response(
        request,
        "auth/reset_password.html",
        {"auth_enabled": auth_settings.auth_enabled},
        headers={"Referrer-Policy": "no-referrer"},
    )


# ============================================================================
# Authentication Pages (Protected)
# ============================================================================


@router.get("/auth/profile", response_class=HTMLResponse)
async def profile_page(request: Request, user: User = Depends(get_current_page_user)):
    """Serve the user profile page.

    This page is protected and requires authentication.
    Users can view and update their profile information.

    Args:
        request: FastAPI request object (injected)
        user: Authenticated active user (injected)

    Returns:
        HTMLResponse: Rendered profile.html template

    Raises:
        HTTPException: 401 if not authenticated or account inactive

    Template:
        src/web/templates/auth/profile.html

    Template Context:
        - request: FastAPI request object
        - user: User model instance with profile data
        - shell context: see ``shell_context`` (settings > profile)
    """
    return localized_template_response(
        request,
        "auth/profile.html",
        {
            "user": user,
            **shell_context(section="settings", item="profile"),
        },
        user=user,
    )


@router.get("/profile", response_class=HTMLResponse)
async def profile_page_alias(
    request: Request, user: User = Depends(get_current_page_user)
):
    """Alias route for user profile page.

    Provides access to profile page at /profile as an alternative to /auth/profile.
    This is primarily for convenience and accessibility testing.

    Args:
        request: FastAPI request object (injected)
        user: Authenticated active user (injected)

    Returns:
        HTMLResponse: Rendered profile.html template

    Raises:
        HTTPException: 401 if not authenticated or account inactive

    Template:
        src/web/templates/auth/profile.html

    Template Context:
        - request: FastAPI request object
        - user: User model instance with profile data
        - shell context: see ``shell_context`` (settings > profile)
    """
    return localized_template_response(
        request,
        "auth/profile.html",
        {
            "user": user,
            **shell_context(section="settings", item="profile"),
        },
        user=user,
    )


# ============================================================================
# Tag/Category Management Pages (Protected)
# ============================================================================


@router.get("/manage-categories", response_class=HTMLResponse)
async def manage_categories_page(
    request: Request, user: User | None = Depends(get_editor_or_admin_page_or_bypass)
):
    """Serve the category management page (editors and admins, or auth disabled)."""
    return localized_template_response(
        request,
        "manage_categories.html",
        shell_context(section="settings", item="categories"),
        user=user,
    )


@router.get("/manage-tags", response_class=HTMLResponse)
async def manage_tags_page(
    request: Request, user: User | None = Depends(get_editor_or_admin_page_or_bypass)
):
    """Serve the tag management page (editors and admins, or auth disabled)."""
    return localized_template_response(
        request,
        "manage_tags.html",
        shell_context(section="settings", item="tags"),
        user=user,
    )


# ============================================================================
# Import/Export & Backup Management Pages
# ============================================================================


@router.get("/import-export", response_class=HTMLResponse)
async def import_export_page(request: Request):
    """Import/Export management page"""
    from src.web import app as web_app

    data_service = web_app.data_service
    assert data_service is not None, "configure_services() must run before requests"
    prompts = data_service.load_prompts()

    # Calculate statistics
    total_prompts = len(prompts)
    favorite_prompts = sum(
        1 for p in prompts.values() if p.get("data", {}).get("favorite", False)
    )
    unique_categories = len(
        set(p.get("data", {}).get("category", "No category") for p in prompts.values())
    )
    all_tags = set()
    for p in prompts.values():
        all_tags.update(p.get("data", {}).get("tags", []))
    unique_tags = len(all_tags)

    return localized_template_response(
        request,
        "import_export.html",
        {
            "total_prompts": total_prompts,
            "favorite_prompts": favorite_prompts,
            "total_categories": unique_categories,
            "total_tags": unique_tags,
            **shell_context(section="settings", item="import-export"),
        },
    )


@router.get("/backup-management", response_class=HTMLResponse)
async def backup_management_page(
    request: Request, user: User | None = Depends(get_admin_or_bypass)
):
    """Backup management page"""
    from src.web import app as web_app

    backup_service = web_app.backup_service
    assert backup_service is not None, "configure_services() must run before requests"
    stats = backup_service.get_backup_stats()

    return localized_template_response(
        request,
        "backup_management.html",
        {
            "backup_stats": stats,
            **shell_context(section="settings", item="backups"),
        },
    )


# ============================================================================
# Admin Pages (Protected)
# ============================================================================


@router.get("/admin/users", response_class=HTMLResponse)
async def admin_users_page(
    request: Request, admin: User = Depends(get_admin_page_user)
):
    """Serve the user management page.

    This page is protected and requires admin role.
    Admins can view, edit, and manage all users.

    Args:
        request: FastAPI request object (injected)
        admin: Authenticated admin user (injected)

    Returns:
        HTMLResponse: Rendered users.html template

    Raises:
        HTTPException: 401 if not authenticated, 403 if not admin

    Template:
        src/web/templates/admin/users.html

    Template Context:
        - request: FastAPI request object
        - user: Admin user instance
        - shell context: see ``shell_context`` (admin section)
    """
    return localized_template_response(
        request,
        "admin/users.html",
        {
            "user": admin,
            **shell_context(section="admin", item="admin-users", is_admin_page=True),
        },
        user=admin,
    )


@router.get("/admin/sessions", response_class=HTMLResponse)
async def admin_sessions_page(
    request: Request, admin: User = Depends(get_admin_page_user)
):
    """Serve the session management page.

    This page is protected and requires admin role.
    Admins can view and manage all active sessions.

    Args:
        request: FastAPI request object (injected)
        admin: Authenticated admin user (injected)

    Returns:
        HTMLResponse: Rendered sessions.html template

    Raises:
        HTTPException: 401 if not authenticated, 403 if not admin

    Template:
        src/web/templates/admin/sessions.html

    Template Context:
        - request: FastAPI request object
        - user: Admin user instance
        - shell context: see ``shell_context`` (admin section)
    """
    return localized_template_response(
        request,
        "admin/sessions.html",
        {
            "user": admin,
            **shell_context(section="admin", item="admin-sessions", is_admin_page=True),
        },
        user=admin,
    )
