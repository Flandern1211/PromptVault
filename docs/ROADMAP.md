# PromptVault Roadmap

_Rebuilt 2026-12-15 from the current `main` (v1.20.0 plus the unreleased changes listed in `docs/CHANGELOG.md`). Replaces the 2025, 2026-07, 2026-11-13 and 2026-12-09 reports, whose completed items are recorded in `docs/CHANGELOG.md` and in git history. Detailed to-do lists for the August 2026 plan live in `docs/archives/IMPROVEMENT_PLAN_2026-08.md`, and each item links to its GitHub issue._

## Shipped

| Area                                                                        | Delivered                                                                                                                   | Where                                              |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Input validation                                                            | Pydantic request models, field limits, tag rules                                                                            | `src/web/models/`                                  |
| Structured logging and audit                                                | No `print()` in `src/`, request IDs, audit events                                                                           | `src/services/logging_service.py`                  |
| Authentication and RBAC                                                     | Argon2id, ES256 tokens with rotation, lockout, session cap, roles                                                           | `docs/AUTHENTICATION_SECURITY.md`                  |
| Two-factor authentication                                                   | TOTP, recovery codes, admin-enforced policy                                                                                 | `specs/009-totp-2fa/`                              |
| Database                                                                    | SQLAlchemy and Alembic, SQLite and PostgreSQL (psycopg v3)                                                                  | `docs/SPECS/SPEC_DATABASE.md`                      |
| Legacy JSON services removed                                                | Retired in PR #63                                                                                                           | `docs/CHANGELOG.md`                                |
| XSS hardening                                                               | `innerHTML` elimination, lint enforcement                                                                                   | `docs/archives/IMPROVEMENT_PLAN_2026-08.md` item 1 |
| Rate limiting beyond auth                                                   | Per-user buckets on prompt, import, export and backup routes                                                                | `docs/RATE_LIMITING.md`                            |
| Prompt sharing                                                              | Read and edit grants, shared-with-me filter                                                                                 | `specs/007-prompt-sharing/`                        |
| Full-text search                                                            | FTS5 on SQLite, tsvector on PostgreSQL; opt-in Partial Search (#142)                                                        | `specs/008-full-text-search/`                      |
| Skill packages                                                              | Multi-file skills next to prompts, browsed and downloaded (#41)                                                             | `specs/011-skill-packages/`                        |
| App shell and navigation                                                    | One shell on every signed-in page, real links, Favorites, Shared and Skills as pages (#150)                                 | `specs/012-app-shell-navigation/`                  |
| Trash with undo                                                             | Prompts and skills move to Trash, purged after 30 days (#145)                                                               | `specs/013-prompt-skill-trash/`                    |
| Library reading pane                                                        | List with a reading pane, a URL per prompt, keyboard browsing (#151)                                                        | `specs/014-library-reading-pane/`                  |
| Keyboard shortcuts and save wording                                         | `/` and Ctrl/Cmd + K to search, shortcuts that avoid browser clashes (#144), "Save changes" without git vocabulary (#156)   | `docs/CHANGELOG.md`                                |
| Themes                                                                      | System, Light and Dark, saved per account (#55)                                                                             | `docs/CHANGELOG.md`                                |
| Release targets                                                             | `make release-dry-run` and `make release` (#52)                                                                             | `Makefile`                                         |
| God-file decomposition                                                      | Frontend and backend splits                                                                                                 | `docs/archives/IMPROVEMENT_PLAN_2026-08.md` item 6 |
| Reading pane complete                                                       | Edit on its own route, History tab, Sharing tab, skills and a raw/rendered toggle in the pane (#152 to #155, #57)           | `docs/CHANGELOG.md`                                |
| Library selection, sorting and pagination                                   | Select mode, bulk move, sorting, auto-loaded pages and bounded backup lists (#158, #54)                                     | `docs/CHANGELOG.md`                                |
| Organize page                                                               | Tags and categories in one place; the manage pages are retired (#159, #274)                                                 | `docs/CHANGELOG.md`                                |
| Account recovery                                                            | Opt-in SMTP password reset, operator recovery command, admin 2FA reset, self-service account deletion (#39, #50, #234)      | `docs/CHANGELOG.md`                                |
| Observability                                                               | Endpoint traffic, p95 latency, error counts and slow-query log for admins (#222)                                            | `specs/015-endpoint-observability/`                |
| Backup and restore integrity                                                | Checksum check, required pre-restore backup, restore keeps its audit entry, backup download and quota (#197, #238, #248)    | `docs/CHANGELOG.md`                                |
| Spec audit fixes                                                            | Specs brought back in sync; login enumeration and timing, import MIME and mode, 404 on hidden prompts closed (#277 to #279) | `docs/SPECS/`                                      |
| Browser end-to-end suite                                                    | Disposable e2e suite, required check, nightly heavy runs (#198, #207)                                                       | `docs/TESTING.md`                                  |
| Documentation portal                                                        | Docusaurus, EN/FR/DE/ES, served from Docker                                                                                 | `docs-portal/`                                     |
| Tag and category management, bulk delete, mobile layout, accessibility pass | Shipped in the 2025 cycle (issues #16, #24, #25, #21)                                                                       | `docs/CHANGELOG.md`                                |

## Now

The audit of 2026-12 left two open bugs. Close them before starting new features.

- **Audit trail for tags and categories** — create, update, delete, merge, bulk and undo write no audit entry (`SEC-003` of `SPEC_TAG_CATEGORY_MANAGEMENT`). [#280](https://github.com/Medenor/PromptVault/issues/280).
- **Legacy JSON migration script** — `migrate_json_to_db.py` fails on the current schema and is not idempotent, yet `README.md` and `docs/DEPLOYMENT.md` still tell users to run it. Decide to repair or retire it first. [#281](https://github.com/Medenor/PromptVault/issues/281).
- **Close the spec audit** — #239 stays open until #280 and #281 are resolved. [#239](https://github.com/Medenor/PromptVault/issues/239).
- **Housekeeping** — close [#54](https://github.com/Medenor/PromptVault/issues/54), delivered by PR #286, and cut the next release from the unreleased changelog.

## Next

- **Prompt analytics dashboard** — owner-scoped usage stats built on the audit log and a `copy` event. [#56](https://github.com/Medenor/PromptVault/issues/56).
- **AI-native prompt tooling** — live token estimate, per-prompt target model and parameters, optional Test Run panel with a user-supplied key. Needs a decision on key handling. [#53](https://github.com/Medenor/PromptVault/issues/53).
- **HTTPS and TLS support** — needs a decision on where TLS ends (app or reverse proxy). [#28](https://github.com/Medenor/PromptVault/issues/28).
- **Update from the admin UI** — host-side updater with backup, verification and rollback. Needs decisions on the host service and supported platforms. [#214](https://github.com/Medenor/PromptVault/issues/214).

## Later

- **Team collaboration, narrowed** — reject saves on a stale version, and refresh the list periodically. Live updates, presence and edit locks are out of scope. [#18](https://github.com/Medenor/PromptVault/issues/18).
- **Export, narrowed** — print-friendly HTML export (PDF through the browser). Third-party integrations are out of scope. [#24](https://github.com/Medenor/PromptVault/issues/24).
- **API, narrowed** — OpenAPI tags and examples, API keys for automation, `/api/v1` only when a breaking change needs it. SDKs and GraphQL are out of scope. [#20](https://github.com/Medenor/PromptVault/issues/20).
- **MCP server** — expose prompts and skills to AI assistants. An idea that needs refinement first. [#215](https://github.com/Medenor/PromptVault/issues/215).

## Out of scope

These requests were reviewed and declined. Each reason is recorded in `.out-of-scope/`:

- Live collaboration over WebSockets, presence and edit locks (`websocket-realtime-collaboration.md`).
- Third-party integrations, social previews, Anki, OPML and QR codes (`third-party-export-integrations.md`).
- Client SDKs, GraphQL, an API gateway and a developer portal (`api-sdks-graphql-and-gateway.md`).
- Product analytics, session recording, funnels and surveys (`product-analytics-and-session-recording.md`).

## Principles for ordering

- Close security and integrity gaps before adding features that widen the attack surface.
- Prefer additive changes that reuse existing repositories and the dual-backend migration pattern.
- Keep every item behind a GitHub issue so progress can be tracked in one place.

## Relationship to other documents

- `docs/archives/IMPROVEMENT_PLAN_2026-08.md` holds the detailed to-do lists and per-item status for the August 2026 plan.
- `docs/CHANGELOG.md` records what shipped in each release.
- `.out-of-scope/` records requests that were declined, and the reasons.
- This roadmap is the single prioritized view. When an item moves, update this file and the linked issue together.
