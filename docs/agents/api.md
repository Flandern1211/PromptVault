# API Endpoints

## Prompt Management

- `GET /api/prompts` — List all items. Prompt items are `PromptSummary`: `prompt` is **always `null`** in a list (a deliberate, documented breaking change) and a short `preview` stands in for the body, fetched from `GET /api/prompts/{id}`. `?item_type=all|prompt|skill` (default `all`); every item carries `item_type`. Prompt items are `PromptSummary` values with a short `preview` instead of the `prompt` body; a skill item is a `SkillSummary` and has no `prompt` body either. The envelope's `order` array preserves server result order
- `POST /api/prompts` — Create new prompt
- `GET /api/prompts/{id}` — Get specific prompt (requires `read` access: owner, admin, any grantee, or a `legacy_public` prompt; 404 if invisible)
- `PUT /api/prompts/{id}` — Update prompt, creates new version (requires `edit` access — owner, admin, or an edit-grantee; `favorite` and `legacy_public: true` are rejected for non-owners)
- `DELETE /api/prompts/{id}` — Delete prompt (owner/admin only)
- `GET /api/prompts/search` — Search with filters (default scope: owned ∪ shared-with-me ∪ legacy-public; `?filter=shared-with-me` narrows to explicit grants only; admins see all; `?item_type=` as above; a skill matches on its `SKILL.md` text only; whole words by default, `?partial=true` for substrings, `?case_sensitive=true` to match case in either mode). Prompt items carry `preview` rather than the body, plus `match_context` for a body/note hit; `order` preserves relevance order
- `PUT /api/prompts/{id}/favorite` — Set favorite status (owner/admin only; `409 ITEM_IS_SKILL` for skills, which use `PATCH /api/skills/{id}`). Send `{"favorite": true|false}` to store that exact value, so a retried request cannot flip it back; a request without a body keeps the legacy behaviour of toggling the stored flag

## Skills

Full contract: [`specs/011-skill-packages/contracts/skills-api.md`](../../specs/011-skill-packages/contracts/skills-api.md). Errors use `{"detail": {"code", "message", "offending_entry"}}`.

- `POST /api/skills/import` — Create a skill from a `.zip` (`multipart/form-data`: `archive`, optional `category`, `tags`). 201 `{skill, warnings}`; 400 with an error code for a rejected archive (nothing is stored); 413 `LIMIT_UPLOAD_SIZE`. Rate-limited, audit-logged (`skill.import` / `skill.import.rejected`)
- `GET /api/skills/{id}` — Metadata, sanitised `instructions_html` and the file list
- `GET /api/skills/{id}/files/content?path=` — Text preview of one file (cut to `SKILL_TEXT_PREVIEW_BYTES`; `text` is null for binary files)
- `GET /api/skills/{id}/files/raw?path=` — Exact bytes of one file (`attachment`, `nosniff`, `CSP: sandbox`)
- `GET /api/skills/{id}/download` — `<skill-identifier>.zip` in the standard layout, built per request
- `PATCH /api/skills/{id}` — Edit `title`, `category`, `tags`, `note`, `favorite` (never creates a version; other fields are 422)
- `PUT /api/skills/{id}/archive` — Replace every file (all or nothing; title and user metadata are kept; appends a new version; `skill.replace` / `skill.replace.rejected`; 409 `VERSION_LIMIT_REACHED` at `SKILL_MAX_VERSIONS` versions)
- `DELETE /api/skills/{id}` — Permanent delete, 204 (`skill.delete`)
- `GET /api/skills/{id}/versions` — Version history, newest first (`[]` until the skill has history). Import writes v1, archive replacement and restore each append one version; metadata edits do not. Existing skills get their pre-change state written as v1 before their first change (lazy backfill)
- `GET /api/skills/{id}/versions/{n}` — One version: metadata, raw `skill_md`, file list, `is_current`, `can_restore`
- `GET /api/skills/{id}/versions/{n}/files/{path}` — Text preview of one file as it was at that version
- `GET /api/skills/{id}/versions/{n}/download` — That version as `<skill-identifier>.zip`
- `POST /api/skills/{id}/versions/{n}/restore` — Append-style restore: copies the version's metadata and files back to the current tables and appends it as a new version; audit `skill.version.restore`; owner only; 409 `VERSION_LIMIT_REACHED` at the limit. Versions cannot be deleted
- `semantic_version` is never submitted by a user: it comes from `SKILL.md` frontmatter `metadata.version` when valid, otherwise the previous version's value carries forward (null if there never was one)
- Access: owner only (404 for everyone else). Administrators can read, download and delete any skill but not edit, replace or restore another user's. A prompt id on these endpoints is 409 `ITEM_IS_PROMPT`; a skill id on prompt-only endpoints (update, versions, revert, sharing, `copy-with-version`) is 409 `ITEM_IS_SKILL`

