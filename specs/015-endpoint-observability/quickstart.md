<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

# Quickstart: Verify Endpoint Observability

1. Use a disposable development database. Apply migrations through the repository's normal setup and start the application with `make dev`. Keep the root production Compose stack out of this check.
2. With authentication enabled, sign in as an admin. Generate several successful requests and a controlled 4xx against known routes. Allow the next flush, open the Observability page, and confirm the counts, estimated p95 and last refresh time. Verify direct access as a non-admin.
3. Use controlled integration fixtures for 429, 500, SQL delays, overflow and storage failure. Validate both SQLite and PostgreSQL. Verify the default SQL threshold, configured override and disabled mode against captured logs.
4. Run `make test`, `make lint` and `make e2e E2E_ARGS=<journey-spec-path>` once the feature and tests exist. Record the browser result in the PR and verify migration upgrade and downgrade in isolated databases.
