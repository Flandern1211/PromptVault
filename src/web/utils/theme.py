# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Theme-preference persistence helpers shared by API and page routes.

The preference is stored in a long-lived cookie (``promptvault_theme``) as well
as in localStorage (``promptvault.theme``). The cookie lets the server render
the ``dark`` class and canvas background before the first paint — including on
signed-out auth pages after logout or session expiry — and lets the inline
bootstrap script resolve the correct theme before any stylesheet loads.
"""

from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import Request
from markupsafe import Markup
from starlette.responses import Response

THEME_COOKIE_NAME = "promptvault_theme"
THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365
VALID_THEMES = ("system", "light", "dark")

_THEME_SCRIPT_PATH = Path(__file__).resolve().parents[1] / "static" / "theme.js"


def normalize_theme(value: str | None) -> str | None:
    """Return a valid theme preference, or ``None`` for unknown values."""
    return value if value in VALID_THEMES else None


def theme_preference_from_request(request: Request, user: Any | None = None) -> str:
    """Resolve the theme preference for a page render.

    An authenticated user's saved preference is authoritative; public auth
    pages fall back to the long-lived theme cookie, which is deliberately kept
    across logout and session expiry.
    """
    if user is not None:
        user_theme = normalize_theme(getattr(user, "theme", None))
        if user_theme is not None:
            return user_theme
    return normalize_theme(request.cookies.get(THEME_COOKIE_NAME)) or "system"


def request_is_https(request: Request) -> bool:
    """Return whether the browser reached us over HTTPS (directly or via proxy)."""
    forwarded = (
        request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    )
    return "https" in (request.url.scheme.lower(), forwarded)


def apply_theme_cookie(
    response: Response, preference: str | None, request: Request
) -> None:
    """Persist the theme preference in the server-readable cookie."""
    value = normalize_theme(preference) or "system"
    response.set_cookie(
        key=THEME_COOKIE_NAME,
        value=value,
        max_age=THEME_COOKIE_MAX_AGE,
        path="/",
        samesite="lax",
        httponly=False,
        secure=request_is_https(request),
    )


@lru_cache(maxsize=1)
def theme_bootstrap_script() -> Markup:
    """Return the inline pre-paint bootstrap script (single source: theme.js).

    The MPL header stays in the static file but is stripped from the inline
    copy so rendered pages carry no template license comments.
    """
    source = _THEME_SCRIPT_PATH.read_text(encoding="utf-8")
    source = re.sub(r"^/\*.*?\*/\s*", "", source, count=1, flags=re.DOTALL)
    return Markup(source)


def register_theme_template_globals(templates: Any) -> None:
    """Expose the theme bootstrap source to the Jinja environment."""
    templates.env.globals["theme_bootstrap_script"] = theme_bootstrap_script