## Categorization

- `GET /api/categories` — List all categories
- `GET /api/tags` — List all tags
- Access (authentication enabled): any signed-in user can use the lists (`/api/tags`, `/api/categories` and their `/manage` variants), `POST /api/tags/suggest` and `POST /api/tags/bulk-update` (own items only). Every other `/api/tags*` and `/api/categories*` route, and the two management pages, require the `editor` or `admin` role. Editors see and reassign only their own uncategorized or untagged items

## Version Control

- `GET /api/prompts/{id}/versions` — Get version history (requires `read` access: owner, admin, any grantee, or a `legacy_public` prompt)
- `GET /api/prompts/{id}/versions/compare` — Compare versions
- `GET /api/prompts/{id}/versions/{version_id}` — Get specific version
- `POST /api/prompts/{id}/versions/{version_id}/revert` — Revert to version (requires `edit` access: owner, admin, or an edit-grantee — `legacy_public` alone is insufficient)

## Sharing & Collaboration

- `POST /api/prompts/{id}/shares` — Grant or update a share (owner/admin only; body `{"identifier": "<username or email>", "permission": "read"|"edit"}`; generic 400 on unknown/inactive/self identifiers to avoid user enumeration)
- `GET /api/prompts/{id}/shares` — List a prompt's grants (owner/admin only; 403 for grantees)
- `DELETE /api/prompts/{id}/shares/{user_id}` — Revoke a share (owner/admin only; access loss is immediate)
- `GET /api/users/search?q=` — Typeahead recipient lookup (any authenticated user; ≥2 chars; ≤10 active users; matches username/email prefix but returns usernames only)
- `PATCH /api/prompts/{id}` with `{"legacy_public": false}` (JSON body) — Un-grandfather a prompt, making it private (owner/admin only; one-way — `legacy_public: true` is rejected with 400)
- All sharing endpoints require `AUTH_ENABLED=true` (404 otherwise), are rate-limited, and audit-log `prompt.share.granted`/`prompt.share.revoked`

## Import/Export

- `GET /import-export` — Management page
- With authentication enabled, the three import/export routes below require sign-in. Export and stats cover only what the caller can see, imported prompts belong to the caller, and Replace mode requires an admin
- `POST /api/export` — Export prompts (CSV/Markdown/JSON). Prompts only: skills are left out and counted in the `X-Skills-Excluded` header (and a `skills_excluded` key in JSON exports)
- `POST /api/import` — All signed-in roles can Append or Merge. Replace is admin-only and replaces prompts while keeping skills. When authentication is disabled, all modes are available.
  Each file may contain up to 1,000 records. The limit counts CSV records after the header, JSON entries, or nonempty Markdown blocks separated by `---` before prompt validation. Oversized imports return HTTP 400 with `code: "import_row_limit_exceeded"` and `max_rows` before creating prompts or a Replace backup.
- `GET /api/import-export/stats` — Import/export statistics (includes `skill_count`)
- Export/import is grant-blind by design: `prompt_shares` grants and the `legacy_public` flag are never included in export payloads or restored on import, since they're runtime access-control state tied to this instance's user accounts. Full database backup/restore is the only path that preserves them.

## Backup Management

- `GET /backup-management` — Management page
- `GET /api/backups` — List all backups. `?limit=` (1–200, default 50) and `?offset=` (≥0, default 0) page the results; `total` counts every match before paging. Filters: `tag`, `kind`, `start_date`, `end_date`
- `GET /api/backup-audit-log` — Audit entries for backup operations. `?limit=` (1–200, default 50), `?offset=` (≥0), `?operation=`, `?outcome=`
- `POST /api/backups` — Create backup
- `POST /api/backups/{id}/restore` — Restore backup
- `DELETE /api/backups/{id}` — Delete backup
- `POST /api/backups/cleanup` — Cleanup old backups
- `POST /api/backups/compress` — Compress old backups
- `GET /api/backups/stats` — Backup statistics

## Page Routes

- `GET /` — Main application interface
- `GET /import-export` — Import/export interface
- `GET /backup-management` — Backup management interface
