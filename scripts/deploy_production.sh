#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
# Remote-only deployment entry point. Never run this against a local dev stack.
set -Eeuo pipefail

MODE="${1:-}"
IMAGE_REF="${2:-}"
IMAGE_SHA="${3:-}"
SOURCE_ARCHIVE="${4:-}"
LOG_NAME="deploy-${IMAGE_SHA:-manual}-${DEPLOY_RUN_ID:-local}-${MODE:-unknown}.log"
STATE_DIR=".deploy"
LOG_DIR="${STATE_DIR}/logs"
LOG_FILE="${LOG_DIR}/${LOG_NAME}"
MUTATED=false
BACKUP_DIR=""

log() { printf '[%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() { log "ERROR: $*"; exit 1; }

if [[ "$MODE" != "deploy" && "$MODE" != "rollback" ]]; then
    echo "Usage: $0 deploy <image-ref> <commit-sha> <source-archive>" >&2
    echo "       $0 rollback" >&2
    exit 2
fi
for command in docker tar gzip sha256sum timeout; do
    command -v "$command" >/dev/null || die "Required command not found: $command"
done
[[ -f .env ]] || die ".env is required; restore the existing production file, never generate it here."
[[ -f docker-compose.yml ]] || die "docker-compose.yml is required in $PWD."
[[ -f secrets/jwt/private_key.pem && -f secrets/jwt/public_key.pem ]] || die "Existing JWT keys are required in secrets/jwt/."
if [[ "$MODE" == "deploy" ]]; then
    destination=data/backups
    [[ -d "$destination" ]] || destination=data
    required=$(du -sk --apparent-size --exclude='data/backups' .env data assets secrets/jwt | awk '{total += $1} END {printf "%.0f", total + 1048576}')
    available=$(df -Pk "$destination" | awk 'END {print $4}')
    [[ "$available" =~ ^[0-9]+$ ]] && (( available >= required )) \
        || die "Backup requires ${required} KiB free on $destination; available: ${available} KiB."
fi
mkdir -p "$LOG_DIR" "$STATE_DIR"
exec > >(tee -a "$LOG_FILE") 2>&1

compose() {
    local files=(-f docker-compose.yml)
    if [[ -f "${STATE_DIR}/release.yml" ]]; then
        files+=(-f "${STATE_DIR}/release.yml")
    fi
    docker compose --env-file .env "${files[@]}" "$@"
}

capture_previous() {
    mkdir -p "${STATE_DIR}/previous"
    if [[ -f "${STATE_DIR}/successful-image" ]]; then
        cp "${STATE_DIR}/successful-image" "${STATE_DIR}/previous/image"
    else
        # Bootstrap from the currently running container on the first deployment.
        docker inspect promptvault-web --format '{{.Config.Image}}' > "${STATE_DIR}/previous/image" \
            || die "No successful-image state and no running promptvault-web; cannot establish a rollback target."
    fi
    cp docker-compose.yml "${STATE_DIR}/previous/docker-compose.yml"
    docker image inspect "$(cat "${STATE_DIR}/previous/image")" >/dev/null \
        || die "Previous image is unavailable locally; pull it before enabling automatic rollback."
}

health_check() {
    log "Waiting for container /api/health (up to 180 seconds)."
    for ((attempt = 1; attempt <= 30; attempt++)); do
        if compose exec -T web curl --fail --silent --show-error --max-time 5 http://localhost:8001/api/health >/dev/null; then
            log "Container health check passed."
            return 0
        fi
        sleep 6
    done
    log "Container health check failed."
    return 1
}

public_health_check() {
    local url="${PUBLIC_HEALTH_URL:-}"
    if [[ -z "$url" ]]; then
        log "PUBLIC_HEALTH_URL is not configured; public reverse-proxy health was not verified."
        return 0
    fi
    log "Waiting for public health endpoint $url (up to 180 seconds)."
    for ((attempt = 1; attempt <= 30; attempt++)); do
        if curl --fail --silent --show-error --max-time 10 "$url" >/dev/null; then
            log "Public health check passed: $url"
            return 0
        fi
        sleep 6
    done
    log "Public health check failed: $url"
    return 1
}

pull_image() {
    local attempts="${PULL_ATTEMPTS:-3}"
    local attempt_timeout="${PULL_ATTEMPT_TIMEOUT_SECONDS:-600}"
    local delay="${PULL_RETRY_DELAY_SECONDS:-5}"
    [[ "$attempts" =~ ^[1-9][0-9]*$ ]] || attempts=3
    [[ "$attempt_timeout" =~ ^[1-9][0-9]*$ ]] || attempt_timeout=600
    [[ "$delay" =~ ^[0-9]+$ ]] || delay=5
    log "Image pull budget: $attempts attempt(s), ${attempt_timeout}s per attempt."
    for ((attempt = 1; attempt <= attempts; attempt++)); do
        if timeout --signal=TERM --kill-after=10 "${attempt_timeout}s" docker pull "$IMAGE_REF"; then
            docker image inspect "$IMAGE_REF" >/dev/null && return 0
        fi
        if ((attempt < attempts)); then
            log "Image pull failed or timed out (attempt $attempt/$attempts); retrying in ${delay}s."
            sleep "$delay"
        fi
    done
    return 1
}

backup() {
    BACKUP_DIR="data/backups/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ)-${IMAGE_SHA:-manual}"
    mkdir -p data/backups
    BACKUP_STAGE=$(mktemp -d data/backups/.pre-deploy-tmp-XXXXXXXX)
    trap 'rm -rf -- "$BACKUP_STAGE"' EXIT
    log "Verifying PostgreSQL before backup."
    compose exec -T db pg_isready -U promptvault -d promptvault >/dev/null
    log "Backing up PostgreSQL, data, assets, JWT keys and configuration to $BACKUP_DIR."
    compose exec -T db pg_dump -U promptvault -d promptvault --format=custom \
        | gzip > "${BACKUP_STAGE}/promptvault.sql.gz"
    gzip -t "${BACKUP_STAGE}/promptvault.sql.gz"
    tar --anchored --exclude='data/backups' \
        -czf "${BACKUP_STAGE}/files.tar.gz" .env data assets secrets/jwt
    cp docker-compose.yml "${BACKUP_STAGE}/docker-compose.yml"
    (
        cd "$BACKUP_STAGE"
        sha256sum promptvault.sql.gz files.tar.gz > SHA256SUMS
        sha256sum -c SHA256SUMS
    )
    mv -nT -- "$BACKUP_STAGE" "$BACKUP_DIR"
    [[ ! -d "$BACKUP_STAGE" ]] || die "Backup destination already exists: $BACKUP_DIR"
    trap - EXIT
    local LC_ALL=C
    local candidates=() directory
    for directory in data/backups/pre-deploy-*; do
        if [[ -d "$directory" && ! -L "$directory" && "$directory" != "$BACKUP_DIR" ]]; then
            candidates+=("$directory")
        fi
    done
    for ((i = 0; i < ${#candidates[@]} - 2; i++)); do
        rm -rf -- "${candidates[i]}"
    done
    log "Backup completed and verified. Backups stay on the production host."
}

apply_previous() {
    cp "${STATE_DIR}/previous/docker-compose.yml" docker-compose.yml
    printf 'services:\n  web:\n    image: %s\n' "$(cat "${STATE_DIR}/previous/image")" \
        > "${STATE_DIR}/release.yml"
}

rollback() {
    local original_status=$?
    trap - ERR
    set +e
    if [[ "$MUTATED" != "true" ]]; then
        log "Deployment failed before any production state changed (status $original_status); healthy services were left untouched."
        exit "$original_status"
    fi
    log "Deployment failed (status $original_status); rolling back without restoring or deleting data."
    if [[ ! -f "${STATE_DIR}/previous/image" || ! -f "${STATE_DIR}/previous/docker-compose.yml" ]]; then
        log "No rollback snapshot is available. Manual intervention is required."
        exit "$original_status"
    fi
    if apply_previous && compose up -d --no-build --wait --wait-timeout 180 web && health_check && public_health_check; then
        log "Rollback succeeded. Database was not downgraded or restored; verify schema compatibility."
        compose logs --no-color --tail=200 web || true
        exit 1
    fi
    log "Automatic rollback failed. Preserve logs and follow docs/DEPLOYMENT_RUNBOOK.md."
    compose logs --no-color --tail=200 web || true
    exit 1
}
terminate_handler() {
    log "Received termination signal during deployment; attempting safe rollback."
    rollback
}
trap rollback ERR
trap terminate_handler TERM INT HUP

case "$MODE" in
    deploy)
        [[ -n "$IMAGE_REF" && -n "$IMAGE_SHA" && -n "$SOURCE_ARCHIVE" ]] || die "Image reference, commit SHA and source archive are required."
        [[ "$IMAGE_SHA" =~ ^[0-9a-f]{40}$ ]] || die "Commit SHA must be a full lowercase Git SHA."
        [[ -f "$SOURCE_ARCHIVE" ]] || die "Source archive not found: $SOURCE_ARCHIVE"
        log "Preflight for $IMAGE_REF ($IMAGE_SHA)."
        compose config --quiet
        backup
        capture_previous
        log "Pulling immutable release image."
        pull_image || die "Image pull failed after bounded retries: $IMAGE_REF"
        staging="${STATE_DIR}/release-${IMAGE_SHA}"
        rm -rf "$staging"
        mkdir -p "$staging"
        tar -xzf "$SOURCE_ARCHIVE" -C "$staging"
        [[ -f "${staging}/docker-compose.yml" ]] || die "Release archive has no docker-compose.yml."
        MUTATED=true
        cp "${staging}/docker-compose.yml" docker-compose.yml
        mkdir -p scripts
        cp "${staging}/scripts/deploy_production.sh" scripts/deploy_production.sh
        install -m 755 "${staging}/scripts/backup.sh" scripts/backup.sh
        printf 'services:\n  web:\n    image: %s\n' "$IMAGE_REF" > "${STATE_DIR}/release.yml"
        log "Starting the release; named volumes and bind mounts are unchanged."
        compose up -d --no-build --wait --wait-timeout 180 web
        log "Applying database migrations."
        compose exec -T web alembic upgrade head
        health_check
        public_health_check
        printf '%s\n' "$IMAGE_REF" > "${STATE_DIR}/successful-image"
        printf '%s\n' "$IMAGE_SHA" > "${STATE_DIR}/successful-sha"
        log "Deployment succeeded. Backup: $BACKUP_DIR"
        ;;
    rollback)
        [[ -f "${STATE_DIR}/previous/image" && -f "${STATE_DIR}/previous/docker-compose.yml" ]] \
            || die "No previous release snapshot exists."
        MUTATED=true
        apply_previous
        compose up -d --no-build --wait --wait-timeout 180 web
        health_check
        public_health_check
        log "Manual rollback succeeded; no data or schema was restored."
        ;;
esac
