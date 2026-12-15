<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

# Tasks: Endpoint Observability

**Input**: [Specification](spec.md), [plan](plan.md), [research](research.md), [data model](data-model.md), [admin contract](contracts/admin-observability.md), and [verification scenarios](test-scenarios.md).

**Notation**: `[P]` marks tasks that can run concurrently once their prerequisites are available. Test tasks precede implementation for each slice. New file names below are proposed targets.

## Phase 1 — Shared metrics foundation

- [X] T001 Write repository integration tests in `tests/integration/test_endpoint_metrics_repository.py` for concurrent additive updates, snapshot consistency with a second session committing a flush during a report read, a two-worker restart, UTC minute boundaries, retention, and gap metadata. Cover SQLite and PostgreSQL. (FR-006, SC-002)
- [X] T002 Add the mapped endpoint-minute, histogram, and collection metadata records in `src/db/models/endpoint_metrics.py`, register them with the existing model imports, and add an Alembic revision under `alembic/versions/` with reversible schema changes. (FR-006)
- [X] T003 Implement transactional additive updates, a single-statement window snapshot that avoids join fan-out and returns metadata with an empty window, and bounded expiry in `src/db/repositories/endpoint_metrics_repository.py`. Preserve the earliest activation and latest observed gap across workers. (FR-006, FR-007)
- [X] T004 Write collector tests in `tests/unit/test_endpoint_metrics_service.py` for the combined percentile, overflow bucket, queue overflow, confirmed rollback, ambiguous commit, graceful shutdown under lock or pool contention, an in-flight write that outlives the shutdown wait, and expiry cadence. Use controlled clocks and repository failures. (FR-005–FR-008, SC-001, SC-002)
- [X] T005 Implement aggregation, percentile calculation, bounded enqueue, batch flushing and retention scheduling in `src/services/endpoint_metrics_service.py`. Keep synchronous database work off the event loop, avoid replaying ambiguous commits, and carry pending loss markers forward until persistence succeeds. (FR-006–FR-008)
- [X] T006 Wire one collector per worker into the existing app lifecycle in `src/web/startup.py` and `src/web/app.py`. Start collection without waiting for traffic and apply the 5-second shutdown wait and database-side timeout policy in research.md. Keep the in-flight session owned by the writer and log unknown outcomes when the wait expires. Verify that initialization and storage failures do not disrupt request handling. (FR-005, FR-008)

## Phase 2 — US1 · Inspect endpoint health (P1)

**Independent check**: Generate known HTTP responses, open the page as an administrator, and verify counts, rate, percentile and access restrictions.

- [X] T007 [P] [US1] Write HTTP instrumentation tests in `tests/integration/test_endpoint_metrics_http.py` for route normalization, excluded traffic, route precedence, a recognized 404, identifiable early 429 and unmatched requests. Cover streaming response start, pre-header 500, failure after headers, and no double count or request disruption on collection error. (FR-002, FR-003, FR-008)
- [X] T008 [P] [US1] Write page tests in `tests/integration/test_admin_observability.py` for signed-out, non-admin and auth-disabled access, rendering, cache protection, deterministic sorting and expected count/rate output. (FR-001, FR-004, SC-001, SC-003)
- [X] T009 [P] [US1] Extend `tests/journeys/admin.spec.ts` with a disposable admin journey covering navigation, observed traffic and direct non-admin denial. Use shared fixtures and wait for an observable metrics update. (FR-001, FR-004)
- [X] T010 [P] [US1] Implement pure ASGI collection in `src/web/middleware/endpoint_metrics.py` and wire it in `src/web/middleware_setup.py`. Match identifiable early rejections without dispatch, use monotonic response-start timing, preserve existing middleware behavior and enqueue each qualifying response once. (FR-002, FR-003, FR-008)
- [X] T011 [US1] Implement the guarded `GET /admin/observability` route in `src/web/routers/pages.py`, the server-rendered table in `src/web/templates/admin/observability.html`, and the admin navigation entry through the existing shell. Add labels to `src/web/static/locales/` using the existing translation conventions. Read through the metrics service and apply the cache policy from the admin contract. (FR-001, FR-004)

## Phase 3 — US2 · Diagnose slow database executions (P1)

**Independent check**: Use controlled cursor timings to verify successful, failed and batch executions, thresholds, exclusions and safe log fields.

- [X] T012 [P] [US2] Write engine and settings tests in `tests/integration/test_slow_query_logging.py` for default, custom and disabled thresholds, the exact threshold boundary, successful, failed and batch execution, write exclusions, and absence of SQL text and bound parameters. (FR-009–FR-011, SC-004)
- [X] T013 [US2] Add the threshold and explicit disabled value to `src/db/config.py`. Attach timing and safe logging to the primary engine in `src/db/session.py`, with execution-scoped state and an allowlisted operation type. Keep cursor timing separate from fetching and transaction completion. (FR-009, FR-010)
- [X] T014 [US2] Mark internal metrics writes from `src/db/repositories/endpoint_metrics_repository.py` so they bypass slow-query logging, and verify marker cleanup on connection reuse and error paths. Measure each cursor batch once. (FR-011)
- [X] T015 [US2] Document the setting, default, disabled value and event fields in `docs/DEPLOYMENT.md`. (FR-009–FR-011)

## Phase 4 — US3 · Interpret incomplete history (P2)

**Independent check**: Open the page before any traffic, then after a durable flush and worker restart, and during a simulated collection failure.

- [X] T016 [US3] Extend `tests/integration/test_admin_observability.py` with empty, limited-history, recovered gap, unavailable read, and expired-gap scenarios. Verify the last refresh timestamp and distinguish unavailable data from an empty successful read. (FR-005, SC-002)
- [X] T017 [US3] Surface collection activation, detected loss and read availability from `src/services/endpoint_metrics_service.py` through `src/web/routers/pages.py` and `src/web/templates/admin/observability.html`. Localize state labels under `src/web/static/locales/`. (FR-005, FR-008)

## Phase 5 — Release verification

- [X] T018 Validate Alembic upgrade and downgrade in isolated SQLite and PostgreSQL databases, and run the cross-worker and failure scenarios in [test-scenarios.md](test-scenarios.md). Measure sustained flush throughput and burst drops per worker against the nominal 200 observations/s ceiling. Record the database matrix, capacity measurements and results in the PR. (SC-001, SC-002, SC-004)
- [ ] T019 Run `make test`, `make lint` and `make e2e E2E_ARGS=tests/journeys/admin.spec.ts`. Check the repository coverage gates and record the browser result in the PR. (SC-001–SC-004)

## Dependencies and delivery order

- **Foundation**: T001 → T002 → T003. T004 precedes T005, which also needs T003. T006 follows T005.
- **US1**: T007–T009 can be prepared independently. T010 follows T006 and T007. T011 follows T008–T010 and uses the existing admin shell.
- **US2**: T012 can run in parallel with foundation and US1 work. T013 follows T012. T014 needs T003 and T013. T015 follows T013–T014 so the documented values match the configuration.
- **US3**: T016 follows T011 because it extends the same page tests. T017 follows T016 and uses the foundation's persisted collection metadata.
- **Release**: T018 and T019 follow the story work. Both P1 stories are required for the ticket's done condition, and US3 completes the approved empty and failure states.
