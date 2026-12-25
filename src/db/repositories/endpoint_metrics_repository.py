# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Atomic endpoint metric writes and statement-level report snapshots."""

from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import NamedTuple, cast

from sqlalchemy import Table, case, delete, func, literal, select, tuple_, union_all
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.engine import Engine
from sqlalchemy.sql import Executable

from src.db.models.endpoint_metrics import (
    EndpointCollection,
    EndpointHistogram,
    EndpointMinute,
)

WINDOW_MINUTES = 1440
METRICS_WRITE = "endpoint_metrics_write"
WRITE_TIMEOUT_MS = 750
EXPIRY_BATCH = 10_000

_MINUTES = cast(Table, EndpointMinute.__table__)
_HISTOGRAMS = cast(Table, EndpointHistogram.__table__)
_COLLECTION = cast(Table, EndpointCollection.__table__)


class Observation(NamedTuple):
    minute: int
    method: str
    route: str
    status: int
    bucket: int


@dataclass
class Snapshot:
    totals: list[tuple[str, str, int, int, int]] = field(default_factory=list)
    buckets: list[tuple[str, str, int, int]] = field(default_factory=list)
    activation: int | None = None
    gap: int | None = None


class RolledBackWrite(Exception):
    """The write failed before commit and rollback completed."""


class EndpointMetricsRepository:
    def __init__(self, engine: Engine):
        self.engine = engine
        self.insert = sqlite_insert if engine.dialect.name == "sqlite" else pg_insert

    def write(
        self,
        observations: list[Observation],
        activation: int,
        gap: int | None,
        now: int,
        *,
        expire: bool = False,
        remaining: Callable[[], float] | None = None,
    ) -> bool:
        totals: dict[tuple[int, str, str], list[int]] = {}
        buckets: Counter[tuple[int, str, str, int]] = Counter()
        cutoff = now - WINDOW_MINUTES + 1
        for minute, method, route, status, bucket in observations:
            if minute < cutoff:
                continue
            counts = totals.setdefault((minute, method, route), [0, 0, 0])
            counts[0] += 1
            counts[1] += 400 <= status < 500
            counts[2] += 500 <= status < 600
            buckets[minute, method, route, bucket] += 1

        if remaining is not None and remaining() <= 0:
            raise RolledBackWrite
        try:
            connection = self.engine.connect()
        except Exception as error:
            # Checkout and connection failures occur before a transaction exists.
            raise RolledBackWrite from error
        with connection.execution_options(**{METRICS_WRITE: True}) as conn:
            transaction = conn.begin()
            timeout_ms = WRITE_TIMEOUT_MS

            def check_budget() -> None:
                nonlocal timeout_ms
                if remaining is None:
                    return
                budget_ms = int(remaining() * 1000)
                if budget_ms <= 0:
                    raise TimeoutError
                if budget_ms >= timeout_ms:
                    return
                timeout_ms = budget_ms
                if conn.dialect.name == "sqlite":
                    conn.exec_driver_sql(f"PRAGMA busy_timeout = {timeout_ms:d}")
                else:
                    conn.exec_driver_sql(
                        f"SET LOCAL statement_timeout = {timeout_ms:d}"
                    )

            def execute(statement: Executable) -> int:
                check_budget()
                return conn.execute(statement).rowcount

            try:
                try:
                    self._write_metadata(execute, activation, gap)
                    self._add(
                        execute,
                        _MINUTES,
                        totals,
                        ("total", "client_errors", "server_errors"),
                    )
                    self._add(
                        execute,
                        _HISTOGRAMS,
                        {key: (count,) for key, count in buckets.items()},
                        ("count",),
                    )
                    more_expired = False
                    if expire:
                        histogram_count = self._expire(execute, _HISTOGRAMS, cutoff)
                        minute_count = self._expire(execute, _MINUTES, cutoff)
                        more_expired = (
                            max(histogram_count, minute_count) == EXPIRY_BATCH
                        )
                    check_budget()
                except Exception as error:
                    transaction.rollback()
                    raise RolledBackWrite from error
                # A commit failure can mean the server committed but the reply was lost.
                transaction.commit()
                return more_expired
            finally:
                if conn.dialect.name == "sqlite" and timeout_ms != WRITE_TIMEOUT_MS:
                    # SQLite's busy timeout lives on the connection. Invalidate
                    # this checkout instead of returning a modified connection.
                    conn.invalidate()

    def _write_metadata(
        self, execute: Callable[[Executable], int], activation: int, gap: int | None
    ) -> None:
        table = _COLLECTION
        stmt = self.insert(table).values(id=1, activation=activation, gap=gap)
        execute(
            stmt.on_conflict_do_update(
                index_elements=[table.c.id],
                set_={
                    "activation": case(
                        (
                            stmt.excluded.activation < table.c.activation,
                            stmt.excluded.activation,
                        ),
                        else_=table.c.activation,
                    ),
                    "gap": case(
                        (
                            table.c.gap.is_(None) | (stmt.excluded.gap > table.c.gap),
                            stmt.excluded.gap,
                        ),
                        else_=table.c.gap,
                    ),
                },
            )
        )

    def _add(
        self,
        execute: Callable[[Executable], int],
        table: Table,
        deltas: Mapping[tuple, Sequence[int]],
        fields: tuple[str, ...],
    ) -> None:
        keys = list(table.primary_key.columns.keys())
        rows = [
            dict(
                zip(
                    keys + list(fields),
                    (*key, *value),
                    strict=True,
                )
            )
            for key, value in sorted(deltas.items())
        ]
        for offset in range(0, len(rows), 150):
            stmt = self.insert(table).values(rows[offset : offset + 150])
            execute(
                stmt.on_conflict_do_update(
                    index_elements=keys,
                    set_={
                        field: table.c[field] + stmt.excluded[field] for field in fields
                    },
                )
            )

    @staticmethod
    def _expire(execute: Callable[[Executable], int], table: Table, cutoff: int) -> int:
        key = list(table.primary_key.columns)
        oldest = (
            select(*key)
            .where(table.c.minute < cutoff)
            .order_by(*key)
            .limit(EXPIRY_BATCH)
        )
        return execute(delete(table).where(tuple_(*key).in_(oldest)))

    def read(self, now: int) -> Snapshot:
        totals = _MINUTES.c
        buckets = _HISTOGRAMS.c
        meta = _COLLECTION.c
        cutoff = now - WINDOW_MINUTES + 1
        stmt = union_all(
            select(
                literal("total"),
                totals.method,
                totals.route,
                func.sum(totals.total),
                func.sum(totals.client_errors),
                func.sum(totals.server_errors),
            )
            .where(totals.minute.between(cutoff, now))
            .group_by(totals.method, totals.route),
            select(
                literal("bucket"),
                buckets.method,
                buckets.route,
                buckets.bucket,
                func.sum(buckets.count),
                literal(0),
            )
            .where(buckets.minute.between(cutoff, now))
            .group_by(buckets.method, buckets.route, buckets.bucket),
            select(
                literal("meta"),
                literal(""),
                literal(""),
                meta.activation,
                meta.gap,
                literal(0),
            ).where(meta.id == 1),
        )
        report = Snapshot()
        with self.engine.connect() as conn:
            for kind, method, route, a, b, c in conn.execute(stmt):
                if kind == "total":
                    report.totals.append((method, route, int(a), int(b), int(c)))
                elif kind == "bucket":
                    report.buckets.append((method, route, int(a), int(b)))
                else:
                    report.activation = int(a)
                    report.gap = int(b) if b is not None else None
        return report
