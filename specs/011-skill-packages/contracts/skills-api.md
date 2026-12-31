# API Contract: Skill Packages

**Feature**: 011-skill-packages | All paths are under `/api`.

**Auth**: the same rules as prompts (FR-025).
- **`AUTH_ENABLED=true`**: writes (`PATCH`, `PUT`, `DELETE`, import) need a valid access token and return **401** without one. Reads (`GET`) without a token return **404**, as for a skill the caller does not own. A skill the caller does not own returns **404**, not 403, so that other users' skills cannot be detected. **Administrators** can see, download and delete every skill, matching the admin path for prompts (`visible_to_user_id=None`). Administrators cannot edit or replace another user's skill: those calls return 404, the same as for other non-owners.
- **`AUTH_ENABLED=false`**: anonymous access acts as the default user, the same as the prompt endpoints. Endpoints that change data use the configuration-level guard required by Constitution III.

**Rate limits**: import and replacement use the existing `expensive_limit` from slowapi, as `/import` does.

## Error format

Errors use the project's existing error body. The `code` field can be checked by programs, and the `message` field is shown to users (translated in the client from `code`).

```json
{ "detail": { "code": "SKILL_MD_MISSING", "message": "SKILL.md not found at the archive root or in a single top-level folder", "offending_entry": null } }
```

| HTTP | `code` | When |
|---|---|---|
| 400 | `ARCHIVE_INVALID` | Not a zip file, corrupt, or empty |
| 400 | `ARCHIVE_ENCRYPTED` | Password-protected entries |
| 400 | `SKILL_MD_MISSING` | FR-005 |
| 400 | `ENTRY_PATH_UNSAFE` | Absolute path or `..` escaping the skill root (`offending_entry` set) |
| 400 | `ENTRY_LINK` | Symbolic link entry (`offending_entry` set) |
| 400 | `ENTRY_NAME_INVALID` | Name invalid on common operating systems (`offending_entry` set) |
| 400 | `ENTRY_DUPLICATE` | Duplicate path, including a case-only difference (`offending_entry` set) |
| 400 | `LIMIT_DEPTH` | More folder levels than `SKILL_MAX_DEPTH` |
| 400 | `LIMIT_FILE_COUNT` | More files than `SKILL_MAX_FILES` |
| 400 | `LIMIT_FILE_SIZE` | One file over `SKILL_MAX_FILE_BYTES` (`offending_entry` set) |
| 400 | `LIMIT_TOTAL_SIZE` | Total uncompressed size over `SKILL_MAX_TOTAL_BYTES` |
| 400 | `ARCHIVE_SUSPICIOUS_RATIO` | Compression ratio over `SKILL_MAX_COMPRESSION_RATIO` |
| 400 | `LIMIT_SKILL_MD_SIZE` | `SKILL.md` over `SKILL_MAX_SKILL_MD_BYTES` |
| 413 | `LIMIT_UPLOAD_SIZE` | Upload over `SKILL_MAX_UPLOAD_BYTES`. Returned before the body is read when `Content-Length` is over the limit, otherwise as soon as the streamed body passes it (research.md Decision 9). |
| 404 | `SKILL_NOT_FOUND` / `FILE_NOT_FOUND` | Unknown id, not owned by the caller, or unknown path |
| 409 | `ITEM_IS_SKILL` | A prompt-only endpoint was called on a skill |
| 409 | `ITEM_IS_PROMPT` | A skill endpoint was called on a prompt |

Every 400 and 413 above also writes the audit event `skill.import.rejected` or `skill.replace.rejected` (FR-025b).

## Shared response objects

```jsonc
// SkillSummary: embedded in list and search results through item_type.
// List results also carry category_color, tag_colors, user_id, and, when a session is
// available, legacy_public, permission and shared (shared with prompt results).
// It deliberately has no `prompt` field: clients fetch SkillDetail from
// /api/skills/{id} before showing instructions.
{
  "id": 42, "item_type": "skill", "title": "pdf-tools",
  "skill_identifier": "pdf-tools", "description": "Fill PDF forms…",
  "category": "Docs", "tags": ["pdf"], "favorite": false,
  "file_count": 7, "total_bytes": 182044,
  "format_warnings": [], "created_at": "…", "updated_at": "…"
}

// SkillDetail = SkillSummary plus:
{
  "note": "…",
  "instructions_html": "<h1>…</h1>…",   // sanitised (research.md Decision 6), frontmatter removed
  "files": [ { "path": "SKILL.md", "size": 3412, "is_text": true, "sha256": "…" },
             { "path": "references/guide.pdf", "size": 1820554, "is_text": false, "sha256": "…" } ]
}
```

## Endpoints

### `POST /api/skills/import` — create a skill (FR-004–FR-011)

