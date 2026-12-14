# Contract: Backup REST API

**Feature Branch**: `003-enhanced-backup-restore`
**Date**: 2026-07-07

Responses use `application/json`. Operations that create, restore, delete, schedule, encrypt or configure providers require the administrator role. Read operations (list, stats, schedule, encryption, providers, monitoring, audit log) are open to any authenticated user. `docs/SPECS/SPEC_APP.md` section 6.2.8 is the authoritative contract; this file records the original design and flags where the shipped code differs.

---

## Backup CRUD

### `GET /api/backups`

List all backups (newest first).

**Query params** (no size filter exists, although FR-022 asks for one):

- `tag` (string, optional) — filter by tag label
- `start_date` / `end_date` (ISO-8601, optional) — filter by `created_at`
- `kind` (`full` | `incremental`, optional)
- `limit` (int, default 50) / `offset` (int, default 0)

**Response 200**:

```json
{
  "backups": [
    {
      "backup_id": "backup_20260707_120000_000",
      "backup_kind": "full",
      "backup_type": "sqlite_copy",
      "filename": "backup_20260707_120000_000.db",
      "storage_path": "/data/backups/...",
      "timestamp": "2026-07-07T12:00:00Z",
      "size_bytes": 204800,
      "prompt_count": 42,
      "created_by": "admin",
      "is_encrypted": false,
      "checksum": "a3f1...",
      "integrity_verified_at": null,
      "cloud_provider_id": null,
      "cloud_path": null,
      "tags": ["before-migration"]
    }
  ],
  "total": 1
}
```

Only `full` backups are ever created through the API (scheduled runs record the schedule frequency as `backup_kind`); `kind=incremental` filters on a recorded value that nothing sets. See Known Deviations in `spec.md`.

---

### `POST /api/backups`

Create a manual backup. Administrator only. Rate limited as expensive.

**Request form fields** (form-encoded, not JSON):

```json
{
  "name": "before-migration",
  "encrypt": false,
  "passphrase": "required when encrypt is true",
  "cloud_provider_id": "uuid-or-null (uploads after creation)"
}
```

(The original contract named the first field `custom_name`; the shipped field is `name`.)

**Response 200**:

```json
{ "success": true, "backup_id": "backup_..." }
```

**Errors**: `422` when `encrypt` is true without a `passphrase`, or when `name` is invalid; `500` when creation fails. The `409` for a concurrent backup is not returned by this endpoint; only the scheduler skips a run while another backup is in progress (FR-004).

---

### `GET /api/backups/{backup_id}`

Get metadata for a single backup (administrator only, `404` for an unknown ID).

**Response 200**: Single backup object (same shape as list item).
**Response 404**: Backup not found.

---

### `DELETE /api/backups/{backup_id}`

Delete a backup and its file. Administrator only.

**Response 200**: `{ "success": true }`
**Response 404**: `{ "error": "Backup not found" }`.

---

### `GET /api/backups/{backup_id}/download`

Download the locally stored backup file. Administrator only. Encrypted backups download as stored. The server records a `backup.download` audit event when it accepts the download.

**Response 200**: `application/octet-stream` with `Content-Disposition: attachment`.
**Response 404**: Backup or local file not found.

---

### `POST /api/backups/{backup_id}/tags`

Add or replace tags on a backup.

**Request body** (JSON): `{ "tags": ["label1", "label2"] }` (at most 20 tags of at most 64 characters)
**Response 200**: `{ "tags": ["label1", "label2"] }`; `404` for an unknown backup; `422` for invalid tags.

---

## Restore

### `POST /api/backups/{backup_id}/restore-preview`

Compute and return a diff of what would change if this backup were restored.

**Request body** (JSON, optional):

```json
{
  "passphrase": "optional-if-encrypted"
}
```

Prompt IDs in the response are integers, not UUIDs.

**Response 200**:

```json
{
  "backup_id": "backup_...",
  "summary": { "added": 5, "updated": 12, "deleted": 2 },
  "changes": {
    "added": [{ "id": "uuid", "title": "Prompt Title", "content": "..." }],
    "updated": [
      {
        "id": "uuid",
        "title": "Changed Title",
        "before": { "title": "Old Title", "content": "..." },
        "after": { "title": "Changed Title", "content": "..." }
      }
    ],
    "deleted": [{ "id": "uuid", "title": "Deleted Prompt" }]
  }
}
```

---

### `POST /api/backups/{backup_id}/restore`

Execute a restore. Optionally selective (subset of prompt IDs).

**Request body** (JSON, optional):

```json
{
  "passphrase": "optional-if-encrypted",
  "prompt_ids": [1, 2]
}
```

`prompt_ids` are integer prompt IDs. If omitted or empty, full restore is performed. Both forms create a pre-restore backup first.

**Response 200**: a full restore returns `{ "success": true }`; a selective restore returns `{ "restored": true, "pre_restore_backup_id": "backup_...", "count": 2 }`.
**Errors**: `404` unknown backup, `400` missing or wrong passphrase, with a body `{ "error": "...", "request_id": "..." }`. There is no `409` for a concurrent restore.

