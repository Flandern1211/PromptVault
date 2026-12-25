# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

import logging

import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError

from src.db.base import Base
from src.db.config import DatabaseSettings
from src.db.repositories.endpoint_metrics_repository import (
    EndpointMetricsRepository,
    Observation,
)
from src.db.session import install_slow_query_logging, logger


@pytest.fixture(autouse=True)
def capture_slow_query_logger(monkeypatch, caplog):
    # Alembic CLI-style migrations elsewhere in the suite replace logging config.
    monkeypatch.setattr(logger, "disabled", False)
    monkeypatch.setattr(logger, "propagate", True)
    caplog.set_level(logging.WARNING, logger=logger.name)


@pytest.mark.parametrize(
    "threshold, elapsed, expected",
    [(500, 0.499, 0), (500, 0.5, 0), (500, 0.501, 1), (250, 0.3, 1), (0, 1, 0)],
)
def test_threshold_and_safe_fields(threshold, elapsed, expected, monkeypatch, caplog):
    engine = create_engine("sqlite://")
    ticks = iter([0.0, elapsed])
    monkeypatch.setattr("src.db.session.perf_counter", lambda: next(ticks))
    install_slow_query_logging(engine, threshold)
    with engine.connect() as conn:
        assert (
            conn.execute(text("SELECT :secret"), {"secret": "secret-value"}).scalar()
            == "secret-value"
        )
    events = [
        record
        for record in caplog.records
        if getattr(record, "event", None) == "db.query.slow"
    ]
    assert len(events) == expected
    for event in events:
        assert event.operation == "SELECT"
        assert event.outcome == "success"
        assert event.threshold_ms == threshold
    assert "secret-value" not in caplog.text
    assert "SELECT :secret" not in caplog.text
    engine.dispose()


def test_failed_batch_and_write_exclusion(monkeypatch, caplog):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with engine.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE sample (id INTEGER PRIMARY KEY)")
    ticks = iter([0.0, 1.0, 2.0, 3.0])
    monkeypatch.setattr("src.db.session.perf_counter", lambda: next(ticks))
    install_slow_query_logging(engine, 500)
    repo = EndpointMetricsRepository(engine)
    repo.write([Observation(2000, "GET", "/internal", 200, 0)], 2000, None, 2000)
    with engine.begin() as conn:
        conn.exec_driver_sql("INSERT INTO sample (id) VALUES (?)", [(1,), (2,)])
        with pytest.raises(DBAPIError):
            conn.exec_driver_sql("INSERT INTO sample (id) VALUES (?)", (1,))
    assert [
        (record.operation, record.outcome)
        for record in caplog.records
        if getattr(record, "event", None) == "db.query.slow"
    ] == [
        ("INSERT", "success"),
        ("INSERT", "failure"),
    ]
    assert "VALUES" not in caplog.text
    engine.dispose()


def test_default_and_overrides(monkeypatch):
    monkeypatch.delenv("DB_SLOW_QUERY_THRESHOLD_MS", raising=False)
    assert DatabaseSettings(_env_file=None).DB_SLOW_QUERY_THRESHOLD_MS == 500
    monkeypatch.setenv("DB_SLOW_QUERY_THRESHOLD_MS", "250")
    assert DatabaseSettings(_env_file=None).DB_SLOW_QUERY_THRESHOLD_MS == 250
    monkeypatch.setenv("DB_SLOW_QUERY_THRESHOLD_MS", "0")
    assert DatabaseSettings(_env_file=None).DB_SLOW_QUERY_THRESHOLD_MS == 0
