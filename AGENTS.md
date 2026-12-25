# AGENTS.md

Guidance for any coding agent working in this repository. Hosted on [GitHub](https://github.com/Medenor/PromptVault.git) (not GitHub).

## Overview

PromptVault is a FastAPI web app for organizing, versioning, and managing AI prompts — Git-like version control, backups, sharing, and multi-language support, built with a service-oriented architecture (business logic in `src/services/`, data access in `src/db/repositories/`, web layer in `src/web/`).

## Commands

Use the `Makefile` at the repo root as the canonical command surface (details: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)):

```bash
make dev          # backend (:7870) + frontend (:7873) dev servers
make test         # backend + frontend test suites with coverage gates
make lint         # formatting, lint, and typecheck across both stacks
make lint-fix     # auto-fix formatting and lint issues
make build        # production frontend build + Docker image
```

- **Never manually start uvicorn** or run `docker-compose up` for local dev — always go through `make dev`.
- Python 3.14+ required. `python3 -m pytest` (not bare `pytest`) if you need to run a single suite directly — see [testing.md](docs/agents/testing.md).
- `docker-compose.yml` at the repo root is the user's **live production instance**, not a dev sandbox — read [git-and-docker-safety.md](docs/agents/git-and-docker-safety.md) before running any `docker-compose` command against it.

## Before non-trivial work

Read [git-and-docker-safety.md](docs/agents/git-and-docker-safety.md) — branch/PR requirements and a real production-incident case around the root `docker-compose.yml`.

Every PR with a user- or operator-facing change must update [the Unreleased changelog](docs/CHANGELOG.md#unreleased), including fixes to audit logging. Verify the entry in the PR diff before opening or marking the PR ready, and again before merging. See [the changelog check](docs/agents/workflow-and-pitfalls.md#changelog-check).

For new or changed browser workflows, apply the [end-to-end coverage rules](docs/TESTING.md#maintaining-browser-coverage) in the same PR.

## Reference

| Topic                                                  | File                                                                         |
| ------------------------------------------------------ | ---------------------------------------------------------------------------- |
| System architecture, data model, API endpoints         | [architecture.md](docs/agents/architecture.md), [api.md](docs/agents/api.md) |
| Python conventions, logging, Alembic migrations        | [python-style.md](docs/agents/python-style.md)                               |
| TypeScript, components, Tailwind, i18n                 | [frontend.md](docs/agents/frontend.md)                                       |
| Testing conventions and how to run suites              | [testing.md](docs/agents/testing.md)                                         |
| Git workflow & Docker safety (production compose file) | [git-and-docker-safety.md](docs/agents/git-and-docker-safety.md)             |
| Step-by-step workflow and common pitfalls              | [workflow-and-pitfalls.md](docs/agents/workflow-and-pitfalls.md)             |

Also see: [`docs/TESTING.md`](docs/TESTING.md), [`docs/VERSION_CONTROL.md`](docs/VERSION_CONTROL.md), [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) (Makefile reference), [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md), [`docs/SPECS/`](docs/SPECS/).

Agents driving a pull request after it is opened should follow the repo-local [`steward` skill](.claude/skills/steward/SKILL.md).

## Theme

Profile offers System, Light, and Dark. System follows the OS setting. The authenticated profile API saves the preference, and the same-origin `/static/theme.js` script applies the local copy before first paint.

## Agent skills

### Issue tracker

GitHub Issues in `Medenor/PromptVault`, via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root (not created yet). See `docs/agents/domain.md`.

## License

MPL 2.0 — always add the MPL 2.0 header to new files.
