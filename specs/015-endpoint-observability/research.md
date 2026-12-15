<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

# Research: Endpoint Observability

## HTTP measurement

Use an outer user middleware around the existing early-response middleware. Capture monotonic elapsed time at the first response-start message and enqueue once after successfully forwarding the headers. For an unhandled exception before response start, record one 500 and re-raise. Ignore cancellations without a response and avoid counting errors after headers a second time. Use the resolved route where present. For early rejections, match eligible routes in router order using method and path, without dispatching handlers. Test partial matches, mounts and literal versus parameterized sibling routes. [Starlette middleware documentation](https://github.com/Kludex/starlette/blob/main/docs/middleware.md) · [Routing documentation](https://github.com/Kludex/starlette/blob/main/docs/routing.md)

## Persistence and loss

Use one writer per process with a 1,000-observation queue plus a single bounded in-flight batch. Flush up to 1,000 observations every 5 seconds. At shutdown, stop accepting new samples and give the existing writer up to 5 seconds to finish its in-flight batch and attempt one final drain. Bound pool checkout and database lock/statement waits for collector writes within the remaining budget, including PostgreSQL pool contention and SQLite busy waits. At the deadline, stop waiting and scheduling writes and emit a loss or unknown-outcome diagnostic. The writer owns its session until its database call actually exits. Never close it from the event loop, start a second writer, or replay a write whose commit outcome is unknown. Execute synchronous database work off the event loop, with a separate repository session. Merge deltas by key before writing and acquire rows in consistent key order. Retry only when an attempt is known to have rolled back and fits the current flush deadline. Discard unresolved batches and mark potential data loss to avoid double counting after ambiguous commits. Log dropped counts at a bounded frequency. Verify shutdown with a held database lock and an exhausted pool where applicable. At one full batch per interval the nominal ceiling is 200 observations per second per worker before database time. Measure burst loss and sustained throughput on both backends and record the results. Treat the ceiling as a sizing assumption. [SQLAlchemy ORM upsert documentation](https://docs.sqlalchemy.org/en/21/orm/queryguide/dml.html#orm-upsert-statements)

## Window and estimation

Assign observations to the UTC minute when the response starts or a synthetic 500 is recorded. Read the current minute and the 1,439 preceding minutes. Use inclusive latency bounds of 5, 10, 25, 50, 75, 100, 150, 200, 300, 500, 750, 1,000, 1,500, 2,500, 5,000, 10,000 and 30,000 ms plus an overflow bucket. Sum counts before selecting rank ceil(0.95 × total). Show the selected finite upper bound or “> 30,000 ms” for overflow. Delete expired minutes once per hour in bounded transactions. The query cutoff excludes expired data between sweeps.

## SQL instrumentation

Time the cursor execution with a monotonic clock. Capture success through the cursor completion hook, and failure through the engine error hook where a timed execution context is present. Consume timing state once, including on failures. Use an allowlisted operation type with an “other” fallback and omit raw exceptions. Mark internal metrics write connections for exclusion and clear the marker before reuse. An execution that enters the cursor hook as a batch is measured once. [SQLAlchemy engine events](https://docs.sqlalchemy.org/en/21/core/events.html)
