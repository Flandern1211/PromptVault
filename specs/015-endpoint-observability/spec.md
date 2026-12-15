<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

# Feature Specification: Endpoint Observability

**Feature branch**: `015-endpoint-observability`

**Created**: 2026-12-15

**Status**: Draft

**Input**: Approved decisions in [GitHub issue #222](https://github.com/Medenor/PromptVault/issues/222), a follow-up to #23.

## User Scenarios & Testing

### User Story 1 — Inspect endpoint health (P1)

As an administrator, I want to see which endpoints are slow or failing so I can prioritize investigation.

**Independent test**: Generate known responses and durations across two routes, then sign in as an administrator and inspect the 24-hour table.

1. **Given** a route with 10 requests, including two 4xx and one 5xx, **when** its row is displayed, **then** it shows 10 requests, two 4xx responses, one 5xx response, a 10% server error rate, and an estimated p95.
2. **Given** multiple matching URLs with different resource IDs, **when** the table is refreshed, **then** observations with the same HTTP method and route template share a row.
3. **Given** a signed-out visitor, an authenticated non-admin, or a deployment with authentication disabled, **when** the page is requested directly, **then** no metrics are disclosed and the navigation link is absent for that visitor.

### User Story 2 — Diagnose slow database executions (P1)

As an operator, I want slow executions recorded in application logs so I can investigate latency using the configured threshold.

**Independent test**: Exercise the primary database engine with controlled durations below, equal to, and above the threshold, including a failed execution and a batch.

1. **Given** the default threshold, **when** an execution takes more than 500 ms, **then** the log includes its duration, threshold, operation type, and outcome.
2. **Given** an execution that fails after exceeding the configured threshold, **when** it completes with an error, **then** its log records a failed outcome and contains neither SQL text nor bound parameters.
3. **Given** slow-query logging is explicitly disabled, **when** an execution exceeds 500 ms, **then** no slow-query entry is emitted.

### User Story 3 — Interpret incomplete history (P2)

As an administrator, I want the table to explain how current and complete its history is so I can distinguish missing measurements from an absence of traffic.

**Independent test**: Inspect a fresh installation, collect traffic across two workers, restart them after a flush, and simulate a metrics store failure.

1. **Given** a new deployment with no traffic, **when** an administrator opens the page, **then** it shows an explicit empty state and indicates that less than 24 hours of history are available.
2. **Given** both workers recorded observations in the window, **when** the workers restart after a successful flush, **then** the table still includes the committed observations from both.
3. **Given** a known collection failure, **when** an administrator opens the page, **then** it indicates incomplete or unavailable metrics as appropriate. The collection failure does not alter the user request's outcome.

### Edge Cases

- A recognized route can return 404. An unmatched URL is excluded.
- A rejection before routing, including a rate-limit 429, contributes to the matched route's 4xx count when its method and path identify the route.
- An unhandled exception before headers counts as 500. A streaming response is timed only through its response headers.
- An abrupt shutdown can lose unflushed observations. A full queue drops new measurements and logs the loss.
- An execution equal to the SQL threshold does not generate a slow-query entry.

## Requirements

- **FR-001**: The sole metrics interface for this release MUST be an admin page with a navigation link. Both MUST be available only with authentication enabled and an administrator signed in. Direct access MUST apply the existing admin authorization rules.
- **FR-002**: The system MUST collect application Web and API observations by HTTP method and recognized route template. It MUST exclude static assets, health probes, and unmatched URLs, while attributing identifiable early rejections to their routes.
- **FR-003**: The system MUST measure elapsed time from request entry into PromptVault until response headers are sent. Unhandled exceptions before response start MUST count as 500.
- **FR-004**: The page MUST show request count, estimated p95, 4xx count, 5xx count, and 5xx count divided by total requests for each route with traffic in the window. It MUST sort by descending 5xx count and then descending request count.
- **FR-005**: The page MUST show the last refresh time, an explicit empty state, and an indication when available history spans less than 24 hours. Detectable incompleteness or unavailability MUST be distinguishable from no traffic.
- **FR-006**: The system MUST aggregate observations by UTC minute in the existing application database, combine observations from all workers, and retain committed observations across restarts. The rolling 24-hour window MUST use minute precision, and expired aggregates MUST be purged periodically.
- **FR-007**: The p95 MUST be estimated from latency bucket counts combined across the workers and minutes in the window. Buckets MUST be finer for faster responses, and the page MUST label p95 as estimated.
- **FR-008**: Collection MUST use short batch flushes and a bounded queue. It MUST attempt a final flush at graceful shutdown. If the queue is full, it MUST drop new observations and log the loss. Collection failures MUST allow user requests to proceed.
- **FR-009**: Slow-query logging MUST use a configurable threshold of 500 ms by default and support an explicit disabled setting.
- **FR-010**: For each execution on the primary application database engine exceeding the threshold, the existing application logs MUST record duration, configured threshold, operation type, and outcome. This applies to successes and failures. Entries MUST omit SQL text and bound parameters.
- **FR-011**: A database batch execution MUST be timed as one operation. Internal metric writes MUST be excluded from slow-query logging.

### Key Entities

- **Endpoint** — An HTTP method and recognized application route template.
- **Endpoint aggregate** — Counts of tracked requests, 4xx responses, 5xx responses, and latency observations by bucket for an endpoint and UTC minute.
- **Slow execution event** — Duration, configured threshold, operation type, and outcome for a qualifying execution.

## Success Criteria

- **SC-001**: With a controlled mix of eligible and excluded requests, the admin table matches all expected per-endpoint counts and 5xx rates. Each displayed p95 corresponds to the bucket containing the 95th-percentile observation in the combined distribution.
- **SC-002**: In a two-worker test, committed observations from both workers remain visible after restart and cease contributing once their minute expires. Requests continue to complete when collection fails.
- **SC-003**: Direct requests from signed-out users, signed-in non-admins, and installations with authentication disabled disclose zero metrics.
- **SC-004**: With controlled database timings, each eligible execution strictly above the configured threshold produces one entry, including failures and batches. Below-threshold and equal-threshold executions, internal metrics writes, and executions while logging is disabled produce zero entries.

## Scope Boundaries

Product analytics, session recording, funnel and retention tracking, A/B testing, surveys, and on-call procedures are out of scope. See [the scope decision](../../.out-of-scope/product-analytics-and-session-recording.md).
