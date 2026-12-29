#!/usr/bin/env bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

require_space() {
    local available
    available=$(df -Pk "$1" | awk 'END {print $4}')
    if ! [[ "$available" =~ ^[0-9]+$ ]] || (( available < $2 )); then
        echo "ERROR: Backup requires $2 KiB free on $1; available: $available KiB." >&2
        exit 1
    fi
}

destination=backups
[[ -d backups ]] || destination=.
files_kib=$(du -sk --apparent-size --exclude='data/backups' .env data assets secrets | awk '{total += $1} END {printf "%.0f", total}')
# Budget 1 GiB for each copy of the dump if scratch and output share a disk.
require_space "${TMPDIR:-/tmp}" 1048576
require_space "$destination" "$((files_kib + 2097152))"

scratch=$(mktemp -d)
partial=""
cleanup() {
    rm -rf -- "$scratch"
    if [[ -n "$partial" ]]; then rm -f -- "$partial"; fi
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

files=(-f docker-compose.yml)
if [[ -f .deploy/release.yml ]]; then files+=(-f .deploy/release.yml); fi
docker compose --env-file .env "${files[@]}" exec -T db pg_dump -U promptvault -Fc promptvault > "$scratch/promptvault.dump"

mkdir -p backups
partial=$(mktemp backups/.promptvault-XXXXXXXX)
tar --anchored --exclude='data/backups' --exclude='backups' -czf "$partial" .env data assets secrets -C "$scratch" promptvault.dump
mv -- "$partial" "backups/promptvault-$(date -u +%Y%m%dT%H%M%SZ)-${partial##*-}.tar.gz"
partial=""
find backups -maxdepth 1 -type f -name 'promptvault-*.tar.gz' -mmin +10080 -delete
