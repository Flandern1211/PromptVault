# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

import logging
from types import SimpleNamespace

import pytest

from src.web import startup


@pytest.mark.parametrize(
    ("environment", "db_echo", "expected_count"),
    [
        ("production", True, 1),
        ("production", False, 0),
        ("development", True, 0),
        ("development", False, 0),
    ],
)
def test_db_echo_startup_warning(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    environment: str,
    db_echo: bool,
    expected_count: int,
) -> None:
    monkeypatch.setattr(
        startup, "auth_settings", SimpleNamespace(environment=environment)
    )
    monkeypatch.setattr(startup, "db_settings", SimpleNamespace(DB_ECHO=db_echo))
    monkeypatch.setattr(startup.logger, "propagate", False)
    startup.logger.addHandler(caplog.handler)
    try:
        with caplog.at_level(logging.WARNING, logger=startup.logger.name):
            startup._warn_if_db_echo_in_production()
    finally:
        startup.logger.removeHandler(caplog.handler)

    warnings = [
        record for record in caplog.records if record.name == startup.logger.name
    ]
    assert len(warnings) == expected_count
    for record in warnings:
        assert record.levelno == logging.WARNING
        assert "DB_ECHO=true" in record.getMessage()
        assert "Set DB_ECHO=false and restart" in record.getMessage()
