# Development Workflow

1. Read the relevant service/module and its existing tests before changing anything — tests document expected behavior.
2. Follow established architectural patterns (see [architecture.md](architecture.md)); consider downstream effects.
3. Implement, then update tests to keep coverage ≥85%.
4. Frontend changes: run `npm run typecheck` (TypeScript changes are not live until compiled) and `npm run lint`.
   For changes to visible or announced text, complete the [internationalization checks](frontend.md#internationalization) before considering the work done.
5. Run relevant tests (`make test`, or a targeted `python3 -m pytest`/`npm run test:unit` — see [testing.md](testing.md)) before considering the change done.
6. Complete the [changelog check](#changelog-check) before opening or marking the PR ready.
7. For sharing/validation changes: keep `docs/API_VALIDATION_AND_MONITORING.md` and `docs/VALIDATION_TEST_CHECKLIST.md` aligned, and verify client/server validation parity plus `/api/validation/stats` monitoring.

## Changelog check

For each user- or operator-facing change, add an entry to [Unreleased](../CHANGELOG.md#unreleased)
under the appropriate heading. Describe what changes for the reader and include the issue number
when available. API behavior and audit logging count even when the UI looks the same.

Check the diff against the target branch before opening the PR, marking it ready, and merging it.
If a required entry is missing, add it to the same PR and verify the updated head before merging.
Internal-only changes may omit an entry. Record the reason in the PR description when the omission
could be unclear to reviewers.

## Common Pitfalls

- Don't hardcode file paths — use `os.path.join()` / relative paths.
- Don't skip error handling — wrap I/O and database operations in try/except.
- Don't forget transactions — use database sessions with proper commit/rollback.
- Use the database-backed services (`PromptDataServiceDB`, `BackupServiceDB`) — the legacy JSON-file services have been removed.
- Don't break database migrations — test with both SQLite and PostgreSQL when modifying models (see [python-style.md#alembic-migrations](python-style.md#alembic-migrations)).
- Don't leave `console.log` in committed frontend code.
- Don't skip database session cleanup.

## Fresh worktrees

A new git worktree starts without the files git ignores. Set it up before running tests, and don't search the code for the cause of these errors:

- **`ModuleNotFoundError: No module named 'sqlalchemy'`**: there is no `.venv`. Run `make install-backend` (needs Python 3.14+). Call tools as `.venv/bin/python -m pytest`, not the system `python3`.
- **`SyntaxError: multiple exception types must be parenthesized`** (or other syntax errors in `src/`): `.venv` was built on the wrong Python. `make install-backend` uses whichever `python3` is first on `PATH`, which can be newer than 3.14 (for example 3.15). Check with `.venv/bin/python --version`, then recreate it with `rm -rf .venv && python3.14 -m venv .venv && make install-backend`.
- **`JWT private key not found at .../secrets/jwt/private_key.pem`**: the `secrets/` directory is gitignored, so each worktree has none. Many tests then fail or error (auth, backup router, shell markup). Run `.venv/bin/python scripts/generate_jwt_keys.py` once. It creates throwaway local keys and nothing to commit. Never commit `secrets/`.
- **`node_modules` missing** (frontend work only): run `make install-frontend`.

Do not copy keys from another checkout or from production.
