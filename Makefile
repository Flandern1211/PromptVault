# ==============================================================================
# PromptVault — Developer Workflow Makefile
# ==============================================================================
#
# Single entry point for common development tasks.
# Additive only: wraps existing canonical commands without modifying any
# source file, script, or deployment definition.
#
# Usage:
#   make              # show this help (default)
#   make <target>     # run a specific target
#   make help         # list all targets
#
# See docs/DEVELOPMENT.md for prerequisites, environments, and failure modes.
# ==============================================================================

# ------------------------------------------------------------------------------
# Load .env (if present) so recipes inherit local secrets/config without
# requiring developers to manually export them before running make.
# ------------------------------------------------------------------------------
ifeq (,$(filter e2e,$(MAKECMDGOALS)))
ifneq (,$(wildcard .env))
include .env
export
endif
endif

# ------------------------------------------------------------------------------
# Recipe-time variables
# ------------------------------------------------------------------------------
PYTHON           := .venv/bin/python
VENV_DIR         := .venv
BACKEND_PORT     ?= 7870
FRONTEND_PORT    ?= 7873
PYTEST           := $(PYTHON) -m pytest
# Parallel workers (pytest-xdist); tests isolate through in-memory databases.
# Override with PYTEST_WORKERS=0 to run in one process.
PYTEST_WORKERS   ?= auto
BACKEND_TEST_CMD  = $(PYTEST) -n $(PYTEST_WORKERS)
# Test files with a PostgreSQL leg (skipped unless DATABASE_URL is a PostgreSQL URL).
PG_TEST_FILES    := tests/test_fts_search.py tests/test_fts_snippet.py tests/test_fts_migration.py \
                    tests/test_migration_prompt_legacy_public.py tests/test_migration_prompt_shares.py \
                    tests/test_backup_full_roundtrip.py tests/integration/test_skill_search.py \
                    tests/integration/test_skill_migration.py tests/integration/test_skill_backup_roundtrip.py \
                    tests/integration/test_prompt_versioning_postgres.py \
                    tests/integration/test_replace_lock_postgres.py \
                    tests/integration/test_trash_migration.py tests/integration/test_trash_purge.py \
                    tests/integration/test_trash_visibility.py tests/integration/test_trash_backup_roundtrip.py \
                    tests/integration/test_trash_management.py tests/integration/test_endpoint_metrics_repository.py
FRONTEND_TEST_CMD = npm run test:unit:coverage
COMPOSE          := docker compose

# ------------------------------------------------------------------------------
# Phony declarations (all targets — no file artifacts)
# ------------------------------------------------------------------------------
.PHONY: help \
        check-runtime check-deps \
        install install-backend install-frontend \
        dev \
        test test-backend test-postgres test-frontend e2e \
        lint lint-backend lint-frontend lint-fix check-file-sizes \
        build build-frontend build-image \
        gallery \
        release-prepare release-prepare-dry-run release release-dry-run \
        docs

.DEFAULT_GOAL := help

# ==============================================================================
# Self-documentation
# ==============================================================================

help: ## Show this help message (default target)
	@echo "PromptVault — Developer Workflow"
	@echo ""
	@echo "Usage: make [target]"
	@echo ""
	@echo "Targets:"
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | sed 's/:.*## /|/' | awk -F'|' '{printf "  %-22s %s\n", $$1, $$2}'

# ==============================================================================
# Safety guards
# ==============================================================================

check-runtime: ## Verify required runtimes are available (python3 >= 3.14, node)
	@command -v python3 >/dev/null 2>&1 || { echo "ERROR: python3 is not installed or not in PATH."; echo "       Install Python 3.14+ and retry."; exit 1; }
	@python3 -c "import sys; v=sys.version_info[:2]; exit(0 if v >= (3,14) else 1)" 2>/dev/null || { echo "ERROR: Python >= 3.14 is required (found $$(python3 -c 'import sys; print(f"{sys.version_info.major}.{sys.version_info.minor}")' 2>/dev/null || echo 'unknown'))."; echo "       Upgrade Python and retry."; exit 1; }
	@command -v node >/dev/null 2>&1 || { echo "ERROR: node is not installed or not in PATH."; echo "       Install Node.js 26+ and retry."; exit 1; }

check-deps: ## Verify dependencies are installed (.venv and node_modules exist)
	@if [ ! -d "$(VENV_DIR)" ]; then echo "ERROR: Virtual environment not found ($(VENV_DIR)/)."; echo "       Run 'make install' first."; exit 1; fi
	@if [ ! -d "node_modules" ]; then echo "ERROR: node_modules/ not found."; echo "       Run 'make install' first."; exit 1; fi

