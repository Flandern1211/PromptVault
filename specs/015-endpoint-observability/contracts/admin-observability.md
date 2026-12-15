<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

# Admin Observability Page Contract

- **Route**: `GET /admin/observability`, linked from the existing admin navigation only when authentication is enabled and the visitor is an administrator. Direct requests follow the existing admin page authorization behavior and disclose no metrics on rejection.
- **Response**: Server-rendered HTML. Each row represents one method and route template and includes total, estimated p95 in milliseconds, 4xx, 5xx and 5xx percentage. Sort by descending 5xx, then descending total. Use method and route as a deterministic final tie-breaker.
- **Window**: Rolling 24 hours at UTC minute precision. Show snapshot time and indicate limited history when collection started inside the window.
- **States**: On successful reads with no traffic, render an explicit empty state. A known collection gap shows an incomplete-data notice. A failed read renders an unavailable state and does not display zeros as measurements.
- **Access and caching**: Use the existing auth and shell context. Mark the response private and non-cacheable. No public metrics endpoint or new browser API is required.

## Approved layout

Use the existing application shell and administrative page hierarchy. Place the 24-hour window and last refresh time directly above the table. On narrow screens, keep horizontal scrolling inside the table region so the page itself stays within the viewport and all columns remain accessible. Use distinct, explicit messages for no traffic, partial history, and unavailable data.
