# Production Deployment and Rollback Runbook

<!-- This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/. -->

## Release model

- Normal development merges to `main` through pull requests. Pushing `main`
  runs CI only and never connects to production.
- The only production trigger is a change to `deploy/production`, reached by
  merging a promotion PR from `main`, or an approved manual re-run of
  `.github/workflows/deploy-production.yml` while selecting `deploy/production`.
- The workflow first calls CI (lint, tests and Docker build), then uses the
  `production` GitHub Environment before building the Docker Hub private image
  `docker.io/<dockerhub-username>/promptvault:<40-char-sha>`.
- Deployment runs on the server at `PROD_PATH` (normally
  `/home/flandern/project/promptvault`). The server retains `.env`, `./data`,
  `./assets`, `./secrets/jwt`, and named volumes `postgres_data` and `redis_data`.
  The workflow never runs `docker compose down -v`, never deletes volumes, and
  never rebuilds images on the server.
- The web container always listens on port `8001` inside the container. The
  host port it publishes is controlled by `PROMPTVAULT_HOST_PORT` (Compose
  default `8001`; production `7872`). The workflow exports
  `PROMPTVAULT_HOST_PORT=7872` to both deploy and rollback; shell environment
  variables take precedence over `--env-file .env` during Compose interpolation.

See [BRANCHING.md](BRANCHING.md) before promoting a release.

## One-time owner configuration

Configure these **names only**; values belong in GitHub settings, not the repo.

1. In **Settings → Environments**, create `production`. Add required reviewers,
   prevent self-review if desired, and restrict deployment branches to
   `deploy/production`.
2. In **Settings → Secrets and variables → Actions → Environment secrets**, add:
   - `PROD_HOST` — SSH hostname or IP.
   - `PROD_USER` — SSH deployment user.
   - `PROD_SSH_KEY` — private key for that user (use a dedicated deploy key).
   - `PROD_PORT` — SSH port (optional; defaults to `22`).
   - `PROD_PATH` — exact production project directory; the default instance is
     `/home/flandern/project/promptvault`.
3. Ensure the SSH host key is reviewed on first connection. GitHub
   `ubuntu-latest` runners change, so the first deploy from a new runner uses
   `StrictHostKeyChecking=accept-new`; for stricter pinning, preinstall the known
   host key in an owner-controlled runner image.
4. Create the private Docker Hub repository `promptvault` under the owner's
   Docker Hub account, and add the environment secrets `DOCKERHUB_USERNAME` and
   `DOCKERHUB_TOKEN` (a Docker Hub access token) to the `production` environment.
   The workflow publishes with those secrets; the server pulls anonymously
   through the registry mirrors configured in `/etc/docker/daemon.json` (mirrors
   apply to Docker Hub only). Store the token outside the repository.
5. Confirm the SSH user can run Docker Compose and read/write `PROD_PATH` and
   `data/backups`. Confirm `.env` and JWT keys already exist on the server.
   PostgreSQL should be healthy and backups should have sufficient disk space.

## Manual deployment

1. Confirm `main` CI is green and open a PR from `main` to `deploy/production`.
2. Review the diff, approve, and merge. GitHub runs CI again, then requests the
   `production` environment approval.
3. Approve the environment deployment. Do not manually run a workflow from
   `main`.
4. To redeploy an existing remote branch commit without a new PR, open **Actions
   → Deploy production → Run workflow**, select `deploy/production`, choose the
   `deploy` mode, and approve the `production` environment. To roll back an
   image, choose `rollback` mode instead. Starting from any other ref fails at
   preflight.

The remote script creates a verified local backup under
`data/backups/pre-deploy-<UTC time>-<sha>/` before changing containers. It backs
up PostgreSQL (`pg_dump --format=custom` piped through `gzip`), `.env`, `data`,
`assets`, JWT keys, and the previous Compose file. It pulls the immutable image,
updates the Compose file and image override, starts `web`, runs
`alembic upgrade head`, and polls `/api/health` inside the container.