---

## Integrity

### `POST /api/backups/{backup_id}/verify`

Manually trigger integrity check (re-computes SHA-256 and compares to stored checksum).

**Response 200**: `{ "valid": true, "checksum": "a3f1...", "verified_at": "2026-07-07T..." }`
**Response 200** (corrupt): `{ "valid": false, "expected": "a3f1...", "actual": "deadb...", "verified_at": "..." }`

---

## Schedule

### `GET /api/backup-schedule`

Get current schedule configuration.

**Response 200**:

```json
{
  "id": "uuid",
  "enabled": true,
  "frequency": "daily",
  "hour": 2,
  "minute": 0,
  "day_of_week": null,
  "day_of_month": null,
  "retention_days": 30,
  "encrypt_scheduled_backups": false,
  "cloud_provider_id": null,
  "last_run_at": "2026-07-06T02:00:00Z",
  "last_run_status": "success"
}
```

### `PUT /api/backup-schedule`

Create or update the schedule.

**Request body** (JSON): Same fields as response (omit `id`, `last_run_at`, `last_run_status`). `encrypt_scheduled_backups: true` is refused with `422`: the passphrase is never stored, so an unattended run cannot supply it.
**Response 200**: Updated schedule object.

---

## Cloud Storage Providers

### `GET /api/backup-providers`

List configured cloud providers.

**Response 200**: `{ "providers": [ { "id": "uuid", "name": "My MinIO", "provider_type": "s3", "bucket_name": "...", "enabled": true } ] }`
Note: `credentials_encrypted` is never returned.

### `POST /api/backup-providers`

Configure a new provider.

**Request body**:

```json
{
  "name": "My MinIO",
  "provider_type": "s3",
  "endpoint_url": "http://minio:9000",
  "bucket_name": "promptvault-backups",
  "prefix": "backups/",
  "region": null,
  "access_key": "AKIAIOSFODNN7EXAMPLE",
  "secret_key": "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
}
```

`provider_type` must be `s3`; Google Drive and Dropbox are refused with `422` ("planned for a future release"). The `credentials_passphrase` field of the original contract is not read.

**Response 201**: Provider object (without credentials).

### `DELETE /api/backup-providers/{provider_id}`

Remove a provider (fails if any backup references it).

**Response 200**: `{ "deleted": true }`; `404` unknown provider; `409` when a backup still references it.

### `POST /api/backup-providers/{provider_id}/test`

Test connectivity to the provider.

**Response 200**: `{ "success": true, "message": "Connected to bucket 'promptvault-backups'" }`

---

## Encryption Config

### `GET /api/backup-encryption`

Get encryption configuration (never returns passphrase).

**Response 200**:

```json
{
  "is_enabled": true,
  "algorithm": "AES-256-GCM",
  "kdf": "argon2id",
  "key_version": 1,
  "rotated_at": null
}
```

### `PUT /api/backup-encryption`

Enable/disable encryption or rotate key.

**Request body** (enable):

```json
{ "is_enabled": true, "passphrase": "my-secret-passphrase" }
```

**Request body** (rotate):

```json
{ "rotate_key": true, "old_passphrase": "old", "new_passphrase": "new" }
```

**Response 200**: Updated encryption config object.

---

## Monitoring & Audit

### `GET /api/backup-monitoring`

Dashboard summary statistics.

**Response 200**:

```json
{
  "total_backups": 45,
  "success_rate_30d": 0.98,
  "total_size_bytes": 10485760,
  "storage_quota_bytes": 10737418240,
  "quota_warning": false,
  "last_backup_at": "2026-07-07T02:00:00Z",
  "last_backup_status": "success",
  "history": [
    { "date": "2026-07-07", "count": 1, "success": 1, "failure": 0, "total_size_bytes": 204800 }
  ]
}
```

`BACKUP_STORAGE_QUOTA_BYTES` sets `storage_quota_bytes` as a positive integer in bytes. An unset or invalid value defaults to 10 GiB (10737418240). `quota_warning` turns true when usage exceeds 90% of the quota.

### `GET /api/backup-audit-log`

Paginated audit log.

**Query params**: `limit` (default 50), `offset` (default 0), `operation` (filter), `outcome` (filter)

**Response 200**:

```json
{
  "entries": [
    {
      "id": "uuid",
      "occurred_at": "2026-07-07T02:00:00Z",
      "operation": "backup.create",
      "outcome": "success",
      "backup_id": "backup_...",
      "performed_by": "scheduler",
      "detail": { "size_bytes": 204800 }
    }
  ],
  "total": 123
}
```

---

## Retention / Cleanup

### `POST /api/backups/cleanup`

Delete backups older than the retention period (or dry-run).

**Request body** (form-encoded): `retention_days` (optional — defaults to the active schedule's `retention_days` if omitted), `dry_run` (default `true`)

**Response 200**:

```json
{
  "success": true,
  "dry_run": true,
  "removed_count": 2,
  "would_delete": ["backup_id_1", "backup_id_2"],
  "deleted": []
}
```

When `dry_run=false`, `deleted` contains the actually-removed IDs.
