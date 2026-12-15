# Contract: `make` Targets (Developer CLI)

**Feature**: `002-makefile-dev-workflows` | **Date**: 2026-07-03

This is the **public interface contract** for the Developer Workflow Makefile.
It defines the exact command surface a contributor types, the behavior each
command guarantees, and the exit-code semantics. The Makefile is the
single entry point; it wraps (never replaces) the canonical commands listed in
`research.md`.

Reference for the underlying target graph and variables: [data-model.md](../data-model.md).

---

## Invocation

```sh
make [target]            # bare `make` == `make help` (default goal)
make <target>            # run a specific target
make help                # discover all targets
```

**Environment overrides**:

- `BACKEND_PORT` — override the backend dev port (default `7870`). The recipe passes it to `run_web.py` as `PORT`; `run_web.py` on its own still defaults to `8003`, but `make dev` never uses that. The Vite proxy reads `BACKEND_PORT` too.
- `FRONTEND_PORT` — override the Vite dev port (default `7873`).
- `.env` is included and exported when present (skipped for `make e2e`). A variable set there overrides one from the shell environment, so pass overrides as make arguments (`make dev BACKEND_PORT=9000`) when `.env` defines the same name.
- `VERSION` — required by `release-prepare` and `release-prepare-dry-run`.
- `E2E_ARGS` — extra Playwright options for `make e2e`.
- `DATABASE_URL` — required by `make test-postgres` (a PostgreSQL test database).

---

## Command surface

| Command         | Variants                              | Guarantees                                                                                                                                                                                                                                |
| --------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `make help`     | —                                     | Lists every target with a one-line description; default action (FR-007). Exit 0.                                                                                                                                                          |
| `make install`  | `install-backend`, `install-frontend` | Installs backend deps (`.venv`, recreated if it holds Python < 3.14, + `pip install -e ".[test,dev,setup]"`) **then** frontend deps (`npm ci`) (FR-001). Idempotent. Exit non-zero on failure.                                                                                  |
| `make dev`      | —                                     | Runs `check-deps`, **fails** (exit 1) with guidance if either port is already in use (`lsof`, else `nc`; skipped when neither exists), runs `npm run build`, then starts the backend (`BACKEND_PORT`, default 7870) **and** the Vite frontend (`FRONTEND_PORT`, default 7873) concurrently. The app is served by the backend; Vite is an asset server only. On Ctrl-C/SIGTERM both are terminated with no orphan (FR-002, FR-010). |
| `make test`     | `test-backend`, `test-frontend`       | Runs `python3 -m pytest` (backend, enforces `--cov-fail-under=85`) **and** `npm run test:unit:coverage` (frontend, enforces `vitest.config.ts` thresholds) (FR-003, FR-004). Fails overall if either fails.                               |
| `make lint`     | `lint-backend`, `lint-frontend`       | Backend (`lint-backend`): `black --check src tests`, `ruff check src tests`, `mypy src`, `pytest --collect-only --no-cov -q`, and a failing check that finds no `print(` call in `src` or `run_web.py` (uses `rg`). Frontend: `npm run lint` + `npm run typecheck` + `npm run format:check` (FR-005). Then `check-file-sizes`. Fails on first violation; clean tree is unmodified.                                                 |
| `make lint-fix` | —                                     | Auto-fixes formatting + auto-fixable lint issues in place (`black`, `ruff check --fix`, `eslint --fix`, `prettier --write`) (US3 scenario 3).                                                                                                                   |
| `make build`    | `build-frontend`, `build-image`       | Produces `dist/static/` (compiled assets) and builds the production `web` image via `docker compose build` (FR-006, FR-008).                                                                                                              |

### Targets added after the original contract

| Command                                                         | Guarantees                                                                                                                                                                                                                                   |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `make check-file-sizes`                                         | Part of `make lint`. Lists `src` files (`.py`, `.ts`, `.html`) over 600 lines. Non-blocking: prints a warning and exits 0.                                                                                                                  |
| `make e2e`                                                      | Requires `check-deps`. Runs `scripts/run_e2e.py`: disposable browser journeys against a fresh local app on port `18770` (fails if that port is taken). `E2E_ARGS` passes Playwright options. `.env` is not loaded.                       |
| `make test-postgres`                                            | Requires `DATABASE_URL` set to a PostgreSQL test database (the name must contain `test`; its schema is reset before each file). Runs the PostgreSQL legs of the files in `PG_TEST_FILES`, one at a time, without coverage.                 |
| `make release-prepare-dry-run VERSION=X.Y.Z`                    | Shows the version bump as a diff and writes nothing (`scripts/release_prepare.py --dry-run`).                                                                                                                                               |
| `make release-prepare VERSION=X.Y.Z`                            | Bumps the version everywhere, then runs the parity and snapshot checks. Fails without `VERSION`.                                                                                                                                            |
| `make release-dry-run`                                          | Runs every release check on `main` and shows what would be published; publishes nothing (`scripts/release_publish.py --dry-run`).                                                                                                           |
| `make release`                                                  | Tags the version in `pyproject.toml` and publishes its GitHub release. Run on `main` after the release PR is merged (`scripts/release_publish.py`).                                                                                         |
| `make docs`                                                     | Runs the docs-portal dev server (`cd docs-portal && npm install && npm run docs:start`).                                                                                                                                                    |
| `make check-runtime`                                            | Verifies `python3` >= 3.14 and that `node` is on the `PATH`. It does not check the Node version and no other target depends on it. Its error text names Node.js 26+.                                                                              |
| `make check-deps`                                               | Verifies `.venv/` and `node_modules/` exist, else tells the contributor to run `make install`. Run by `dev` and `e2e`.                                                                                                                      |

---

## Exit-code contract

| Outcome                                                                        | Exit code                                                                             |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Success (target completed)                                                     | `0`                                                                                   |
| A wrapped canonical command failed (test failure, lint violation, build error) | non-zero (propagated from the failing command)                                        |
| Missing runtime (`python3`/`node` absent or wrong Python version), via `make check-runtime` | non-zero, with a **named, human-readable** error identifying the missing prerequisite (not run automatically by any other target) |
| Missing dependencies (`.venv` / `node_modules` absent) when running `dev` or `e2e` | non-zero, instructing the contributor to run `make install` first                     |
| Port already in use when running `dev`                                         | non-zero, naming the port and how to override it                                       |
| Interrupt (Ctrl-C) during `dev`                                                | exits after terminating all spawned processes (no orphan left)                        |

The aggregate targets (`test`, `lint`, `build`) are implemented so that a
sub-command failure is **surfaced** (not swallowed): the failing stack is named
in the summary before the non-zero exit, satisfying US2 scenario 2 and US3
scenario 1.

---

## Non-goals (out of contract)

- The Makefile does **not** run the production server (that is
  `docker compose up`, the documented deploy path) — `make build` only produces
  artifacts.
- The Makefile does **not** override or change the coverage threshold of either
  stack; it enforces whatever `pytest.ini` / `vitest.config.ts` mandate (see
  [research.md §4](../research.md)).
- The Makefile does **not** modify any existing file, command, or deployment
  definition (additive only, FR-011).

---

## Supported environments

POSIX-compatible systems with GNU/BSD `make`, Python ≥ 3.14, and Node ≥ 26 (the `engines` field of `package.json`; `npm` does not enforce it and `make check-runtime` does not check it).
Native Windows requires a Unix-like shell (WSL / Git Bash). See
`docs/DEVELOPMENT.md` for prerequisites and failure-mode handling (FR-012).