# ==============================================================================
# US1 — Fast Onboarding (install + dev)
# ==============================================================================

install-backend: ## Install backend dependencies (create .venv if needed)
	@_recreate=0; \
	if [ ! -d "$(VENV_DIR)" ]; then \
		_recreate=1; \
	elif ! $(PYTHON) -c "import sys; exit(0 if sys.version_info[:2] >= (3,14) else 1)" 2>/dev/null; then \
		echo "Existing $(VENV_DIR)/ has Python < 3.14 — recreating..."; \
		rm -rf $(VENV_DIR); \
		_recreate=1; \
	fi; \
	if [ "$$_recreate" -eq 1 ]; then \
		echo "Creating virtual environment in $(VENV_DIR)/ ..."; \
		python3 -m venv $(VENV_DIR); \
	fi
	@# A venv made by `uv venv` has no pip; add it rather than fail.
	@$(PYTHON) -m pip --version >/dev/null 2>&1 || { echo "No pip in $(VENV_DIR)/ (e.g. created by uv) — installing it..."; $(PYTHON) -m ensurepip --upgrade; }
	$(PYTHON) -m pip install -e ".[test,dev,setup]"

install-frontend: ## Install frontend dependencies (npm ci)
	npm ci

install: install-backend install-frontend ## Install all dependencies (backend then frontend)

dev: ## Start backend + frontend dev servers concurrently (Ctrl-C to stop)
	@$(MAKE) --no-print-directory check-deps
	@echo "Starting development servers..."
	@_conflict=0; \
	if command -v lsof >/dev/null 2>&1; then \
		if lsof -i :$(BACKEND_PORT) -sTCP:LISTEN >/dev/null 2>&1; then \
			echo "ERROR: Port $(BACKEND_PORT) is already in use."; \
			echo "       Stop the other process or run 'BACKEND_PORT=<port> make dev'."; \
			_conflict=1; \
		fi; \
		if lsof -i :$(FRONTEND_PORT) -sTCP:LISTEN >/dev/null 2>&1; then \
			echo "ERROR: Port $(FRONTEND_PORT) is already in use."; \
			echo "       Stop the other process or run 'FRONTEND_PORT=<port> make dev'."; \
			_conflict=1; \
		fi; \
	elif command -v nc >/dev/null 2>&1; then \
		if nc -z localhost $(BACKEND_PORT) 2>/dev/null; then \
			echo "ERROR: Port $(BACKEND_PORT) is already in use."; \
			echo "       Stop the other process or run 'BACKEND_PORT=<port> make dev'."; \
			_conflict=1; \
		fi; \
		if nc -z localhost $(FRONTEND_PORT) 2>/dev/null; then \
			echo "ERROR: Port $(FRONTEND_PORT) is already in use."; \
			echo "       Stop the other process or run 'FRONTEND_PORT=<port> make dev'."; \
			_conflict=1; \
		fi; \
	fi; \
	if [ "$$_conflict" -eq 1 ]; then \
		exit 1; \
	fi
	@echo "Building frontend..."
	@npm run build
	@_pids=""; \
	cleanup() { \
		echo ""; \
		echo "Shutting down dev servers..."; \
		if [ -n "$$_pids" ]; then \
			kill $$_pids 2>/dev/null; \
			wait $$_pids 2>/dev/null; \
		fi; \
		echo "Done."; \
	}; \
	trap cleanup INT TERM EXIT; \
	echo "  Backend:  http://localhost:$(BACKEND_PORT)"; \
	echo "  Frontend: http://localhost:$(FRONTEND_PORT) (asset server only)"; \
	echo "  App:      http://localhost:$(BACKEND_PORT)/"; \
	echo ""; \
	PORT=$(BACKEND_PORT) $(PYTHON) run_web.py & \
	_pids="$$!"; \
	npm run dev & \
	_pids="$$_pids $$!"; \
	echo "Press Ctrl-C to stop both servers."; \
	wait

# ==============================================================================
# US2 — Run the Full Test Suite
# ==============================================================================

e2e: check-deps ## Run disposable browser journeys (E2E_ARGS passes Playwright options)
	@$(PYTHON) scripts/run_e2e.py

gallery: check-deps ## Regenerate the README screenshots in docs/images/gallery (GALLERY_ARGS e.g. '--only main_page')
	@$(PYTHON) scripts/refresh_gallery.py $(GALLERY_ARGS)

test-backend: ## Run backend test suite with coverage (python3 -m pytest)
	$(BACKEND_TEST_CMD)

test-frontend: ## Run frontend test suite with coverage (vitest)
	$(FRONTEND_TEST_CMD)

