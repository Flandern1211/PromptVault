<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

# Implementation Plan: Endpoint Observability

**Branch**: `015-endpoint-observability` | **Date**: 2026-12-15 | **Spec**: [spec.md](spec.md)

## Summary

Deliver a server-rendered admin view of rolling endpoint metrics and measure slow SQL executions on the primary engine. HTTP collection enqueues bounded observations. A worker flushes aggregate deltas into the existing database independently of request handling.

## Technical Context

Python 3.14+, FastAPI/Starlette, Jinja templates, SQLAlchemy, Alembic, PostgreSQL and SQLite. Use pytest for request, repository and engine behavior and the disposable Playwright runner for the admin journey. No additional service or runtime dependency. The request path performs no metrics database I/O. Persistent storage scales with active route-minute-bucket combinations, with a 24-hour query window and periodic deletion.

## Constitution Check

- Keep HTTP instrumentation, authorization and rendering in the web layer, aggregation in a service, and ORM persistence in a repository with an Alembic migration.
- Use the existing admin role guard and require authentication to be enabled. Keep request identifiers, SQL text, bound parameters and exception payloads out of new metrics and slow-query logs.
- Keep the page server-rendered and use the existing translation and shell patterns. Any client behavior added during implementation uses TypeScript and typed translation keys.
- Include backend tests and the admin browser journey in the feature PR. Preserve both 85% coverage gates and validate both database backends. Use disposable environments for startup and migration verification.
- Design recheck passed for these constraints. Implementation and coverage remain to be verified.

## Phase 0 — Research

[Research decisions](research.md) resolve the timing seam, storage contention, loss handling, and percentile calculation.

## Phase 1 — Design

1. **Persistence**. Add ORM models in `src/db/models/`, a repository in `src/db/repositories/`, and an Alembic revision. Implement atomic additive updates, snapshot reads and expiry according to the [data model](data-model.md).
2. **Collection**. Add the collector service under `src/services/` and start and stop one writer per worker through `src/web/startup.py`. Add pure ASGI instrumentation under `src/web/middleware/`, wired through `src/web/middleware_setup.py`. Preserve existing request logging and rate-limit behavior. Verify middleware order, route matching and early exits through the normal app entry point.
3. **Admin page**. Follow the existing admin page wiring in `src/web/routers/pages.py`, use the admin shell and navigation, and put the view under `src/web/templates/admin/`. Read through the service and render the [page contract](contracts/admin-observability.md), with the existing localized labels and accessible table patterns.
4. **SQL timing**. Configure the threshold through `src/db/config.py` and attach execution timing to the primary engine in `src/db/session.py`. Reuse existing logging. Update the existing deployment configuration documentation.
5. **Verification**. Use repository, middleware, engine, and browser coverage as mapped in [test-scenarios.md](test-scenarios.md). Run the [quickstart](quickstart.md) in disposable environments.

## Planning outputs

This directory contains the plan, research, data model, admin contract, verification scenarios and quickstart. Task sequencing belongs to `/speckit.tasks`.
