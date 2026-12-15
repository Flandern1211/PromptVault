# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import Mock

from src.services.endpoint_metrics_service import EndpointReport, EndpointRow
from src.web.routers import pages

PATH = "/admin/observability"


def test_access_denied_without_admin(skill_api, monkeypatch):
    assert skill_api.client.get(PATH).status_code == 401
    headers = skill_api.login("metrics-editor", "metrics_editor", role="editor")
    assert skill_api.client.get(PATH, headers=headers).status_code == 403
    assert PATH not in skill_api.client.get("/organize", headers=headers).text
    admin = skill_api.login("metrics-admin", "metrics_admin", role="admin")
    monkeypatch.setattr(pages, "auth_settings", SimpleNamespace(auth_enabled=False))
    assert skill_api.client.get(PATH, headers=admin).status_code == 404
    assert PATH not in skill_api.client.get("/admin/users", headers=admin).text


def test_report_rows_and_cache_control(skill_api, monkeypatch):
    headers = skill_api.login("metrics-admin", "metrics_admin", role="admin")
    collector = Mock()
    collector.report.return_value = EndpointReport(
        datetime(2026, 12, 15, 13, 30, tzinfo=UTC),
        (EndpointRow("GET", "/api/prompts/{ref}", 10, 2, 1, 50),),
    )
    monkeypatch.setattr(
        skill_api.client.app.state, "endpoint_metrics", collector, raising=False
    )
    response = skill_api.client.get(PATH, headers=headers)
    assert response.status_code == 200
    assert {"private", "no-store"} <= set(response.headers["cache-control"].split(", "))
    assert "/api/prompts/{ref}" in response.text
    assert "10.00%" in response.text
    assert "2026-12-15 13:30:00 UTC" in response.text
    assert "Estimated p95" in response.text


def test_empty_limited_and_unavailable_states(skill_api, monkeypatch):
    headers = skill_api.login("metrics-admin", "metrics_admin", role="admin")
    collector = Mock()
    monkeypatch.setattr(
        skill_api.client.app.state, "endpoint_metrics", collector, raising=False
    )
    now = datetime.now(UTC)
    for report, expected, absent in [
        (
            EndpointReport(now, limited=True),
            "Less than 24 hours",
            "are currently unavailable",
        ),
        (
            EndpointReport(now, incomplete=True),
            "Some observations were lost",
            "are currently unavailable",
        ),
        (
            EndpointReport(now, unavailable=True),
            "are currently unavailable",
            "No endpoint traffic recorded",
        ),
    ]:
        collector.report.return_value = report
        response = skill_api.client.get(PATH, headers=headers)
        assert expected in response.text
        assert absent not in response.text
    collector.report.return_value = EndpointReport(now)
    response = skill_api.client.get(PATH, headers=headers)
    assert "No endpoint traffic recorded" in response.text
    assert "Some observations were lost" not in response.text
    assert "<time datetime=" in response.text
