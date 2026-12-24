# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

import asyncio
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import create_engine, event, select

from src.db.base import Base
from src.db.models.endpoint_metrics import EndpointHistogram, EndpointMinute
from src.db.repositories.endpoint_metrics_repository import (
    EndpointMetricsRepository,
    Observation,
)
from src.services import endpoint_metrics_service as metrics
from src.services.endpoint_metrics_service import EndpointMetrics, utc_minute
from tests.conftest import requires_postgres


@pytest.fixture(params=["sqlite", pytest.param("postgresql", marks=requires_postgres)])
def metrics_repository(tmp_path, request):
    if request.param == "postgresql":
        engine = request.getfixturevalue("postgres_db").get_bind()
        yield EndpointMetricsRepository(engine)
        return
    engine = create_engine(f"sqlite:///{tmp_path / 'metrics.db'}")
    with engine.connect() as conn:
        conn.exec_driver_sql("PRAGMA journal_mode=WAL")
    Base.metadata.create_all(engine)
    yield EndpointMetricsRepository(engine)
    engine.dispose()


def test_additive_workers_and_restart(metrics_repository):
    sample = Observation(2000, "GET", "/prompts/{ref}", 500, 2)
    with ThreadPoolExecutor(2) as workers:
        list(
            workers.map(
                lambda _: metrics_repository.write([sample], 1998, 1999, 2000), range(2)
            )
        )
    restarted = EndpointMetricsRepository(metrics_repository.engine)
    restarted.write([], 2001, None, 2001)
    report = restarted.read(2001)
    assert report.totals == [("GET", "/prompts/{ref}", 2, 0, 2)]
    assert report.buckets == [("GET", "/prompts/{ref}", 2, 2)]
    assert (report.activation, report.gap) == (1998, 1999)


def test_cutoff_and_empty_metadata(metrics_repository):
    samples = [Observation(minute, "GET", "/", 200, 0) for minute in (560, 561, 2000)]
    metrics_repository.write(samples[:1], 500, None, 560)
    metrics_repository.write(samples, 500, None, 2000, expire=True)
    with metrics_repository.engine.connect() as conn:
        for record in (EndpointMinute, EndpointHistogram):
            assert sorted(conn.scalars(select(record.minute))) == [561, 2000]
    assert metrics_repository.read(2000).totals == [("GET", "/", 2, 0, 0)]
    report = metrics_repository.read(3440)
    assert report.totals == []
    assert report.activation == 500


def test_snapshot_is_consistent_across_a_second_workers_commit(metrics_repository):
    engine = metrics_repository.engine
    sample = Observation(2000, "GET", "/", 500, 2)
    metrics_repository.write([sample], 1998, None, 2000)

    @event.listens_for(engine, "after_cursor_execute")
    def flush_mid_read(conn, cursor, statement, params, context, executemany):
        if "UNION ALL" in statement:
            metrics_repository.write([sample], 1997, 1999, 2000)

    try:
        report = metrics_repository.read(2000)
    finally:
        event.remove(engine, "after_cursor_execute", flush_mid_read)
    assert report.totals == [("GET", "/", 1, 0, 1)]
    assert report.buckets == [("GET", "/", 2, 1)]
    assert (report.activation, report.gap) == (1998, None)
    report = metrics_repository.read(2000)
    assert report.totals == [("GET", "/", 2, 0, 2)]
    assert report.buckets == [("GET", "/", 2, 2)]
    assert (report.activation, report.gap) == (1997, 1999)


@pytest.mark.asyncio
@pytest.mark.parametrize("contention", ["lock", "pool"])
async def test_collector_shutdown_with_database_contention(
    metrics_repository, contention, monkeypatch
):
    base_engine = metrics_repository.engine
    connect_args = (
        {"timeout": 0.04}
        if base_engine.dialect.name == "sqlite"
        else {"options": "-c lock_timeout=40 -c statement_timeout=60"}
    )
    engine = create_engine(
        base_engine.url,
        pool_size=1,
        max_overflow=0,
        pool_timeout=0.04,
        connect_args=connect_args,
    )
    repo = EndpointMetricsRepository(engine)
    minute = utc_minute()
    metrics_repository.write([], minute, None, minute)
    collector = EndpointMetrics(repo)
    monkeypatch.setattr(metrics, "SHUTDOWN_WAIT", 0.3)
    monkeypatch.setattr(
        "src.db.repositories.endpoint_metrics_repository.WRITE_TIMEOUT_MS", 40
    )
    collector.observe("GET", "/", 500, 10, minute)
    blocker = engine if contention == "pool" else base_engine
    with blocker.begin() as conn:
        if contention == "lock":
            conn.exec_driver_sql(
                "UPDATE endpoint_collection SET activation = activation"
            )
        collector.start()
        started = time.monotonic()
        await collector.close()
        close_elapsed = time.monotonic() - started
        # close() returns once its shutdown budget (0.3 s) expires, without
        # waiting for an in-flight flush to roll back against the held lock.
        # On Windows, SQLite lock waits can span two flush attempts beyond
        # that budget, so poll with a deadline for the writer to finish
        # rather than asserting at a fixed instant or sleeping a fixed time.
        assert close_elapsed < 0.6
        deadline = time.monotonic() + 5.0
        while collector._writer.is_alive() and time.monotonic() < deadline:
            await asyncio.sleep(0.01)
        assert not collector._writer.is_alive()
        assert metrics_repository.read(minute).totals == []
    assert collector._gap == minute
    assert metrics_repository.read(minute).gap is None
    engine.dispose()
