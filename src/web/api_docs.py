# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Configuration and routes for the optional, self-hosted API reference."""

from fastapi import FastAPI, Request
from fastapi.openapi.docs import (
    get_redoc_html,
    get_swagger_ui_html,
    get_swagger_ui_oauth2_redirect_html,
)
from fastapi.responses import HTMLResponse
from pydantic_settings import BaseSettings, SettingsConfigDict


class ApiDocsSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_ignore_empty=True, extra="ignore"
    )

    environment: str = "development"
    api_docs_enabled: bool | None = None

    @property
    def enabled(self) -> bool:
        if self.api_docs_enabled is not None:
            return self.api_docs_enabled
        return self.environment.strip().lower() != "production"


DOCS_CSP = (
    "default-src 'self'; "
    "script-src 'self' 'unsafe-inline'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; "
    "object-src 'none'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self'"
)


def register_api_docs(app: FastAPI) -> None:
    schema_path = app.openapi_url
    assert schema_path is not None
    oauth_redirect_path = "/docs/oauth2-redirect"

    @app.get("/docs", include_in_schema=False)
    async def swagger_ui(request: Request) -> HTMLResponse:
        root = request.scope.get("root_path", "").rstrip("/")
        response = get_swagger_ui_html(
            openapi_url=f"{root}{schema_path}",
            title=f"{app.title} - Swagger UI",
            oauth2_redirect_url=f"{root}{oauth_redirect_path}",
            swagger_js_url=f"{root}/static/vendor/api-docs/swagger-ui-bundle.js",
            swagger_css_url=f"{root}/static/vendor/api-docs/swagger-ui.css",
            swagger_favicon_url=f"{root}/static/favicon.png",
            swagger_ui_parameters={"validatorUrl": None},
        )
        response.headers["Content-Security-Policy"] = DOCS_CSP
        return response

    @app.get(oauth_redirect_path, include_in_schema=False)
    async def swagger_oauth_redirect() -> HTMLResponse:
        response = get_swagger_ui_oauth2_redirect_html()
        response.headers["Content-Security-Policy"] = DOCS_CSP
        return response

    @app.get("/redoc", include_in_schema=False)
    async def redoc(request: Request) -> HTMLResponse:
        root = request.scope.get("root_path", "").rstrip("/")
        response = get_redoc_html(
            openapi_url=f"{root}{schema_path}",
            title=f"{app.title} - ReDoc",
            redoc_js_url=f"{root}/static/vendor/api-docs/redoc.standalone.js",
            redoc_favicon_url=f"{root}/static/favicon.png",
            with_google_fonts=False,
        )
        response.headers["Content-Security-Policy"] = DOCS_CSP
        return response
