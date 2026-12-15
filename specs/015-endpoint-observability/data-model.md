<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

# Data Model: Endpoint Observability

| Record | Identity | Stored data |
| --- | --- | --- |
| Endpoint minute | UTC minute, HTTP method, route template | Request count, 4xx count, 5xx count |
| Latency bucket count | Endpoint minute identity plus bucket index | Observation count |
| Collection metadata | Singleton | Earliest collection activation and latest observed data-loss minute |

Use integer UTC epoch minutes and a minute-leading index or primary key for range reads and expiry. Store only observed buckets. Use non-negative integer counters sized for concurrent aggregation. No URL values, user identifiers, request payloads or individual timings are persisted.

Commit endpoint totals, histogram deltas and pending loss metadata in one transaction. Each observation increments one request counter and one bucket, and at most one error counter. Concurrent writers add deltas atomically. Build the report in one database statement so endpoint totals, histogram counts, and metadata share the same statement snapshot on PostgreSQL and SQLite. Aggregate totals and histogram independently before joining or returning tagged rows, so a join cannot multiply totals. Return metadata even when the window has no rows. Ignore expired observations before writes, and purge expired rows in bounded batches.

Set activation metadata on startup even with no traffic. Preserve the earliest activation across normal restarts. On queue overflow or discarded batches, record the latest affected minute locally and persist it as soon as the database is writable. Keep the latest affected minute across workers. Report a detected gap while it overlaps the window. A failed store read reports unavailable, and a known local gap can be shown before it is persisted. An abrupt worker exit or outage that prevents persisting a loss marker can leave an undetected gap.

The engine emits slow execution events directly to existing logs. They have no metrics table.