- **Request**: `multipart/form-data` with `archive` (the file, required) and optionally `category`, `tags` (comma-separated) and `message` (the change description of version 1, see "Change descriptions").
- **201**: `{ "skill": SkillDetail, "warnings": ["name_missing", …] }`. `warnings` is the same list as `format_warnings` and is shown as a non-blocking notice.
- **Errors**: see the table. Nothing is stored on any error.
- **Audit**: `skill.import` (FR-025a).

### `GET /api/skills/{id}` — skill detail (FR-013, FR-015)

- **200**: `SkillDetail`. **404**: `SKILL_NOT_FOUND`. **409**: `ITEM_IS_PROMPT`.

### `GET /api/skills/{id}/files/content?path=<relative path>` — view a file (FR-016)

- **200**: `{ "path", "size", "is_text", "truncated": bool, "text": string | null }`. `text` is cut to `SKILL_TEXT_PREVIEW_BYTES`. For binary files `text` is null and `truncated` is false.
- **404**: `FILE_NOT_FOUND`.

### `GET /api/skills/{id}/files/raw?path=<relative path>` — download one file (FR-018)

- **200**: the raw bytes, with `Content-Type: application/octet-stream`, `Content-Disposition: attachment; filename*=UTF-8''<basename>`, `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: sandbox`.

### `GET /api/skills/{id}/download` — export as a zip (FR-019, FR-020)

- **200**: a streamed `application/zip` with `Content-Disposition: attachment; filename="<skill_identifier>.zip"`. Every entry is `<skill_identifier>/<path>`. The archive is built per request and never stored.

### `PATCH /api/skills/{id}` — edit metadata (FR-021)

- **Request (JSON)**: any of `title` (1–200 characters), `category` (string or null), `tags` (string[]), `note`, `favorite`.
- **200**: `SkillDetail`. This never creates a version. Files, `prompt`, description and identifier cannot be changed here; sending those fields returns 422.

### `PUT /api/skills/{id}/archive` — replace the files (FR-022)

- **Request**: `multipart/form-data` with `archive` and optionally `message` (the change description of the new version, see "Change descriptions").
- **200**: `{ "skill": SkillDetail, "warnings": [...] }`. The title, note, favorite, category and tags are kept. Description, identifier, `prompt` and files are replaced.
- **Errors**: same as import. On any error the skill is left unchanged.
- **Audit**: `skill.replace` or `skill.replace.rejected`.

### `DELETE /api/skills/{id}` — move to Trash (FR-023, amended by 013)

- **204** with an undo operation id in the `X-Undo-Operation-Id` response header (see 013). The skill, its package row and its files are moved to Trash, not removed; they are removed only by permanent deletion or the 30-day purge. Requires a valid token when auth is enabled (401 otherwise); owner or administrator only.
- **Audit**: `skill.delete` with `lifecycle_action` (`trash`, `delete` or `purge`), `skill_identifier`, `file_count` and `total_bytes`. Restoring writes `skill.restore`.

## Skill versions (added 2026-12-17)

Every content-changing operation appends an immutable snapshot: import writes version 1, archive
replacement appends the next version, and restore appends a new version too. Metadata edits never
create versions. Existing skills without history get their pre-change state written as version 1
before their first replacement (lazy backfill). Versions cannot be deleted.

`semantic_version` is never accepted from a user: it is read from `SKILL.md` frontmatter
`metadata.version` when it is a valid `MAJOR.MINOR.PATCH` value, otherwise the previous version's
value carries forward (null when there never was one). `SKILL_MAX_VERSIONS` (default 50) caps how
many versions one skill may hold.

`SkillSummary` and `SkillDetail` gain `current_version_number` and `latest_semantic_version` (both
null when the skill has no history yet). `SkillSummary` is returned by the prompts list and search
endpoints (`GET /api/prompts`, `GET /api/prompts/search`) for `item_type='skill'` entries, so those
list rows carry the two fields too; the list path resolves them in a single batched query rather
than one per skill.

Skills imported before version history existed (before 2026-12-25) are backfilled to version 1 by
the `f2a3b4c5d6e7` data migration, so `current_version_number` is no longer null for them.

| HTTP | Code | When |
|---|---|---|
| 404 | `VERSION_NOT_FOUND` | Unknown version number for this skill |
| 409 | `VERSION_LIMIT_REACHED` | Replacement or restore at the `SKILL_MAX_VERSIONS` cap; `detail` adds `limit` and `current` |

### `GET /api/skills/{id}/versions` — version list (read access)

- **200**: `[SkillVersionSummary]`, newest first, `[]` without history:
  `{version_number, version_id, parent_version_number, semantic_version, author, message,
  created_at, file_count, total_bytes, title, source_archive_name}`.

### `GET /api/skills/{id}/versions/{n}` — one version (read access)

- **200**: `SkillVersionSummary` plus `{description, skill_identifier, category_id, note, tags,
  favorite, format_warnings, files_updated_at, skill_md, files: [SkillFileEntry], is_current,
  can_restore}`. **404**: `VERSION_NOT_FOUND`.

