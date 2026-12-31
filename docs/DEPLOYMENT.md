# PromptVault Deployment Guide

This guide covers deploying PromptVault with database support using Docker, Docker Compose, or manual deployment.

## Table of Contents

- [🚀 Automated Setup (Recommended)](#-automated-setup-recommended)
  - [Setup Wizard Modes](#setup-wizard-modes)
  - [Quick Setup](#quick-setup)
  - [Advanced Setup](#advanced-setup)
  - [Component Setup](#component-setup)
  - [Non-Interactive Setup](#non-interactive-setup)
- [⚠️ Pre-Deployment Checklist](#-pre-deployment-checklist)
- [Quick Start with Docker Compose](#quick-start-with-docker-compose)
- [JWT Key Generation](#jwt-key-generation)
- [Docker Deployment](#docker-deployment)
- [Manual Deployment](#manual-deployment)
- [Environment Configuration](#environment-configuration)
- [Database Setup](#database-setup)
- [Migration from JSON](#migration-from-json)
- [Health Checks](#health-checks)
- [Troubleshooting](#troubleshooting)

---

## 🚀 Automated Setup (Recommended)

PromptVault includes a comprehensive setup wizard that automates the entire deployment process, from JWT key generation to application startup. This is the **fastest and most reliable** way to deploy PromptVault.

### Prerequisites

- Docker and Docker Compose installed
- Python 3.14+ installed
- Git installed

### Setup Wizard Modes

The setup wizard provides three modes to match your needs:

#### Quick Setup

Perfect for development and testing. Gets you running in under 5 minutes with sensible defaults:

```bash
pip install -e ".[setup]"   # installs the wizard's dependencies (click, rich, httpx)
python scripts/setup/setup.py --quick
```

**What it does:**

- ✅ Generates JWT keys (ES256) automatically
- ✅ Creates development configuration (SQLite database)
- ✅ Initializes database and runs migrations
- ✅ Prompts for admin user credentials
- ✅ Starts all services (web, database, Redis)
- ✅ Verifies health and displays access information

**Access:** http://localhost:8001

#### Advanced Setup

Full customization for production deployments:

```bash
python scripts/setup/setup.py --advanced
```

**What it configures:**

- JWT key generation (with custom paths)
- Environment configuration (development vs production profiles)
- Database selection (PostgreSQL or SQLite)
- Security settings (passwords, rate limiting, session management)
- Email configuration (SMTP for password reset)
- Admin user creation
- Full deployment with health checks

**Production features:**

- PostgreSQL with connection pooling
- Strict password policies
- Rate limiting enabled
- Full audit logging
- Email notifications

#### Component Setup

Run individual setup components independently:

```bash
# JWT keys only
python scripts/setup/setup.py --component jwt

# Environment configuration only
python scripts/setup/setup.py --component env

# Database setup only
python scripts/setup/setup.py --component database

# Deployment only
python scripts/setup/setup.py --component deploy
```

**Use cases:**

- Regenerate JWT keys
- Update environment configuration
- Re-run database migrations
- Redeploy without changing configuration

#### Non-Interactive Setup

For CI/CD pipelines and automation:

```bash
# Quick setup without prompts
python scripts/setup/setup.py --quick --non-interactive

# Advanced setup with config file
python scripts/setup/setup.py --config config.yaml --non-interactive
```

**Example config.yaml:**

```yaml
profile: production

jwt:
  output_dir: secrets/jwt
  regenerate: false
  backup: true

database:
  type: postgresql
  host: localhost
  port: 5432
  name: promptvault
  user: promptvault

environment:
  ENVIRONMENT: production
  LOG_LEVEL: WARNING

admin:
  create: true
  username: admin
  email: admin@example.com

deploy:
  rebuild: false
  skip_backup: false
  wait_timeout: 120
```

### Individual Setup Scripts

You can also use the individual setup scripts directly:

**JWT Key Generation:**

```bash
# Generate keys with defaults
python scripts/setup/setup_jwt.py

# Validate existing keys
python scripts/setup/setup_jwt.py --validate-only

# Force regeneration with backup
python scripts/setup/setup_jwt.py --force --backup
```

**Environment Configuration:**

```bash
# Interactive configuration
python scripts/setup/setup_env.py

# Use development profile
python scripts/setup/setup_env.py --profile development

# Use production profile
python scripts/setup/setup_env.py --profile production

# Validate existing .env
python scripts/setup/setup_env.py --validate-only
```

**Database Setup:**

```bash
# SQLite setup
python scripts/setup/setup_database.py --type sqlite --non-interactive

# PostgreSQL setup
python scripts/setup/setup_database.py --type postgresql \
    --host localhost --port 5432 \
    --database promptvault --user promptvault

# Migrations only
python scripts/setup/setup_database.py --migrate-only

# With admin user creation
python scripts/setup/setup_database.py --type sqlite --create-admin
```

**Deployment:**

```bash
# Full deployment
python scripts/setup/deploy.py

# Dry run (test without executing)
python scripts/setup/deploy.py --dry-run

# Skip backup and migrations
python scripts/setup/deploy.py --skip-backup --skip-migrations

# Rollback to previous state
python scripts/setup/deploy.py --rollback
```

### Troubleshooting

If you encounter issues with the automated setup:

1. **Check Prerequisites:** Ensure Docker, Docker Compose, and Python 3.14+ are installed
2. **View Logs:** Check `.setup_state.json` for the last completed step
3. **Resume Setup:** The wizard can resume from the last checkpoint
4. **Component Retry:** Run individual components to isolate issues
5. **Manual Fallback:** Use the manual installation method below

For detailed troubleshooting, see **[Troubleshooting Guide](TROUBLESHOOTING.md)**.

---

## ⚠️ Pre-Deployment Checklist

**BEFORE upgrading PromptVault to a new version, ALWAYS:**

### 1. **Backup Your Database** (CRITICAL)

```bash
# PostgreSQL backup (-T: no pseudo-terminal, which would corrupt a piped dump)
docker-compose exec -T db pg_dump -U promptvault -d promptvault --verbose | gzip > \
  data/backups/promptvault-backup-$(date +%Y%m%d_%H%M%S).sql.gz

# SQLite backup (if applicable)
cp data/promptvault.db data/backups/promptvault-backup-$(date +%Y%m%d_%H%M%S).db
```

### 2. **Verify Backup Integrity**

```bash
# Restore the newest backup into a throwaway database inside the db container
# (no psql needed on the host, and the live database is not touched)
BACKUP=$(ls -t data/backups/promptvault-backup-*.sql.gz | head -1)
docker-compose exec -T db psql -U promptvault -d postgres -c "CREATE DATABASE test_promptvault;"
gunzip -c "$BACKUP" | docker-compose exec -T db psql -U promptvault -d test_promptvault -q
docker-compose exec -T db psql -U promptvault -d test_promptvault -tAc "SELECT COUNT(*) FROM prompts;"
docker-compose exec -T db psql -U promptvault -d postgres -c "DROP DATABASE test_promptvault;"

# Verify file size (should be reasonable, not empty)
ls -lh "$BACKUP"
```

The prompt count must match the live database. `psql` inside the `db` container connects over the local socket, which the `postgres` image trusts without a password. That is convenient here, but it also means a `psql` test run inside the `db` container can never prove that a password is correct (see [Changing the Database Password](#changing-the-database-password)).

### 3. **Document Current State and Tag the Running Image**

```bash
# Save the running image's tag so a rollback does not need a rebuild.
# Use the container's image ID: the `:latest` tag may already point at a newer build.
docker tag "$(docker inspect promptvault-web --format '{{.Image}}')" promptvault-web:pre-update

# Save the image list and the compose configuration
docker-compose images > backup_images_$(date +%Y%m%d).txt
docker-compose config > backup_compose_$(date +%Y%m%d).yml
chmod 600 backup_compose_*.yml
```

`docker-compose config` prints the resolved configuration, **including `POSTGRES_PASSWORD` in clear text**. Keep that file private (`chmod 600`), never commit it, and delete it once the update is verified.

### 4. **Test Migration Path**

```bash
# Never deploy directly to production first
# Always test on staging/dev environment first
docker-compose -f docker-compose.test.yml up -d
docker-compose -f docker-compose.test.yml exec web alembic upgrade head
```

### 5. **Review Release Notes**

Check `CHANGELOG.md` for breaking changes or migration instructions specific to your target version.

### Disaster Recovery - Restore from Backup

If something goes wrong after upgrade:

```bash
# Stop application
docker-compose stop web

# Restore database from backup
docker-compose exec -T db psql -U promptvault postgres -c "DROP DATABASE promptvault;"
docker-compose exec -T db psql -U promptvault postgres -c "CREATE DATABASE promptvault;"
gunzip -c data/backups/promptvault-backup-YYYYMMDD_HHMMSS.sql.gz | \
  docker-compose exec -T db psql -U promptvault -d promptvault

# Restart application
docker-compose up -d web

# Verify restoration
docker-compose exec -T db psql -U promptvault -d promptvault -c "SELECT COUNT(*) FROM prompts;"
```

---

## 📦 Updating PromptVault

### Pre-Update Requirements

**BEFORE updating to a new version:**

1. ✅ Read `CHANGELOG.md` for breaking changes or migration notes
2. ✅ Backup your database (see Pre-Deployment Checklist above)
3. ✅ Test on staging environment first (if available)
4. ✅ Plan for potential downtime (usually < 5 minutes)

### Update with Docker Compose (Recommended)

Run this from the existing production checkout. The commands assume you started the stack with `.env.production`. If you used a different environment file or Compose project name, use the same file and project name throughout. The update recreates `web` and `docs` while the running PostgreSQL and Redis services stay in place.

Replace `vX.Y.Z` with the release tag you want to deploy. Stop if any command fails.

```bash
(
set -euo pipefail

# Back up PostgreSQL and keep the running images for rollback.
mkdir -p data/backups
backup="data/backups/promptvault-backup-$(date +%Y%m%d_%H%M%S).sql.gz"
docker compose --env-file .env.production exec -T db pg_dump -U promptvault -d promptvault | gzip > "$backup"
gzip -t "$backup"
docker tag "$(docker inspect promptvault-web --format '{{.Image}}')" promptvault-web:pre-update
docker tag "$(docker inspect promptvault-docs --format '{{.Image}}')" promptvault-docs:pre-update

# Build and deploy the selected release.
git fetch origin tag vX.Y.Z
git switch --detach vX.Y.Z
docker compose --env-file .env.production build web docs
docker compose --env-file .env.production up -d --no-deps web docs
docker compose --env-file .env.production exec -T web alembic upgrade head

# Verify the app can reach PostgreSQL and is at the migration head.
docker compose --env-file .env.production exec -T web alembic current
curl -fsS http://localhost:8001/api/health
docker compose --env-file .env.production exec -T web python -c "import importlib.metadata as m; print(m.version('promptvault'))"
)
```

`alembic current` should report `(head)`, and the installed version should match the selected tag. Open the portal at <http://localhost:7876/release-notes/> and check that it shows the new version.

### Manual Deployment Update

If running without Docker Compose:

```bash
# 1. Pull latest code
git pull origin main

# 2. Backup database
pg_dump -U promptvault -d promptvault | gzip > backup-$(date +%Y%m%d_%H%M%S).sql.gz

# 3. Install dependencies (in case requirements changed)
source venv/bin/activate
pip install -e . --upgrade

# 4. Run migrations
alembic upgrade head

# 5. Restart application
systemctl restart promptvault
# or manually:
# pkill -f "python run_web.py"
# python run_web.py &
```

### Verify Update Success

The health endpoint checks that the web process responds. To verify database access, run Alembic from the web container using the same connection settings as the app.

```bash
curl -fsS http://localhost:8001/api/health
docker compose --env-file .env.production exec -T web alembic current
docker compose --env-file .env.production logs --tail=30 web
```

If Alembic reports `password authentication failed`, check that the web container was created with the production environment file and that it contains the existing database password. Recreate only `web` with the correct settings, then rerun the migration and check its revision.

```bash
docker compose --env-file .env.production up -d --no-deps web
docker compose --env-file .env.production exec -T web alembic upgrade head
docker compose --env-file .env.production exec -T web alembic current
```

### Troubleshooting Update Issues

#### Rollback to Previous Version

If the update causes critical issues, use the web and docs images tagged before the update. Do **not** roll back by checking out the old commit and rebuilding with `--no-cache`: the image installs dependencies with `pip install -e .`, which resolves them again and ignores `uv.lock`, so the result can differ from the image you ran before. Some releases cannot be rebuilt at all: any image built from the 1.16.0 source crashes on PostgreSQL with `No module named 'psycopg'` (fixed in 1.17.0).

```bash
# 1. Restore the previous web and docs images and recreate the containers without rebuilding
docker tag promptvault-web:pre-update promptvault-web:latest
docker tag promptvault-docs:pre-update promptvault-docs:latest
docker compose --env-file .env.production up -d --no-build --no-deps web docs

# 2. Verify
docker compose --env-file .env.production logs --tail=20 web
docker exec promptvault-web python -c "import importlib.metadata as m; print(m.version('promptvault'))"
```

Restore the database only if the update ran database migrations (check the release's section in `CHANGELOG.md`; many releases have none). Restoring replaces **all** data written since the backup:

```bash
docker compose --env-file .env.production stop web
docker compose --env-file .env.production exec -T db psql -U promptvault postgres -c "DROP DATABASE promptvault;"
docker compose --env-file .env.production exec -T db psql -U promptvault postgres -c "CREATE DATABASE promptvault;"
gunzip -c data/backups/promptvault-backup-YYYYMMDD_HHMMSS.sql.gz | \
  docker compose --env-file .env.production exec -T db psql -v ON_ERROR_STOP=1 -U promptvault -d promptvault
docker compose --env-file .env.production up -d --no-build --no-deps web
```

If you have no tagged image, check out the previous release tag (`git checkout vX.Y.Z`, not a commit hash) and rebuild with `docker compose --env-file .env.production build`, then check the result as in step 2. Docker's layer cache may reuse the old dependencies, but nothing guarantees it, so confirm the version and that the app starts before you rely on it.

---

## ⚠️ Permissions & Non-Root Containers (PostgreSQL, Redis, Web)

Recent versions of PromptVault run all services as **non-root users** inside their containers:

- `web` → runs as `appuser` (UID 1000)
- `db` → runs as `postgres` (UID 70)
- `redis` → runs as `redis` (UID 999)

This improves security, but if you are **upgrading from an older deployment** where containers previously ran as `root`, your existing Docker volumes may contain files owned by root.  
This can lead to errors such as:

```text
permission denied
attempt to write a readonly database
could not open file ...: Permission denied
```

### 1. Check your volume names

List existing volumes:

```bash
docker volume ls
```

Typical PromptVault-related volume names:

- `postgres_data` or `promptvault_postgres_data`
- `redis_data` or `promptvault_redis_data`

### 2. Fix PostgreSQL volume permissions (UID 70)

```bash
docker run --rm -it \
  -v postgres_data:/var/lib/postgresql/data \
  --user 0 alpine sh -c 'chown -R 70:70 /var/lib/postgresql/data'
```

If your volume is prefixed (e.g., `promptvault_postgres_data`):

```bash
docker run --rm -it \
  -v promptvault_postgres_data:/var/lib/postgresql/data \
  --user 0 alpine sh -c 'chown -R 70:70 /var/lib/postgresql/data'
```

### 3. Fix Redis volume permissions (UID 999)

```bash
docker run --rm -it \
  -v redis_data:/data \
  --user 0 alpine sh -c 'chown -R 999:999 /data'
```

Or with a prefixed volume:

```bash
docker run --rm -it \
  -v promptvault_redis_data:/data \
  --user 0 alpine sh -c 'chown -R 999:999 /data'
```

### 4. Fix bind-mounted ./data directory for the web container

If you mount a local directory into `/app/data`, it must be writable by the non-root user in the container:

```bash
# Match your local user (Linux or macOS)
chown -R $(id -u):$(id -g) ./data

# Or a more permissive alternative (dev only)
chmod -R 770 ./data
```

### 5. Restart services

After fixing permissions, restart the stack:

```bash
docker-compose down
docker-compose up -d
```

Fresh installations with new volumes do not require this step — everything will be created with correct ownership automatically.

---

## Quick Start with Docker Compose

The fastest way to get PromptVault running with PostgreSQL:

### Important: Generate JWT Keys First

Before starting, you MUST generate JWT keys locally. See [JWT Key Generation](#jwt-key-generation) section for detailed instructions.

```bash
# Quick key generation
mkdir -p secrets/jwt
openssl ecparam -name prime256v1 -genkey -noout -out secrets/jwt/private_key.pem
openssl ec -in secrets/jwt/private_key.pem -pubout -out secrets/jwt/public_key.pem
```

### 1. Clone and Configure

```bash
git clone <repository-url>
cd PromptVault

# Create environment file
cp .env.example .env

# Add a strong database password (.env.example has no POSTGRES_PASSWORD line, and
# Docker Compose silently falls back to "changeme" when it is missing)
echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)" >> .env
nano .env
```

`.env.example` is a **development** template (`ENVIRONMENT=development`). Docker Compose passes some of its values to the containers, so for a production server create a separate `.env.production` instead, see [Production Environment File](#production-environment-file).

### 2. Start Services

```bash
# Start PostgreSQL and PromptVault
docker-compose up -d

# View logs
docker-compose logs -f web

# Check status
docker-compose ps
```

### 3. Run Migrations

```bash
# Run database migrations
docker-compose exec web alembic upgrade head

# (Optional) Migrate from JSON
docker-compose exec web python scripts/migrate_json_to_db.py
```

### 4. Access Application

- **Web UI**: <http://localhost:8001>
- **API**: <http://localhost:8001/api>
- **Health Check**: <http://localhost:8001/api/health>

### 5. Stop Services

```bash
# Stop services
docker-compose down

# Stop and remove data
docker-compose down -v
```

---

## JWT Key Generation

### Security Warning ⚠️

**NEVER commit JWT keys to Git!** Keys must be:

- ✅ Generated locally on each deployment
- ✅ Stored in `secrets/jwt/` (ignored by .gitignore)
- ✅ Backed up in a secure location
- ❌ NEVER committed to version control
- ❌ NEVER shared in email or chat
- ❌ NEVER exposed in logs or error messages

### Generate JWT Keys

Generate ES256 (ECDSA P-256) keys for JWT signing:

```bash
# Generate private key
openssl ecparam -name prime256v1 -genkey -noout -out secrets/jwt/private_key.pem

# Generate public key
openssl ec -in secrets/jwt/private_key.pem -pubout -out secrets/jwt/public_key.pem

# Verify keys
ls -la secrets/jwt/
```

### Docker Compose Setup

If using Docker Compose, mount the keys as a volume:

```yaml
# docker-compose.yml
services:
  web:
    volumes:
      - ./secrets/jwt:/app/secrets/jwt:ro # Read-only mount
```

### Manual Setup

For manual deployment:

```bash
# 1. Generate keys
mkdir -p secrets/jwt
openssl ecparam -name prime256v1 -genkey -noout -out secrets/jwt/private_key.pem
openssl ec -in secrets/jwt/private_key.pem -pubout -out secrets/jwt/public_key.pem

# 2. Set permissions (secure)
chmod 600 secrets/jwt/private_key.pem
chmod 644 secrets/jwt/public_key.pem

# 3. Configure environment
echo "JWT_PRIVATE_KEY_PATH=$(pwd)/secrets/jwt/private_key.pem" >> .env
echo "JWT_PUBLIC_KEY_PATH=$(pwd)/secrets/jwt/public_key.pem" >> .env

# 4. Verify
cat .env | grep JWT
```

### Rotate Keys (Emergency)

If keys are compromised:

```bash
# 1. Generate new keys
rm secrets/jwt/*.pem
openssl ecparam -name prime256v1 -genkey -noout -out secrets/jwt/private_key.pem
openssl ec -in secrets/jwt/private_key.pem -pubout -out secrets/jwt/public_key.pem

# 2. Restart application
docker-compose restart web
# or
sudo systemctl restart promptvault

# 3. Force logout all users (requires admin token)
curl -X POST http://localhost:8001/api/admin/sessions -H "Authorization: Bearer <admin_token>"

# 4. Backup old keys (safe location)
tar czf /secure/backup/jwt_keys_$(date +%Y%m%d_%H%M%S).tar.gz secrets/jwt/
```

---

## TOTP 2FA Encryption Key

Two-factor authentication (TOTP) secrets are encrypted at rest with AES-256-GCM,
using a key derived from `TOTP_ENCRYPTION_KEY`. This is a server-held secret
(not a user passphrase) — required if any user enables 2FA.

### Security Warning ⚠️

**NEVER commit `TOTP_ENCRYPTION_KEY` to Git!** Treat it like `JWT_PRIVATE_KEY_PATH`:

- ✅ Generated locally on each deployment
- ✅ Stored only in `.env` / your secrets manager
- ✅ Backed up in a secure location
- ❌ NEVER committed to version control
- ❌ NEVER exposed in logs or error messages
- ❌ NEVER rotated without a migration plan — rotating this key invalidates all existing TOTP enrollments (see below)

### Generate the Key

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(32))"
echo "TOTP_ENCRYPTION_KEY=<generated-value>" >> .env
```

### Rotate Key (Emergency)

Rotating `TOTP_ENCRYPTION_KEY` makes existing `totp_credentials` rows
undecryptable. There is no in-place re-encryption path in v1 — rotation
requires disabling 2FA for all currently-enrolled users (deleting their
`totp_credentials`/`totp_recovery_codes` rows) before the key changes, then
asking them to re-enroll.

---

## Docker Deployment

### Build Image

```bash
# Build the Docker image
docker build -t promptvault:latest .

# View image
docker images | grep promptvault
```

### Run with SQLite (Development)

```bash
# Run with SQLite database
docker run -d \
  --name promptvault \
  -p 8001:8000 \
  -v $(pwd)/data:/app/data \
  -e DATABASE_URL=sqlite:///./data/promptvault.db \
  promptvault:latest

# View logs
docker logs -f promptvault

# Run migrations
docker exec promptvault alembic upgrade head
```

### Run with PostgreSQL (Production)

```bash
# 1. Start PostgreSQL
docker run -d \
  --name promptvault-db \
  -e POSTGRES_DB=promptvault \
  -e POSTGRES_USER=promptvault \
  -e POSTGRES_PASSWORD=secure_password \
  -v postgres_data:/var/lib/postgresql/data \
  -p 5432:5432 \
  postgres:15-alpine

# 2. Start PromptVault
docker run -d \
  --name promptvault \
  --link promptvault-db:db \
  -p 8001:8000 \
  -v $(pwd)/data:/app/data \
  -e DATABASE_URL=postgresql://promptvault:secure_password@db:5432/promptvault \
  promptvault:latest

# 3. Run migrations
docker exec promptvault alembic upgrade head
```

---

## Manual Deployment

### Prerequisites

- Python 3.14+
- PostgreSQL 15+ (for production) or SQLite (for development)
- Git

### 1. Install Dependencies

```bash
# Clone repository
git clone <repository-url>
cd PromptVault

# Create virtual environment
python3.14 -m venv venv
source venv/bin/activate  # On Windows: venv\Scripts\activate

# Install dependencies
pip install -e .
```

### 2. Configure Environment

```bash
# Copy example environment file
cp .env.example .env

# Edit configuration
nano .env
```

**For PostgreSQL:**

```env
DATABASE_URL=postgresql://username:password@localhost:5432/promptvault
DB_POOL_SIZE=20
DB_POOL_TIMEOUT=30
ENVIRONMENT=production
LOG_LEVEL=INFO
```

**For SQLite:**

```env
DATABASE_URL=sqlite:///./data/promptvault.db
ENVIRONMENT=development
LOG_LEVEL=DEBUG
```

### 3. Setup Database

**PostgreSQL:**

```bash
# Create database
createdb -U postgres promptvault

# Create user
psql -U postgres -c "CREATE USER promptvault WITH PASSWORD 'secure_password';"
psql -U postgres -c "GRANT ALL PRIVILEGES ON DATABASE promptvault TO promptvault;"
```

**SQLite:**

```bash
# Create data directory
mkdir -p data
```

### 4. Run Migrations

```bash
# Initialize Alembic (if not already done)
alembic upgrade head

# Verify migration
python -c "from src.db.session import engine; from src.db.base import Base; print(Base.metadata.tables.keys())"
```

### 5. Migrate from JSON (Optional)

If you have existing JSON data:

```bash
# Backup existing data
cp data/prompts.json data/prompts.json.backup

# Run migration script
python scripts/migrate_json_to_db.py

# Verify migration
python scripts/test_db_operations.py
```

### 6. Start Application

```bash
# Development mode (with auto-reload)
uvicorn src.web.app:app --host 0.0.0.0 --port 8003 --reload

# Production mode
uvicorn src.web.app:app --host 0.0.0.0 --port 8003 --workers 4
```

---

## Environment Configuration

### Required Variables

| Variable       | Description                | Default                           |
| -------------- | -------------------------- | --------------------------------- |
| `DATABASE_URL` | Database connection string | `sqlite:///./data/promptvault.db` |

### Optional Variables

| Variable                     | Description                                                    | Default                |
| ---------------------------- | -------------------------------------------------------------- | ---------------------- |
| `DB_POOL_SIZE`               | Connection pool size (PostgreSQL only)                         | `20`                   |
| `DB_POOL_TIMEOUT`            | Pool timeout in seconds                                        | `30`                   |
| `DB_POOL_RECYCLE`            | Connection recycle time in seconds                             | `3600`                 |
| `DB_ECHO`                    | Enable SQL query logging                                       | `false`                |
| `API_DOCS_ENABLED`           | Expose Swagger UI, ReDoc, and the OpenAPI schema               | Off in production      |
| `ENVIRONMENT`                | Environment (development/testing/production)                   | `development`          |
| `LOG_LEVEL`                  | Logging level                                                  | `INFO`                 |
| `AUDIT_LOG_LEVEL`            | Audit log level                                                | `INFO`                 |
| `DATA_DIR`                   | Data directory path                                            | `./data`               |
| `BACKUP_STORAGE_QUOTA_BYTES` | Backup storage quota used by monitoring, which warns above 90% | `10737418240` (10 GiB) |
| `DISABLE_RATE_LIMITING`      | Disable rate limiting (dev/test only)                          | `false`                |

`DB_SLOW_QUERY_THRESHOLD_MS` defaults to `500` milliseconds. Set it to `0` to
disable slow-query logging.

Slow database executions emit a `db.query.slow` warning with `duration_ms`,
`threshold_ms`, `operation` and `outcome`. Timing covers the cursor execution
and treats a cursor batch as one operation. Logs omit SQL text, bound
parameters and exception details. Endpoint metrics writes are excluded.

### Anonymous Mode

With `AUTH_ENABLED=false`, anyone who can reach the app can view private
prompts, access backups and create backups without signing in. At startup,
PromptVault logs a warning if the configured database contains any account
other than the built-in system account, including inactive accounts. Startup
continues. Keep `AUTH_ENABLED=true` when running against a multi-user database
or a copy of one.

### Skill Package Limits

Skills are imported from `.zip` archives. The archive is read in memory and its entries are never extracted to disk; file contents are stored in the database, so they are part of every backup. These limits protect the server from oversized or malicious archives:

| Variable                      | Description                                                       | Default            |
| ----------------------------- | ----------------------------------------------------------------- | ------------------ |
| `SKILL_MAX_UPLOAD_BYTES`      | Largest accepted `.zip` upload                                    | `10485760` (10 MB) |
| `SKILL_MAX_TOTAL_BYTES`       | Largest total unpacked size of one skill                          | `52428800` (50 MB) |
| `SKILL_MAX_FILES`             | Largest number of files in one skill                              | `500`              |
| `SKILL_MAX_DEPTH`             | Deepest folder nesting below the skill root                       | `10`               |
| `SKILL_MAX_FILE_BYTES`        | Largest single unpacked file                                      | `10485760` (10 MB) |
| `SKILL_MAX_COMPRESSION_RATIO` | Highest compression ratio accepted for an entry over 1 MB         | `100`              |
| `SKILL_TEXT_PREVIEW_BYTES`    | Largest text excerpt returned by the file viewer                  | `1048576` (1 MB)   |
| `SKILL_MAX_SKILL_MD_BYTES`    | Largest accepted `SKILL.md`                                       | `1048576` (1 MB)   |
| `SKILL_MAX_VERSIONS`          | Most versions kept per skill (replace/restore refused at the cap) | `50`               |

Raising the limits makes `pg_dump` and restore slower, because file contents are stored as `BYTEA`. If you serve PromptVault behind a reverse proxy, allow request bodies of at least `SKILL_MAX_UPLOAD_BYTES` plus 64 KB on `/api/skills/*`.

### Development-Only Variables

#### `DISABLE_RATE_LIMITING`

Disables rate limiting for development and testing. **Never enable in production.**

**Usage:**

```bash
# Enable (allows unlimited login/register attempts)
DISABLE_RATE_LIMITING=true PORT=8003 python run_web.py

# With Docker Compose
export DISABLE_RATE_LIMITING=true
docker-compose up -d web

# Disable (default - rate limiting active)
DISABLE_RATE_LIMITING=false PORT=8003 python run_web.py
```

**What It Does:**

- All rate limit decorators remain in place but don't restrict requests
- Default limit set to 10,000,000 requests per minute (effectively unlimited)
- Rate limit headers not added to responses
- Warning logged: "⚠️ RATE LIMITING IS DISABLED"

**When to Use:**

- Rapid testing of authentication flows
- UI testing with multiple login attempts
- API testing without throttling delays
- Bug investigation and debugging

**Check production:** Docker Compose passes this variable from `.env` to the container, so a development `.env` that sets it to `true` also disables rate limiting on a server started from the same directory. Confirm it is off:

```bash
docker inspect promptvault-web --format '{{range .Config.Env}}{{println .}}{{end}}' | grep DISABLE_RATE_LIMITING
# Expected: DISABLE_RATE_LIMITING=false (or no output)
```

## Production Environment File

Select a separate `.env.production` on every production command. Compose forwards the application settings from that file, including authentication, email, rate limits, and cloud backup credentials. Compose supplies the database and Redis URLs, data directory, and JWT key paths. Exported shell variables take precedence over the selected file.

The host port published by the `web` service is controlled by `PROMPTVAULT_HOST_PORT` (Compose default `8001`; the production host uses `7872`, matching the public health endpoint). Set it in the shell or the selected environment file; shell environment variables override `--env-file` values.

Create `.env.production` if it does not exist. Git already ignores it. Add the values below and preserve your existing production settings, including `POSTGRES_PASSWORD`. For password-reset email settings, see [Password recovery](#password-recovery).

```dotenv
ENVIRONMENT=production
LOG_LEVEL=WARNING
DISABLE_RATE_LIMITING=false
```

```bash
# Preview what Compose will use, then start
docker compose --env-file .env.production config --quiet
docker-compose --env-file .env.production up -d
```

Pass `--env-file .env.production` on **every** later `docker-compose` command (`up`, `build`, `ps`, `exec`), otherwise Compose goes back to `.env`. To avoid repeating it, run `export COMPOSE_ENV_FILES=.env.production` once in each terminal window you use for production (Docker Compose 2.24 or later): every `docker-compose` command in that window then uses the file. `docker-compose config` prints `POSTGRES_PASSWORD` in clear text, so do not paste its output anywhere.

`ENVIRONMENT=production` can enforce stricter behavior than development (for example requirements around HTTPS and cookies). After switching, read `docker compose --env-file .env.production logs --tail=30 web` and fix anything it reports.

### Live API documentation

Production returns HTTP 404 for `/docs`, `/redoc`, and `/openapi.json` by
default. Schema downloads and client generation jobs that fetch
`/openapi.json` will receive the same 404. To restore access, add
`API_DOCS_ENABLED=true` to `.env.production` and redeploy using the same
Compose environment file.

All three routes are anonymously accessible to anyone who can reach the
instance when enabled. Development and testing enable them by default.
Set `API_DOCS_ENABLED=false` to disable them in any environment.

### Changing the Database Password

If `POSTGRES_PASSWORD` was never set, Docker Compose uses the default `changeme` (`${POSTGRES_PASSWORD:-changeme}`). The database container publishes no host port, so it is only reachable from the Docker network, but you should still replace the default.

Postgres reads `POSTGRES_PASSWORD` only when it first creates the data volume. Changing the variable alone does **not** change the password of an existing database, so change it inside Postgres first:

```bash
# 1. Generate a password without URL-special characters (it ends up in a connection URL)
NEWPW=$(openssl rand -hex 24)

# 2. Change it in the database (the local socket inside the container needs no password)
docker exec promptvault-db psql -U promptvault -d promptvault -c "ALTER USER promptvault PASSWORD '$NEWPW'"

# 3. Store it for Compose and recreate the containers straight away
echo "POSTGRES_PASSWORD=$NEWPW" >> .env.production
docker-compose --env-file .env.production up -d
```

Between steps 2 and 3 the running web container still holds the old password, so new database connections fail for a few seconds. Do it at a quiet moment, and take a fresh backup afterwards.

**Verify from another container.** Do not test from inside the `db` container: the `postgres` image trusts connections from `127.0.0.1` and the local socket, so such a test accepts any password and proves nothing. Connect from the web container, which goes through the network and `scram-sha-256`:

```bash
# The old password must be rejected
docker exec promptvault-web python -c "
import psycopg
try:
    psycopg.connect('postgresql://promptvault:changeme@db:5432/promptvault', connect_timeout=5).close(); print('ACCEPTED (old password still works)')
except Exception as e: print('REJECTED:', str(e).strip().splitlines()[0])"

# The password the web container uses now must work
docker exec promptvault-web python -c "
import os, psycopg
url = os.environ['DATABASE_URL'].replace('postgresql+psycopg2://','postgresql://').replace('postgresql+psycopg://','postgresql://')
with psycopg.connect(url, connect_timeout=5) as c: print('OK, select 1 ->', c.execute('select 1').fetchone()[0], '| password is changeme:', ':changeme@' in url)"
```

Expected: `REJECTED: ... password authentication failed`, then `OK, select 1 -> 1 | password is changeme: False`. Keep `.env.production` somewhere safe (a password manager): it holds the only copy of the password outside the database.

### Database URL Examples

**SQLite:**

```env
DATABASE_URL=sqlite:///./data/promptvault.db
DATABASE_URL=sqlite:////absolute/path/to/database.db
```

**PostgreSQL:**

```env
# Local
DATABASE_URL=postgresql://user:password@localhost:5432/dbname

# Docker
DATABASE_URL=postgresql://promptvault:password@db:5432/promptvault

# Remote
DATABASE_URL=postgresql://user:password@remote-host:5432/dbname
```

A plain `postgresql://` URL uses the psycopg v3 driver (installed with PromptVault since 1.17.0). The older `postgresql+psycopg2://` form is still accepted and is mapped to psycopg v3, so existing `.env` files need no change. `pg_dump` and `psql` always receive a plain `postgresql://` URI, because they reject the `+driver` suffix.

With Docker Compose you do not set `DATABASE_URL` yourself: the compose file builds it from `POSTGRES_PASSWORD`.

---

## Database Setup

### PostgreSQL Production Setup

#### 1. Install PostgreSQL

**Ubuntu/Debian:**

```bash
sudo apt-get update
sudo apt-get install postgresql postgresql-contrib
```

**macOS:**

```bash
brew install postgresql@15
brew services start postgresql@15
```

#### 2. Create Database and User

```bash
# Connect as postgres user
sudo -u postgres psql

# Run SQL commands
CREATE DATABASE promptvault;
CREATE USER promptvault WITH ENCRYPTED PASSWORD 'secure_password';
GRANT ALL PRIVILEGES ON DATABASE promptvault TO promptvault;
\q
```

#### 3. Configure PostgreSQL

Edit `/etc/postgresql/15/main/postgresql.conf`:

```ini
# Connection Settings
max_connections = 100
shared_buffers = 256MB

# Logging
logging_collector = on
log_directory = 'log'
log_filename = 'postgresql-%Y-%m-%d.log'
log_statement = 'mod'
```

Edit `/etc/postgresql/15/main/pg_hba.conf`:

```
# Allow local connections
local   all             all                                     peer
host    all             all             127.0.0.1/32            md5
host    all             all             ::1/128                 md5
```

Restart PostgreSQL:

```bash
sudo systemctl restart postgresql
```

### SQLite Setup

SQLite requires no additional setup. The database file will be created automatically when you run migrations.

```bash
# Create data directory
mkdir -p data

# Run migrations
alembic upgrade head
```

---

## Migration from JSON

If you have existing JSON data in `data/prompts.json`, follow these steps:

### 1. Backup Existing Data

```bash
# Backup JSON file
cp data/prompts.json data/prompts.json.backup

# Backup database (if exists)
python scripts/backup_db.py
```

### 2. Run Migration Script

```bash
# Dry run (verify without changes)
python scripts/migrate_json_to_db.py --dry-run

# Actual migration
python scripts/migrate_json_to_db.py

# Verbose output
python scripts/migrate_json_to_db.py --verbose
```

### 3. Verify Migration

```bash
# Test database operations
python scripts/test_db_operations.py

# Check prompt count
python -c "from src.services.prompt_data_service_db import PromptDataService; svc = PromptDataService(); print(f'Total prompts: {len(svc.load_prompts())}')"
```

### 4. Switch Application to Database

Update your application configuration to use the database-backed service:

```python
# Before (JSON)
from src.services.prompt_data_service import PromptDataService

# After (Database)
from src.services.prompt_data_service_db import PromptDataService
```

---

## Health Checks

### Application Health Endpoint

PromptVault includes a health check endpoint at `/api/health`:

```bash
# Check health
curl http://localhost:8003/api/health

# Expected response (the timestamp differs)
{
  "status": "healthy",
  "timestamp": "2026-11-24T18:40:10.185871",
  "service": "PromptVault API"
}
```

The endpoint reports only that the API answers. It does not include the version or the database state; see "Verify Update Success" for how to check those.

### Docker Health Checks

The Dockerfile includes automatic health checks (the container listens on port 8001):

```dockerfile
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
    CMD curl -f http://localhost:8001/api/health || exit 1
```

Check container health:

```bash
# Docker
docker ps
docker inspect --format='{{.State.Health.Status}}' promptvault

# Docker Compose
docker-compose ps
```

### Database Health Checks

**PostgreSQL:**

```bash
# Docker
docker exec promptvault-db pg_isready -U promptvault

# Manual
psql -U promptvault -d promptvault -c "SELECT 1;"
```

**SQLite:**

```bash
# Check database file exists and is readable
sqlite3 data/promptvault.db "SELECT COUNT(*) FROM prompts;"
```

---

## Troubleshooting

### Common Issues

#### 1. Database Connection Errors

**Problem:** `could not connect to server: Connection refused`

**Solutions:**

- Verify PostgreSQL is running: `systemctl status postgresql`
- Check DATABASE_URL is correct
- Verify network connectivity: `pg_isready -h localhost -p 5432`
- Check firewall rules

#### 2. Migration Errors

**Problem:** `alembic.util.exc.CommandError: Can't locate revision identified by 'xxxx'`

**Solutions:**

```bash
# Check current version
alembic current

# Stamp to specific version
alembic stamp head

# Re-run migrations
alembic upgrade head
```

#### 3. Permission Errors

**Problem:** `permission denied for table prompts`

**Solutions:**

```sql
-- Grant permissions
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO promptvault;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO promptvault;
```

#### 4. Port Already in Use

**Problem:** `Error starting userland proxy: listen tcp4 0.0.0.0:8001: bind: address already in use`

**Solutions:**

```bash
# Find process using port
lsof -i :8001
netstat -tuln | grep 8001

# Kill process
kill -9 <PID>

# Or use different port in docker-compose.yml
ports:
  - "8002:8000"
```

#### 5. Docker Volume Permissions

**Problem:** `permission denied` errors in Docker container

**Solutions:**

```bash
# Fix data directory permissions
sudo chown -R 1000:1000 ./data

# Or run with user flag
docker run --user $(id -u):$(id -g) ...
```

### Logs and Debugging

**Docker Compose:**

```bash
# View all logs
docker-compose logs

# Follow specific service
docker-compose logs -f web

# Last 100 lines
docker-compose logs --tail=100
```

**Docker:**

```bash
# View container logs
docker logs promptvault

# Follow logs
docker logs -f promptvault

# With timestamps
docker logs -t promptvault
```

**Application Logs:**

```bash
# Enable debug logging
export LOG_LEVEL=DEBUG
export DB_ECHO=true

# Run application
uvicorn src.web.app:app --reload
```

### Performance Issues

#### Database Performance

**Enable query logging:**

```env
DB_ECHO=true
LOG_LEVEL=DEBUG
```

**Analyze slow queries:**

```sql
-- PostgreSQL
EXPLAIN ANALYZE SELECT * FROM prompts WHERE title LIKE '%search%';

-- Enable slow query log
ALTER DATABASE promptvault SET log_min_duration_statement = 1000;
```

**Optimize connection pool:**

```env
DB_POOL_SIZE=50
DB_POOL_TIMEOUT=60
DB_POOL_RECYCLE=1800
```

#### Application Performance

**Use production server:**

```bash
# Multiple workers
uvicorn src.web.app:app --workers 4 --host 0.0.0.0 --port 8003

# With Gunicorn
gunicorn src.web.app:app -w 4 -k uvicorn.workers.UvicornWorker --bind 0.0.0.0:8003
```

---

## Production Checklist

Before deploying to production:

- [ ] ⚠️ **JWT keys generated locally and stored in `secrets/jwt/`** (NEVER in Git!)
- [ ] Use a separate `.env.production` (gitignored) and pass `--env-file .env.production` on every `docker-compose` command, see [Production Environment File](#production-environment-file)
- [ ] Set a strong `POSTGRES_PASSWORD` (Compose silently uses `changeme` when it is unset), see [Changing the Database Password](#changing-the-database-password)
- [ ] Configure `DATABASE_URL` with production credentials (outside Docker Compose)
- [ ] Set `ENVIRONMENT=production`
- [ ] Set `DISABLE_RATE_LIMITING=false` (or leave it unset), and confirm it on the running container
- [ ] Set `LOG_LEVEL=WARNING` or `ERROR`
- [ ] Enable database backups
- [ ] Configure firewall rules
- [ ] Set up SSL/TLS for database connections
- [ ] Configure reverse proxy (nginx/Caddy)
- [ ] Set up monitoring and alerting
- [ ] Test health check endpoints
- [ ] Review and optimize `DB_POOL_SIZE`
- [ ] Enable audit logging
- [ ] Configure log rotation
- [ ] Test backup and restore procedures
- [ ] Document disaster recovery plan

---

## Next Steps

- [Database Specification](SPECS/SPEC_DATABASE.md) - Database schema and design reference
- [Performance Tuning](phase9_test_infrastructure.md#performance-tests) - Optimize database queries
- [Backup Strategy](phase8_backup_system_integration.md) - Configure automated backups
- [API Documentation](API.md) - Complete API reference

---

## Production CI/CD image channel

The `deploy/production` workflow (`.github/workflows/deploy-production.yml`) builds a commit-addressed image and pushes it to the **Docker Hub private repository `<dockerhub-username>/promptvault`** instead of ghcr.io. The production server pulls it with `docker pull docker.io/<dockerhub-username>/promptvault:<sha>`, so the `registry-mirrors` accelerators already configured in the server's `/etc/docker/daemon.json` apply (they only work for Docker Hub, not ghcr.io).

Owner prerequisites (one-time, values live in GitHub settings — never in the repo):

1. Create the private Docker Hub repository `promptvault` under the owner's Docker Hub account.
2. In **Settings → Secrets and variables → Actions → Environment secrets** (production environment), add `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (a Docker Hub access token, not the account password).

---

## Password recovery

Email password-reset links are disabled in this build. The application switch
`PASSWORD_RESET_LINK_EMAILS_ENABLED` is `False`: the service never sends a
password reset email containing a reset link, and the request endpoint
`POST /api/auth/password-reset/request` does not create a reset token for email
delivery. A token in a URL would reach web server access logs, browser navigation
caching and scripts loaded on the reset page. Setting `PASSWORD_RESET_EMAIL_ENABLED=true`
and SMTP values does not turn these emails on.

Users can still find **Forgot password?** on the sign-in page and submit an
address. Note that the page currently shows its generic confirmation message
rather than the API's guidance text (a known UI limitation). The API response
from `POST /api/auth/password-reset/request` is an account-neutral JSON message
telling the caller to contact their administrator or support team.

Password recovery in this build is handled by an administrator or a server
operator running `scripts/recover_account.py` (see Offline password recovery
below). The operator command sets a temporary password: the user signs in with
it, opens `/profile` or `/auth/profile` to change it (other protected pages and
APIs stay restricted until they do), and then signs in again with the new
password because replacing a temporary password revokes all sessions.

`PASSWORD_RESET_EMAIL_ENABLED=true` and the SMTP settings below only enable
non-token recovery notices, such as emailing an account's verified address that
an administrator reset its two-factor authentication. Those notices contain no
reset link and no token.

The SMTP settings used by those notices are:

| Setting                                 | Value                                                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `PASSWORD_RESET_EMAIL_ENABLED`          | `true`                                                                                           |
| `APP_BASE_URL`                          | The externally reachable HTTPS URL of this instance, such as `https://prompts.example.org`       |
| `SMTP_HOST`                             | The relay hostname on its TLS certificate                                                        |
| `SMTP_PORT`                             | Typically `587` for STARTTLS or `465` for implicit TLS                                           |
| `SMTP_USE_TLS`                          | `true` for STARTTLS, `false` for implicit TLS. Both verify the relay's certificate.              |
| `SMTP_USERNAME`, `SMTP_PASSWORD`        | Relay credentials. Leave both empty for a trusted relay that permits unauthenticated submission. |
| `EMAIL_FROM_ADDRESS`, `EMAIL_FROM_NAME` | Sender accepted by the relay and optional display name                                           |

`APP_BASE_URL` must still be the externally reachable HTTPS URL of the instance
whenever `PASSWORD_RESET_EMAIL_ENABLED=true`: startup fails with
`Password reset email requires an HTTPS APP_BASE_URL` otherwise, even though the
reset link emails themselves stay disabled. What link-email disablement leaves
unused is the generation of reset link URLs and the reset token lifetime, not
this startup validation.

Recreate the service to apply the environment. Configure the relay for the
declared sender. Delivery of non-token notices is one attempt with an SMTP socket
timeout and never puts a credential in the message or URL. Disable request-body
capture for the authentication endpoints in any reverse proxy, tracing service,
or request logger.

### Offline password recovery

Run the command as an authorized server operator using the deployed app and its
database configuration. In Compose, from the deployment directory:

```bash
docker compose exec web python -m scripts.recover_account reset-password USERNAME
```

For a native installation, run `python -m scripts.recover_account reset-password
USERNAME` from the application directory with the deployed environment loaded.
The command prompts twice with hidden input. Verify the account owner's identity
and share a temporary password privately. The user must change it before
accessing the app and then sign in again. If their role requires 2FA enrollment,
sign-in guides them through enrollment after the password change. Use
`--permanent` when recovering your own account, including the sole administrator.

Operator password resets revoke existing sessions and invalidate earlier
unused reset tokens. The account's enrolled second factor remains required, and
operator resets record the account ID and operator process UID in the audit log.

### Offline two-factor recovery

An authorized server operator can reset 2FA for an existing account, including
the sole administrator, using the deployed app and database configuration.
For Compose, run this from the deployment directory:

```bash
docker compose exec web python -m scripts.recover_account reset-2fa USERNAME
```

For a native installation, run `python -m scripts.recover_account reset-2fa USERNAME`
from the application directory with the deployed environment loaded.
Verify the account owner's identity through an established channel and check
the username before executing the command. The command applies the reset
immediately. It works without a web session or SMTP.

The reset revokes active sessions and access tokens and clears the TOTP
credential, pending enrollment, recovery codes, and outstanding sign-in
challenges. The audit log records `2fa.operator_reset`, the target account ID,
and the operator process UID. A web reset records `2fa.admin_reset` with the
acting administrator's account ID.

The password and role policy still apply. In a role that requires 2FA, the
user must confirm a new factor at the next sign-in, after any required change
to a temporary password, before accessing the app. In an optional role the user
can sign in with their password and enroll later.

PromptVault attempts a notice to the verified account email when password-reset
SMTP is enabled. If the command reports that the notice was unavailable, contact
the account owner through an existing trusted channel.
