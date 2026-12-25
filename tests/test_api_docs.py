# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

import pytest
from fastapi.testclient import TestClient

from src.web.factory import create_app


@pytest.mark.parametrize(
    ("environment", "override", "status"),
    [
        ("production", None, 404),
        ("production", "", 404),
        ("production", "true", 200),
        ("development", None, 200),
        ("development", "false", 404),
    ],
)
def test_api_docs_visibility(monkeypatch, tmp_path, environment, override, status):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ENVIRONMENT", environment)
    if override is None:
        monkeypatch.delenv("API_DOCS_ENABLED", raising=False)
    else:
        monkeypatch.setenv("API_DOCS_ENABLED", override)

    client = TestClient(create_app())
    for path in ("/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect"):
        assert client.get(path).status_code == status
    if status == 200:
        assert client.get("/openapi.json").json()["info"]["title"] == "PromptVault API"