### `GET /api/skills/{id}/versions/{n}/files/{path}` — file preview in a version (read access)

- **200**: same shape as `GET /api/skills/{id}/files/content`. **404**: `VERSION_NOT_FOUND` or
  `FILE_NOT_FOUND`.

### `GET /api/skills/{id}/versions/{n}/download` — version as a zip (read access)

- **200**: standard-layout `application/zip` of that version, built per request. **404**:
  `VERSION_NOT_FOUND`.

### `POST /api/skills/{id}/versions/{n}/restore` — restore a version (owner only)

- **200**: `SkillDetail` of the restored skill. The version's metadata and files are copied back
  into the current tables and appended as the next version (history is never rewritten). A skill
  in Trash is 404 until restored from Trash.
- **Body (optional)**: `{"message": "..."}`. A non-empty message becomes the change description
  of the new version; an absent, empty or blank message keeps the default
  `Restore version {n}` description. The body may be omitted entirely.
- **Errors**: 404 `VERSION_NOT_FOUND`, 401 without a token, 404 for non-owners (including
  administrators), 409 `VERSION_LIMIT_REACHED` at the cap, 422 for a message over the limit.
- **Audit**: `skill.version.restore` (`source_version`, `new_version`, `skill_identifier`,
  `file_count`, `total_bytes`).

### `PATCH /api/skills/{id}/versions/{n}` — edit a version's change description (owner only)

- **Request (JSON)**: `{"message": "..."}`. Only `message` is accepted; any other field is a 422.
  The message is cleaned like everywhere else (see "Change descriptions" below); a blank message
  clears the stored description.
- **200**: `SkillVersionDetailResponse` of the version with the new description. Only
  `skill_versions.message` is written: the version number, the file snapshot, the `SKILL.md` text
  and every other metadata field stay as they were.
- **Errors**: 404 `VERSION_NOT_FOUND` (unknown version), 404 `SKILL_NOT_FOUND` (unknown skill or
  a skill the caller does not own, including administrators, so existence is not disclosed),
  401 without a token, 422 for a message over the limit.
- **Audit**: `skill.version.message.update` (`skill_id`, `version_number`).

## Change descriptions

`skill_versions.message` is the single authoritative place for a version's change description.
It is a plain text field of at most 2000 characters; the API never renders it as HTML and the
client shows it as text.

Cleaning rules, applied to every write (import, replacement, restore and the version PATCH):

| Rule | Behaviour |
|---|---|
| Line endings | CRLF and lone CR become LF; internal newlines are kept |
| Surrounding whitespace | Stripped |
| Blank input | Stored as `null` (no description) |
| Longer than 2000 characters after cleaning | **422**, never truncated |
| Default | `Import`, `Replace files` or `Restore version {n}` when no message is given |

The three write endpoints take the description as an optional multipart form field `message`
(`POST /api/skills/import`, `PUT /api/skills/{id}/archive`) or as an optional JSON body
(`POST /api/skills/{id}/versions/{n}/restore`). The column was widened from 500 to 2000
characters by migration `8d2e4f6a1c3b`.

## Changes to existing endpoints

| Endpoint | Change |
|---|---|
| `GET /api/prompts`, `GET /api/prompts/search` | New query parameter `item_type` = `all` (default), `prompt` or `skill` (FR-002). Every result gains `item_type`. A prompt result retains its required `prompt` body; a skill result is a `SkillSummary` and deliberately omits `prompt`. Skill results carry `skill_identifier`, `description`, `file_count`, `total_bytes` and `format_warnings`. Full-text matches on the `SKILL.md` text return the usual `match_context` snippet (FR-024). |
| `GET /api/prompts/{id}` | Includes `item_type`. For a skill it returns `SkillSummary` (without `prompt`); the client uses `/api/skills/{id}` for the detail view. |
| `PUT`/`PATCH /api/prompts/{id}`, version, branch, revert, `copy-with-version` and sharing endpoints | **409 `ITEM_IS_SKILL`** when the target is a skill (FR-003) |
| `PUT /api/prompts/{id}/favorite` | **409 `ITEM_IS_SKILL`** for a skill. Use `PATCH /api/skills/{id}` with `favorite` instead. |
| `DELETE /api/prompts/{id}` and `DELETE /api/prompts/bulk` | Work for skills: they move the skill to Trash (013). Write one `skill.delete` audit event per skill. |
| `POST /api/prompts` | Always creates `item_type = 'prompt'`. An `item_type` field in the request body is ignored. |
| `POST /export`, `POST /import` (bulk) | Prompts only. Replace clears prompts only (FR-024a). The export is a file download, so the count is returned in the `X-Skills-Excluded: <count>` response header, and as a `skills_excluded` key in the JSON export, so the interface can show the notice. |
| `GET /import-export/stats` | Adds `skill_count` |