test-postgres: ## Run the PostgreSQL legs of the backend tests (DATABASE_URL=postgresql://...test-db, resets its schema)
	@test -n "$$DATABASE_URL" || { echo "Set DATABASE_URL to a PostgreSQL test database (its name must contain 'test')."; exit 1; }
	@for f in $(PG_TEST_FILES); do \
	  $(PYTHON) scripts/reset_test_postgres.py || exit 1; \
	  echo "== $$f"; \
	  $(PYTEST) $$f -q --no-cov -p no:cacheprovider || exit 1; \
	done

test: ## Run all test suites (backend + frontend) with coverage gates
	@echo "=== Running full test suite ==="
	@_fail=0; \
	echo ""; \
	echo "--- Backend tests ---"; \
	$(BACKEND_TEST_CMD) || _fail=1; \
	echo ""; \
	echo "--- Frontend tests ---"; \
	$(FRONTEND_TEST_CMD) || _fail=1; \
	echo ""; \
	if [ "$$_fail" -ne 0 ]; then \
		echo "=== RESULT: FAIL (one or more suites failed) ==="; \
		exit 1; \
	else \
		echo "=== RESULT: PASS (all suites passed) ==="; \
	fi

# ==============================================================================
# US3 — Lint and Format
# ==============================================================================

lint-backend: ## Check backend formatting (black --check) + lint (ruff) + typecheck (mypy) + import sanity + no print()
	$(PYTHON) -m black --check src tests
	$(PYTHON) -m ruff check src tests
	$(PYTHON) -m mypy src
	$(PYTEST) --collect-only --no-cov -q
	@if rg -n "print\(" src run_web.py; then \
		echo "Error: print() calls are not allowed in src/ or run_web.py — use the structured logger instead."; \
		exit 1; \
	fi

lint-frontend: ## Check frontend lint + typecheck + formatting
	npm run lint
	npm run typecheck
	npm run format:check

check-file-sizes: ## Warn (non-blocking) on source files exceeding 600 lines, to prevent god-file regrowth
	@_over=$$(find src -type f \( -name '*.py' -o -name '*.ts' -o -name '*.html' \) \
		! -path '*/node_modules/*' \
		-exec sh -c 'lines=$$(wc -l < "$$1"); if [ "$$lines" -gt 600 ]; then echo "$$lines $$1"; fi' _ {} \; \
		| sort -rn); \
	if [ -n "$$_over" ]; then \
		echo "WARNING: the following files exceed 600 lines (soft limit, not enforced):"; \
		echo "$$_over" | awk '{printf "  %6d  %s\n", $$1, $$2}'; \
	fi

lint: lint-backend lint-frontend check-file-sizes ## Run all lint/format checks across both stacks (read-only)

lint-fix: ## Auto-fix formatting and lint issues in place
	$(PYTHON) -m black src tests
	$(PYTHON) -m ruff check --fix src tests
	npm run lint:fix
	npm run format

# ==============================================================================
# US4 — Production Build
# ==============================================================================

build-frontend: ## Build frontend assets (TypeScript + Vite → dist/static/)
	npm run build

build-image: ## Build production Docker image via Compose
	$(COMPOSE) build web

build: build-frontend build-image ## Build all production artifacts (frontend + Docker image)

# ==============================================================================
# Release
# ==============================================================================
# Two steps: `release-prepare` bumps the version in a PR, `release` publishes the
# tag and the GitHub release from main once that PR is merged.

release-prepare-dry-run: ## Show the version bump for VERSION=X.Y.Z (diff only, writes nothing)
	@test -n "$(VERSION)" || { echo "Usage: make release-prepare-dry-run VERSION=X.Y.Z"; exit 1; }
	$(PYTHON) scripts/release_prepare.py --version "$(VERSION)" --dry-run

release-prepare: ## Bump the version everywhere for VERSION=X.Y.Z, then run parity and snapshot checks
	@test -n "$(VERSION)" || { echo "Usage: make release-prepare VERSION=X.Y.Z"; exit 1; }
	$(PYTHON) scripts/release_prepare.py --version "$(VERSION)"

release-dry-run: ## Run every release check on main and show what would be published (publishes nothing)
	$(PYTHON) scripts/release_publish.py --dry-run

release: ## Tag the version in pyproject.toml and publish its GitHub release (run on main after the release PR)
	$(PYTHON) scripts/release_publish.py

# ==============================================================================
# Documentation Portal
# ==============================================================================

docs: ## Run the docs-portal dev server (installation, config, user guide, i18n EN/FR/DE/ES)
	cd docs-portal && npm install && npm run docs:start
