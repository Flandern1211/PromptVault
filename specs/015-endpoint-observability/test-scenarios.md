<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

# Verification Scenarios

| Coverage | Scenario | Spec |
| --- | --- | --- |
| Browser journey in `tests/journeys` | Admin visits the page through navigation after generating traffic and sees the table. Non-admin gets no navigation entry and cannot access the URL directly. | FR-001, FR-004 |
| App integration | Check signed-out and auth-disabled access, normalized URLs, literal route precedence, 429 before routing, recognized 404, unmatched exclusions, pre-header 500 and streaming header timing. | FR-001–003 |
| Report and repository | Use a fake clock and known distributions to verify boundary minutes, histogram rank and overflow, sort, empty and partial states, and a failed read. | FR-004–007 |
| Cross-worker and database integration | Update overlapping keys using independent sessions on PostgreSQL and SQLite, restart after flush, commit a concurrent flush during a report read, verify the entire report is from one snapshot including metadata, and verify expiry. | FR-006–008 |
| Collector fault injection | Force overflow, failed writes, ambiguous commit, a held database lock, and pool exhaustion where applicable. Verify the shutdown wait ends on budget even when an in-flight write has not returned, with writer-owned session cleanup and no second flush racing it. Verify requests still complete, confirmed data is not double counted, and detectable loss is visible after recovery. | FR-005, FR-008 |
| Engine integration | Check strict threshold, custom threshold, disabled mode, success, failure and batch paths. Assert that internal metric writes and SQL contents are absent from slow-query logs. | FR-009–011 |
