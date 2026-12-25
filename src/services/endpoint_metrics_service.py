# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Bounded in-process HTTP collection and rolling endpoint reports."""

import asyncio
import logging
import time
from bisect import bisect_left
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import UTC, datetime
from threading import Event, Lock, Thread

from sqlalchemy.engine import Engine

from src.db.repositories.endpoint_metrics_repository import (
    WINDOW_MINUTES,
    EndpointMetricsRepository,
    Observation,
    RolledBackWrite,
)

logger = logging.getLogger(__name__)
LATENCY_BOUNDS = (
    5,
    10,
    25,
    50,
    75,
    100,
    150,
    200,
    300,
    500,
    750,
    1000,
    1500,
    2500,
    5000,
    10000,
    30000,
)
BATCH_SIZE = 1000
FLUSH_INTERVAL = 5.0
SHUTDOWN_WAIT = 5.0
EXPIRY_INTERVAL = 3600


def utc_minute() -> int:
    return int(time.time() // 60)


def estimate_p95(buckets: dict[int, int]) -> int | None:
    rank = (95 * sum(buckets.values()) + 99) // 100
    for bucket, count in sorted(buckets.items()):
        rank -= count
        if rank <= 0:
            return LATENCY_BOUNDS[bucket] if bucket < len(LATENCY_BOUNDS) else None
    return None


def latest(*minutes: int | None) -> int | None:
    return max((minute for minute in minutes if minute is not None), default=None)


@dataclass(frozen=True)
class EndpointRow:
    method: str
    route: str
    total: int
    client_errors: int
    server_errors: int
    p95: int | None

    @property
    def error_rate(self) -> str:
        return f"{100 * self.server_errors / self.total:.2f}%"


@dataclass(frozen=True)
class EndpointReport:
    refreshed: datetime
    rows: tuple[EndpointRow, ...] = ()
    limited: bool = False
    incomplete: bool = False
    unavailable: bool = False


class EndpointMetrics:
    """One daemon writer owns database operations and its in-flight batch."""

    def __init__(
        self, repository: EndpointMetricsRepository, owned_engine: Engine | None = None
    ):
        self.repository = repository
        self._owned_engine = owned_engine
        self.activation = utc_minute()
        self._queue: deque[Observation] = deque()
        self._lock = Lock()
        self._stop = Event()
        self._gap: int | None = None
        self._flushing_gap: int | None = None
        self._dropped = 0
        self._expiry_pending = False
        self._shutdown_deadline = float("inf")
        self._writer = Thread(target=self._run, name="endpoint-metrics", daemon=True)

    def start(self) -> None:
        self._writer.start()

    def observe(
        self, method: str, route: str, status: int, elapsed_ms: float, minute: int
    ) -> None:
        with self._lock:
            if self._stop.is_set():
                return
            if len(self._queue) >= BATCH_SIZE:
                self._gap = latest(self._gap, minute)
                self._dropped += 1
                return
            self._queue.append(
                Observation(
                    minute,
                    method,
                    route,
                    status,
                    bisect_left(LATENCY_BOUNDS, elapsed_ms),
                )
            )

    async def close(self) -> None:
        with self._lock:
            self._shutdown_deadline = time.monotonic() + SHUTDOWN_WAIT
            self._stop.set()
        while self._writer.is_alive():
            remaining = self._shutdown_deadline - time.monotonic()
            if remaining <= 0:
                break
            await asyncio.sleep(min(remaining, 0.02))
        if self._writer.is_alive():
            with self._lock:
                queued = len(self._queue)
                minute = latest(self._gap, *(sample.minute for sample in self._queue))
                self._gap = minute
                self._queue.clear()
            logger.warning(
                "Endpoint metrics shutdown expired with unknown write outcome and %d queued observations lost",
                queued,
                extra={"event": "endpoint_metrics.shutdown_timeout"},
            )

    def _run(self) -> None:
        next_expiry = time.monotonic()
        initialized = False
        try:
            while not self._stop.is_set():
                now = time.monotonic()
                expire = now >= next_expiry
                if self._flush(required=not initialized, expire=expire):
                    initialized = True
                    if expire and not self._expiry_pending:
                        next_expiry = now + EXPIRY_INTERVAL
                self._stop.wait(max(0, now + FLUSH_INTERVAL - time.monotonic()))
            if time.monotonic() < self._shutdown_deadline:
                self._flush(required=not initialized)
        finally:
            if self._owned_engine is not None:
                self._owned_engine.dispose()

    def _flush(self, *, required: bool = False, expire: bool = False) -> bool:
        with self._lock:
            batch = list(self._queue)
            self._queue.clear()
            gap = self._flushing_gap = self._gap
            self._gap = None
            dropped, self._dropped = self._dropped, 0
        if dropped:
            logger.warning(
                "Endpoint metrics queue dropped %d observations",
                dropped,
                extra={"event": "endpoint_metrics.queue_overflow"},
            )
        if not (batch or gap is not None or required or expire):
            return True

        deadline = time.monotonic() + FLUSH_INTERVAL
        now = utc_minute()

        def remaining() -> float:
            return min(deadline, self._shutdown_deadline) - time.monotonic()

        def write() -> None:
            self._expiry_pending = self.repository.write(
                batch,
                self.activation,
                gap,
                utc_minute(),
                expire=expire,
                remaining=remaining,
            )

        try:
            try:
                write()
            except RolledBackWrite:
                if remaining() <= 0:
                    raise
                write()
        except Exception as error:
            logger.warning(
                "Endpoint metrics write failed (%s), %d observations discarded",
                (
                    "rolled back"
                    if isinstance(error, RolledBackWrite)
                    else "outcome uncertain"
                ),
                len(batch),
                exc_info=error,
                extra={"event": "endpoint_metrics.write_failed"},
            )
            with self._lock:
                self._gap = latest(
                    self._gap,
                    gap,
                    *(sample.minute for sample in batch),
                    now if required else None,
                )
            return False
        finally:
            with self._lock:
                self._flushing_gap = None
        return True

    def report(self) -> EndpointReport:
        refreshed = datetime.now(UTC)
        now = int(refreshed.timestamp() // 60)
        with self._lock:
            gap_before_read = latest(self._gap, self._flushing_gap)
        try:
            snapshot = self.repository.read(now)
        except Exception:
            logger.warning(
                "Endpoint metrics read failed",
                extra={"event": "endpoint_metrics.read_failed"},
            )
            return EndpointReport(refreshed, unavailable=True)
        with self._lock:
            gap = latest(snapshot.gap, gap_before_read, self._gap, self._flushing_gap)
        buckets: dict[tuple[str, str], dict[int, int]] = defaultdict(dict)
        for method, route, bucket, count in snapshot.buckets:
            buckets[method, route][bucket] = count
        rows = [
            EndpointRow(
                method,
                route,
                total,
                client_errors,
                server_errors,
                estimate_p95(buckets[method, route]),
            )
            for method, route, total, client_errors, server_errors in snapshot.totals
        ]
        rows.sort(
            key=lambda row: (-row.server_errors, -row.total, row.method, row.route)
        )
        activation = (
            snapshot.activation if snapshot.activation is not None else self.activation
        )
        cutoff = now - WINDOW_MINUTES + 1
        return EndpointReport(
            refreshed,
            tuple(rows),
            limited=activation >= cutoff,
            incomplete=gap is not None and gap >= cutoff,
        )
