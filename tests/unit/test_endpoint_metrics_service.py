# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

from threading import Event
from unittest.mock import Mock

import pytest

from src.db.repositories.endpoint_metrics_repository import RolledBackWrite, Snapshot
from src.services import endpoint_metrics_service as metrics
from src.services.endpoint_metrics_service import EndpointMetrics, estimate_p95


@pytest.fixture(autouse=True)
def capture_metrics_logger(monkeypatch, caplog):
    # Alembic CLI-style migrations elsewhere in the suite replace logging config.
    monkeypatch.setattr(metrics.logger, "disabled", False)
    monkeypatch.setattr(metrics.logger, "propagate", True)
    caplog.set_level("WARNING", logger=metrics.logger.name)


def test_percentile_uses_combined_histogram_and_inclusive_rank():
    assert estimate_p95({0: 94, 3: 1, 17: 5}) == 50
    assert estimate_p95({0: 94, 17: 6}) is None


def test_queue_overflow_and_confirmed_rollback(monkeypatch, caplog):
    repo = Mock()
    collector = EndpointMetrics(repo)
    monkeypatch.setattr(metrics, "BATCH_SIZE", 2)
    for index in range(3):
        collector.observe("GET", "/", 200, 1, 2000 + index)
    repo.write.side_effect = [RolledBackWrite, None]
    assert collector._flush()
    assert repo.write.call_count == 2
    batch, activation, gap, _ = repo.write.call_args.args
    assert [sample.minute for sample in batch] == [2000, 2001]
    assert gap == 2002
    assert "dropped 1 observations" in caplog.text
    assert collector._flush()
    assert repo.write.call_count == 2


def test_failed_write_logs_the_underlying_cause(caplog):
    repo = Mock()
    collector = EndpointMetrics(repo)
    collector.observe("GET", "/", 200, 1, 2000)
    try:
        raise RuntimeError("no such table: endpoint_metrics_minutes")
    except RuntimeError as cause:
        failure = RolledBackWrite()
        failure.__cause__ = cause
    repo.write.side_effect = [failure, failure]
    assert not collector._flush()
    record = next(
        r for r in caplog.records if r.event == "endpoint_metrics.write_failed"
    )
    assert record.exc_info is not None
    assert "no such table: endpoint_metrics_minutes" in caplog.text


def test_unknown_commit_is_not_replayed_and_gap_is_carried_forward():
    repo = Mock()
    collector = EndpointMetrics(repo)
    collector.observe("GET", "/", 200, 1, 2000)
    repo.write.side_effect = [RuntimeError, None]
    assert not collector._flush()
    assert repo.write.call_count == 1
    assert collector._flush()
    batch, _, gap, _ = repo.write.call_args.args
    assert batch == []
    assert gap == 2000


def test_report_combines_rows_and_expires_gap():
    repo = Mock()
    collector = EndpointMetrics(repo)
    repo.read.return_value = Snapshot(
        totals=[
            ("GET", "/b", 100, 2, 1),
            ("GET", "/a", 100, 0, 1),
            ("POST", "/x", 4, 0, 2),
        ],
        buckets=[("GET", "/b", 0, 94), ("GET", "/b", 2, 1), ("GET", "/b", 17, 5)],
        activation=0,
        gap=0,
    )
    report = collector.report()
    assert [row.route for row in report.rows] == ["/x", "/a", "/b"]
    assert report.rows[-1].p95 == 25
    assert not report.limited
    assert not report.incomplete
    repo.read.side_effect = RuntimeError
    assert collector.report().unavailable


@pytest.mark.asyncio
async def test_shutdown_wait_leaves_inflight_call_with_writer(monkeypatch, caplog):
    repo = Mock()
    entered, release = Event(), Event()

    def blocked(*args, **kwargs):
        entered.set()
        release.wait(5)

    repo.write.side_effect = blocked
    collector = EndpointMetrics(repo)
    monkeypatch.setattr(metrics, "SHUTDOWN_WAIT", 0.05)
    collector.start()
    try:
        assert entered.wait(1)
        collector.observe("GET", "/", 200, 1, 2000)
        await collector.close()
        assert collector._writer.is_alive()
        assert "unknown write outcome" in caplog.text
        assert repo.write.call_count == 1
    finally:
        release.set()
        collector._writer.join(1)
    assert not collector._writer.is_alive()
    assert repo.write.call_count == 1


@pytest.mark.asyncio
async def test_startup_and_shutdown_write_metadata_and_final_batch(monkeypatch):
    repo = Mock()
    started = Event()
    repo.write.side_effect = lambda *args, **kwargs: started.set()
    collector = EndpointMetrics(repo)
    collector.start()
    assert started.wait(1)
    collector.observe("GET", "/", 200, 1, 2000)
    await collector.close()
    startup, final = repo.write.call_args_list
    assert startup.args[0] == []
    assert startup.kwargs["expire"]
    assert final.args[0][0].minute == 2000
    assert not final.kwargs["expire"]


@pytest.mark.parametrize(("timestamp", "minute"), [(119.999, 1), (120, 2)])
def test_utc_minute_boundary(timestamp, minute, monkeypatch):
    monkeypatch.setattr(metrics.time, "time", lambda: timestamp)
    assert metrics.utc_minute() == minute


def test_retention_repeats_hourly(monkeypatch):
    collector = EndpointMetrics(Mock())
    clock = 0.0

    def advance(seconds):
        nonlocal clock
        clock += seconds

    collector._stop = Mock()
    collector._stop.wait.side_effect = advance
    collector._stop.is_set.side_effect = lambda: clock > metrics.EXPIRY_INTERVAL
    collector._flush = Mock(return_value=True)
    monkeypatch.setattr(metrics.time, "monotonic", lambda: clock)
    collector._run()
    expiry_cycles = [
        index
        for index, call in enumerate(collector._flush.call_args_list)
        if call.kwargs.get("expire")
    ]
    assert expiry_cycles == [0, int(metrics.EXPIRY_INTERVAL / metrics.FLUSH_INTERVAL)]