Both archives anchor their exclusions at the installation root. They omit
`data/backups` and preserve ordinary files under nested paths such as
`assets/gallery/data/backups/`. Before
writing deployment state, the script checks that the backup filesystem has
space for the uncompressed input files plus 1 GiB for the database dump and
overhead. The script writes the snapshot to a temporary directory on the
backup filesystem, verifies the checksums there, then atomically renames it.
A failed backup removes its temporary directory and preserves prior snapshots.
To recheck a published snapshot, run `sha256sum -c SHA256SUMS` inside it.
After a successful backup it keeps the new snapshot and the two
other pre-deploy directories with the newest names.

Deployment installs the repository-maintained `scripts/backup.sh` for the
daily cron job. It archives a PostgreSQL custom-format dump, `.env`, `data`,
`assets` and all of `secrets`, excluding `data/backups` and the top-level
`backups` output directory. The script requires 1 GiB free in the temporary
directory and the uncompressed input size plus 2 GiB on the output filesystem
to budget for the dump and its archived copy. These allowances are estimates.
After publishing the archive in `backups/`, it removes matching daily archives
older than seven days. Failed dumps or archive writes preserve prior archives.

## Verification

After a successful workflow run:

- In the Actions log confirm the backup path and `Health check passed`.
- On the server run, from the repository directory:
  ```bash
  docker compose --env-file .env ps
  docker compose --env-file .env exec -T web curl -fsS http://localhost:8001/api/health
  docker compose --env-file .env logs --tail=100 web
  ```
  From the host itself, `curl -fsS http://localhost:7872/api/health` should
  succeed for production (`PROMPTVAULT_HOST_PORT=7872`).
- Verify the hosted site loads, sign-in works, and existing prompts and version
  history are still present. Check available disk space in `data/backups`.
- Download the run's `production-deploy-...` artifact and archive it with the
  release record.

## Automatic rollback and logs

Any failed deployment step after mutation enters the error trap. The script swaps
the web image and Compose file back to the last successful release, starts it
without building, and checks `/api/health`. The script does **not** delete the
database or restore a data backup automatically: migrations may already have
run, and restoring production data during a failed rollout risks losing writes.

Logs are written to `.deploy/logs/deploy-<sha>-<run>-deploy.log`. The workflow
copies the log to an Actions artifact even when deployment fails. The server
also keeps the log and backup on disk.

If the old code cannot run against a forward-migrated schema, stop and use the
disaster recovery steps below instead of repeatedly restarting the stack.

## Manual rollback

Prefer Actions → **Deploy production → Run workflow** from the runbook workflow's
approved `deploy/production` ref if the prior deployment was successful. For an
emergency image rollback, SSH to the server and use the saved previous release:

```bash
cd /home/flandern/project/promptvault
PROMPTVAULT_HOST_PORT=7872 bash scripts/deploy_production.sh rollback
```

This restores the previous image override and Compose file, then checks health.
It does not roll back files or the database. If the script itself is corrupt or
missing, copy `.deploy/previous/docker-compose.yml` back and set the web image in
`.deploy/release.yml` to `.deploy/previous/image`, then run:

```bash
PROMPTVAULT_HOST_PORT=7872 docker compose --env-file .env -f docker-compose.yml -f .deploy/release.yml up -d --no-build --wait web
docker compose --env-file .env exec -T web curl -fsS http://localhost:8001/api/health
```

### Database disaster recovery

Automatic rollback deliberately preserves every database row. If a release
requires restoring the pre-deploy database, first stop writes and obtain owner
approval. Restore **in place** into the existing named volume, never remove the
volume:

```bash
cd /home/flandern/project/promptvault
BACKUP=data/backups/pre-deploy-YYYYMMDDTHHMMSSZ-<sha>
gunzip -c "$BACKUP/promptvault.sql.gz" \
  | docker compose --env-file .env exec -T db pg_restore -U promptvault -d promptvault --clean --if-exists --no-owner
```

Then restore the previous code/image and verify `/api/health`. Keep a copy of
the database and artifact before any destructive restore. This is human-operated
and is not invoked by GitHub Actions.
