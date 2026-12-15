---
id: spec-app-promptvault
title: PromptVault Application Functional Specification
version: 2.0.0
date_created: 2025-11-27
last_updated: 2026-12-09
owner: medenor
tags: [app, functional, architecture, prompt-management]
status: published
---

## 1. Introduction

This specification defines the expected functional behavior, constraints, interfaces, and invariants of the **PromptVault** web application.

The goal is to provide a **single, technology-agnostic contract** that can be used by humans and Generative AI agents to implement, refactor, and test the application consistently. It describes **WHAT** the system MUST do, not HOW it is implemented.

---

## 2. Purpose, Scope, and Out-of-Scope

### 2.1 Purpose

- Provide a **canonical functional specification** for the PromptVault application.
- Enable **spec-driven development**, automated test generation, and AI-assisted implementation.
- Define the **core domain model** (prompts, versions, backups) and main application behaviors.

### 2.2 In Scope

This specification covers:

- Prompt lifecycle:
  - creation, update, deletion to Trash, and retrieval
  - versioning, comparison, and revert
  - favorite flag and legacy-public visibility transition
- Trash, Undo, permanent deletion, and scheduled purge (contract summary; the lifecycle is defined by `specs/013-prompt-skill-trash`).
- Listing and search (contract summary; ranking and snippets are defined by `specs/008-full-text-search`).
- Prompt sharing (grant, list, revoke) and the user lookup that supports it (contract summary; defined by `specs/007-prompt-sharing`).
- Skill packages as a second item type that shares the item identifier space, and how prompt-only operations treat them (contract summary; defined by `specs/011-skill-packages`).
- Import and export of prompts in supported formats.
- Backup creation, listing, restoration, and related safety behaviors.
- Input validation rules and standardized error responses.
- Request identification, rate limiting, and logging expectations at the application level.
- High-level non-functional requirements (test coverage, safety, data integrity).

### 2.3 Out of Scope

The following topics are **explicitly out of scope** for this spec and are (or will be) covered by separate specifications:

- Authentication, authorization, RBAC, and user management  
  → see [SPEC_AUTHENTICATION](SPEC_AUTHENTICATION.md) and [SPEC_AUTHORIZATION](SPEC_AUTHORIZATION.md). Role requirements stated in this document summarize the observable behavior of each operation; they are not the authoritative access-control model.
- Detailed database schema and migration behavior  
  → see [SPEC_DATABASE](SPEC_DATABASE.md).
- Deployment, infrastructure, and container orchestration details.
- Frontend layout, styling, and UI/UX design specifics.
- Implementation details of particular libraries or frameworks.

### 2.4 Assumptions

- The system is used as a **web-first application**.
- A persistent storage mechanism exists that can:
  - store prompts and versions,
  - store backups,
  - store logs.
- There is a separate **authentication layer** ensuring that calls to protected endpoints are properly authenticated.
- A deployment runs in one of two modes. With authentication enabled, protected endpoints require a signed-in user. In **anonymous mode** (authentication disabled) no sign-in exists, every caller is treated as an administrator-equivalent, and the authentication, administration, sharing and user-lookup endpoints are not available (they respond `404`). Statements below about roles and `401` apply to the authentication-enabled mode.
- For small structural details, the codebase MAY introduce implementation-specific variations, but MUST NOT violate any requirement, invariant, or contract defined in this spec.

---

## 3. Definitions & Terminology

- **Prompt**  
  A data entity with an identifier, content, title, category, tags, optional note, optional semantic version, favorite flag, and associated metadata.

- **Item**  
  A Prompt or a Skill. Both share one identifier space and one listing. Operations that apply only to prompts (editing content, versions, sharing, copy-with-version) refuse a Skill with `409 ITEM_IS_SKILL`.

- **Skill**  
  An item imported from a zip archive that holds a `SKILL.md` and supporting files. A Skill has metadata (title, category, tags, note, favorite) but no version history. Defined by `specs/011-skill-packages`.

- **Trash**  
  The holding area for deleted Items. A trashed Item keeps its identity, owner, content, versions and sharing grants, is invisible to every ordinary operation, and is permanently removed after 30 days or on explicit permanent deletion. Defined by `specs/013-prompt-skill-trash`.

- **Operation ID**  
  An opaque identifier returned when Items are moved to Trash. It identifies the whole batch for Undo and for the permanent-delete confirmation.

- **Version**  
  An immutable snapshot of a Prompt at a specific point in time. Includes:
  - `version_id` (unique identifier),
  - timestamp,
  - author,
  - commit message,
  - snapshot of prompt data,
  - optional parent version(s).

- **Version History / Version Graph**  
  The ordered (and potentially branching) set of Versions associated with a Prompt. It MUST behave like an append-only history.

- **Backup**  
  A persisted snapshot of the dataset (or subset) intended for restoration. Includes metadata (timestamp, scope, name, etc.). A newly created backup excludes trashed Items and their history and grants.

- **Service**  
  A logical business-layer module responsible for a bounded responsibility (e.g., prompt management, backup management). The internal structure is out of scope.

- **API Contract**  
  The shape of request and response payloads exposed via HTTP endpoints. Defined in this spec as JSON-like schemas.

- **Bulk Operation**  
  An operation that applies to multiple prompts at once (e.g. bulk delete). A bulk operation is either atomic (all-or-nothing) or reports an outcome per item; see INV-006.

- **Request ID**  
  A per-request identifier returned in the `X-Request-ID` response header, accepted from the client when supplied, and included in logs and in domain and unexpected error bodies.

---

## 4. Functional Requirements

All requirements use normative language:

- **REQ-001 (API Validation)**  
  All API endpoints that accept input (a JSON body, form fields, an uploaded file or query parameters) MUST validate it against a well-defined schema. Invalid inputs MUST result in standardized error responses and MUST NOT alter persisted data.

- **REQ-002 (Prompt Creation)**  
  The system MUST allow creation of new prompts with:
  - title
  - prompt content
  - optional category, tags (a comma-separated list), commit message and semantic version  
    The prompt is owned by the creating user. Any authenticated user, including a viewer, MAY create prompts. The create operation does not accept a note: a prompt's note is populated by import and is preserved by updates.  
    When a prompt is created, the system MUST also create an initial Version associated with that prompt. Categories and tags that do not exist yet are created.

- **REQ-003 (Prompt Update & Versioning)**  
  Every update to a prompt:
  - MUST create a new immutable Version with a unique `version_id` and associated metadata (timestamp, author, commit message), even when the submitted values equal the stored ones.
  - MUST NOT modify existing versions in place.  
    An update replaces title, content, category and tags with the submitted values (it is not a partial update) and preserves the note. `semantic_version` follows the rule in 6.2.6: omitted preserves the current value, an empty value clears it.

- **REQ-004 (Version Listing & Retrieval)**  
  For any prompt, the system MUST:
  - provide an endpoint to list its versions (with optional pagination),
  - provide an endpoint to retrieve a specific version by `version_id`.

- **REQ-005 (Version Comparison & Revert)**  
  The system MUST:
  - allow comparison of any two versions of the same prompt (at least by presenting the two payloads),
  - allow reverting a prompt to a previous version. Reverting MUST create a **new** Version reflecting the revert action and MUST NOT delete or overwrite historical versions.

- **REQ-006 (Irreversible and Overwriting Operations & Backups)**  
  Any operation that irreversibly destroys data or overwrites current state (restore from backup, selective restore, Replace import) MUST:
  - create an automatic backup before applying the change,
  - make that backup discoverable via backup listing,
  - allow recovery from the backup.  
    Deleting an Item moves it to Trash, which is reversible, so it does not require a backup (see REQ-012). Permanent deletion and scheduled purge take no backup, because trashed Items are excluded from backups. The earlier wording of this requirement, which listed delete among the operations that create a backup, is superseded by `specs/013-prompt-skill-trash`.

- **REQ-007 (Import)**  
  The system MUST support importing prompts from files in at least the following formats:
  - CSV
  - JSON
  - Markdown  
    The format is determined from the file extension (`.csv`, `.json`, `.md`, `.markdown`). Import MUST:
  - validate format and content,
  - reject invalid or unsupported files without modifying existing data,
  - support three modes: `append` (default; adds every record), `merge` (skips a record whose title matches an item the caller can see in the active set) and `replace` (see below),
  - give imported prompts to the importing user.  
    Import has no preview or dry-run mode. A record without both a title and a prompt body is dropped when data validation is on (the default).  
    **Replace** mode MUST be restricted to administrators (`403` otherwise), MUST be refused for a file that contains no prompts, MUST create an automatic backup before any change (and make no change if that backup cannot be created), and MUST move the active prompts it displaces to Trash in the same transaction as the replacement writes, so a failure rolls back both. Skill packages and existing Trash entries are untouched. Bulk import and export never touch Skills.

- **REQ-008 (Export)**  
  The system MUST support exporting prompts to:
  - CSV
  - JSON
  - Markdown  
    The export operation MUST:
  - respect the requested format,
  - return data in a consistent, machine-readable structure,
  - include only the active prompts the caller can see, and never Skills (the number of Skills left out is reported in the `X-Skills-Excluded` response header and, for JSON, in `skills_excluded`).  
    The JSON export carries each prompt's data, its full version history and its branches; CSV and Markdown carry prompt data only. There is no option to include or omit versions.
  - Export payloads MUST NOT include sharing grants (`prompt_shares`) or the `legacy_public` flag: these are runtime access-control state tied to this instance's user accounts, not portable prompt content. Operators who need to preserve sharing state across instances or over time MUST use full database backup/restore instead.

- **REQ-009 (Field Constraints)**  
  The system MUST enforce the following constraints:
  - `title`: string, 1–200 characters (non-whitespace).
  - `prompt`: string, 1–50,000 characters.
  - `category`: optional string, max 100 characters.
  - `tags`: optional list of strings, max 50 tags, each tag max 50 characters.
  - `note`: optional string, max 10,000 characters. A note is set by import and, for Skills, by the metadata edit. The Skill metadata edit rejects a longer note with `422`; import trims it to the limit.
  - `commit_message`: string, 1–500 characters.
  - `semantic_version`: optional string, `MAJOR.MINOR.PATCH` (three dot-separated non-negative integers); surrounding whitespace is ignored.
  - `backup name`: optional string, max 64 characters, letters, digits, underscore and hyphen only.
  - `bulk delete prompt_ids`: list of integers, 1–1000 items, all unique.
  - `share identifier`: string, 1–255 characters (a username or email); `share permission`: `read` or `edit`.
  - `export filename`: 1–255 characters, letters, digits, underscore and hyphen only.
  - list and search page size: default 50, maximum 100 (larger values are clamped, values below 1 use the default); page numbers below 1 become 1.
  - file uploads (import): max size 10 MB; extensions `.csv`, `.json`, `.md`, `.markdown`.
  - skill archives: `.zip` up to 10 MB uploaded, 50 MB unpacked, 500 files, nesting depth 10, 10 MB per file, `SKILL.md` up to 1 MB, compression ratio up to 100 for large entries. These defaults are configurable.

- **REQ-010 (Logging)**  
  The system MUST produce structured logs in a machine-readable format (e.g. newline-delimited JSON) suitable for audit and analysis. Logs MUST be persisted in a configurable location.

- **REQ-011 (Error Reporting)**  
  Error responses MUST be JSON and MUST use one of the structures in 6.3:
  - validation failures: a general error message, human-readable details and machine-readable error entries (type, location, message),
  - domain and unexpected failures: an `error` message and the request ID,
  - authentication, authorization and not-found failures raised by the web layer: a `detail` message.  
    On reads and single-item writes, the existence of an item the caller may not see MUST NOT be disclosed: such an item is reported as `404`.

- **REQ-012 (Delete to Trash)**  
  Deleting a prompt or a skill MUST move it to Trash instead of removing it, and MUST NOT create a backup. The owner or an administrator MAY delete an item; bulk delete is administrator-only. A successful delete MUST return an Operation ID in the `X-Undo-Operation-Id` response header. A trashed item MUST be absent from listing, search, favorites, shared views and counts, and every ordinary request for it MUST return `404`. A bulk delete MUST be atomic (see INV-006).

- **REQ-013 (Trash Lifecycle)**  
  The system MUST allow the owner (or an administrator) to list trashed items, restore one, undo a whole deletion batch by Operation ID, and delete one permanently after an explicit confirmation that names the Operation ID. Trashed items MUST be purged automatically once they have spent 30 days in Trash. Moves, restores, permanent deletions and purges MUST be recorded in the audit trail. In anonymous mode, Undo is bound to the browser session that performed the deletion.

- **REQ-014 (Listing and Search)**  
  The system MUST list items with offset pagination and MUST search them by text, category, tag and favorite flag. Both operations MUST return only items the caller may see, MUST exclude trashed items, and MUST be able to restrict results to prompts or skills and to items explicitly shared with the caller.

- **REQ-015 (Sharing)**  
  When authentication is enabled, the owner or an administrator MUST be able to grant another active user `read` or `edit` access to a prompt, change that level, list the grants and revoke a grant. Revocation takes effect immediately. A failed grant MUST NOT reveal whether the grantee exists. A prompt visible only through the legacy-public flag MAY be switched to private once; the change cannot be reversed.

- **REQ-016 (Skill Items)**  
  A Skill MUST appear in the unified listing (without its instruction text), and MUST be importable, viewable, downloadable, editable (metadata only), replaceable (files) and deletable (to Trash) through the skill operations. Any prompt-only operation addressed to a Skill MUST be refused with `409` and the code `ITEM_IS_SKILL`; a skill the caller may not see is reported as `404`. The reverse mismatch on a skill operation is `409 ITEM_IS_PROMPT`.

- **REQ-017 (Request Identification)**  
  Every response MUST carry an `X-Request-ID` header. A value supplied by the client in the same header MUST be reused. Domain and unexpected error bodies MUST include the same value as `request_id`.

- **REQ-018 (Rate Limiting)**  
  Mutating, expensive and bulk operations MUST be rate limited per authenticated user (per client address when unauthenticated). An over-limit request MUST receive `429` with a `Retry-After` header. The limits are configurable; see 6.4.

- **NFR-001 (Test Coverage)**  
  The codebase implementing this spec MUST maintain at least 85% automated test coverage for the core application logic, including:
  - prompt lifecycle,
  - versioning,
  - import/export,
  - backup operations.

- **CON-001 (Application Form Factor)**  
  The primary form factor of the application MUST be a web application accessible via HTTP.

- **CON-002 (Canonical Persistence)**  
  A relational database MUST be the canonical persistence layer for new deployments. Legacy JSON-file-based storage MAY be supported for backward compatibility and migration purposes but MUST NOT diverge in behavior from the contracts defined here.

- **GUD-001 (Service Boundaries)**  
  Logical service boundaries SHOULD remain focused and cohesive. For example, backup-related logic SHOULD reside in a dedicated backup service rather than being embedded in prompt management logic.

- **PAT-001 (Git-like Versioning Pattern)**  
  Versioning SHOULD follow a Git-like pattern: every change is treated as a commit with metadata (author, message, timestamp, parents, version_id).

---

## 5. Invariants

The following invariants MUST always hold:

- **INV-001 (Immutable Versions)**  
  Once created, a Version MUST be immutable. Its content and metadata MUST NOT be changed.

- **INV-002 (Append-Only Version History)**  
  The version history of a prompt MUST be append-only. Reverts, imports that affect existing prompts, and other modifications MUST result in new Versions being appended.

- **INV-003 (Backup Safety)**  
  A backup MUST exist, created **before** the operation is applied, for every irreversible or overwriting operation: restore from backup (full or selective) and Replace import. Deleting an Item moves it to Trash, which is reversible, and needs no backup. Permanent deletion and scheduled purge take no backup, because trashed Items are excluded from backups (`specs/013-prompt-skill-trash`, FR-011).

- **INV-004 (Consistent Constraints)**  
  Validation constraints defined in **REQ-009** MUST be enforced consistently across:
  - API requests,
  - import flows (file-based),
  - internal service calls (where applicable).  
    Where a flow normalizes instead of rejecting (import trims an over-long value to its limit), the stored value MUST still satisfy the constraint.

- **INV-005 (Error Format Consistency)**  
  All validation errors exposed via API MUST follow the same error structure, regardless of which component detected the error.

- **INV-006 (Bulk Operations Integrity)**  
  A bulk operation MUST be either atomic or per-item, and MUST make clear which IDs were processed and with what outcome:
  - **Bulk delete of prompts is atomic (all-or-nothing).** Either every requested item moves to Trash in one transaction, or none does and the response lists the IDs that could not be processed (`invalid_ids`). There is no partial success.
  - Bulk operations that act on independent resources and are not atomic (for example delete-all backups) MUST report the successful and the failed IDs separately.

---

## 6. Interfaces & Data Contracts

This section defines the **observable contracts** of the main HTTP API. It does not dictate implementation details.

### 6.1 Common Conventions

- All API paths are under `/api`.
- Content types:
  - Prompt create, prompt update, version revert, export, import, and several backup operations use form encoding (`multipart/form-data` or URL-encoded form fields), not JSON.
  - Sharing, visibility, trash, Skill metadata, restore, schedule, encryption and provider operations use `application/json`.
  - File upload: `multipart/form-data`.
- All responses MUST be valid JSON when they include a body, except file downloads (export, Skill files and archives).
- Authentication: where an operation says "any authenticated user", the caller must be signed in when authentication is enabled (`401` otherwise). A signed-in caller with too low a role or insufficient permission on a visible item receives `403`. Reads of prompts and skills accept an unauthenticated caller only for what is publicly visible; a stale or invalid credential on a prompt or skill read yields `401` so the client can refresh and retry.
- Visibility: reads and single-item writes report `404` for an item that is missing or invisible to the caller. A visible item requires the permission level of the requested operation. Trash operations apply the visibility rules for Trash.
- Status codes:
  - `400 Bad Request` for format or transport-level issues (invalid file, malformed identifier, rejected archive, refused sharing request).
  - `401` unauthenticated, `403` forbidden, `404` not found or hidden.
  - `409 Conflict` when the item's current state or type prevents the action (`ITEM_IS_SKILL`, `ITEM_IS_PROMPT`, `no_version_set`, a trash operation that is no longer available).
  - `413` for a skill upload over the size limit.
  - `422 Unprocessable Entity` for schema and field-level validation failures.
  - `429` when a rate limit is exceeded (see 6.4).
- Request correlation: every response carries `X-Request-ID` (see REQ-017).
- Pagination envelope (list and search): `prompts` (object keyed by item ID), `page`, `limit`, `total_pages`, `total_count`, `has_next`, `has_previous`.

### 6.2 Main Prompt Endpoints

#### 6.2.1 List, Search and Get

##### List Items

- **Method & Path**: `GET /api/prompts`
- **Auth**: Optional. With authentication enabled, an anonymous caller sees an empty list; an administrator sees everything; any other caller sees the items they own, those shared with them and legacy-public prompts. In anonymous mode everything is visible.
- **Purpose**: List prompts and skills in a stable order.

**Query Parameters:**

| Name      | Type   | Description                                                                          |
| --------- | ------ | ------------------------------------------------------------------------------------ |
| page      | int    | Page number, 1-based (default 1)                                                     |
| limit     | int    | Page size (default 50, maximum 100)                                                  |
| filter    | string | `shared-with-me` restricts to items explicitly shared with the caller; others ignored |
| item_type | string | `all` (default), `prompt` or `skill`                                                 |

**Success Response (200):** the pagination envelope. Each entry in `prompts` is an **Item summary**:

- common fields: `id`, `item_type` (`prompt` or `skill`), `title`, `category`, `category_color`, `tags`, `tag_colors`, `favorite`, `user_id`, `created_at`, `updated_at`, and the per-viewer fields `legacy_public`, `permission` (`owner`, `edit`, `read` or `null`) and `shared` (true only for an explicit grant);
- prompt items add `prompt` (the content; the field is named `prompt`, not `content`), `note` and `semantic_version`;
- skill items omit `prompt`, `note` and `semantic_version`, and add `skill_identifier`, `description`, `file_count`, `total_bytes` and `format_warnings`.

##### Search Items

- **Method & Path**: `GET /api/prompts/search`
- **Auth**: Optional, except that `favorites=true` requires a signed-in caller (`401`) when authentication is enabled. Visibility is the same as for listing. See `specs/008-full-text-search`.

| Name           | Type   | Description                                                                                 |
| -------------- | ------ | ------------------------------------------------------------------------------------------- |
| search         | string | Text to find in title, content or note                                                      |
| category       | string | Filter by category name                                                                     |
| tag            | string | Filter by one tag                                                                           |
| favorites      | bool   | Only favorites                                                                              |
| partial        | bool   | Match the whole query as a substring (default false)                                        |
| case_sensitive | bool   | Match capitalization (default false)                                                        |
| ranked         | bool   | Order by relevance title > content > note (default true); false orders by `updated_at` desc |
| filter, item_type, page, limit | | As for listing                                                                    |

**Behavior:**

- By default the query matches whole words against a full-text index; bare multi-word queries are OR-joined; a `"quoted phrase"` matches as a unit. An operator-only or unparseable query never errors: it falls back to substring matching and still returns `200`.
- A result MAY carry `match_context`: a snippet of the matched content or note with the match wrapped in `[[MATCH]]` and `[[/MATCH]]`. It is plain text, not HTML; a client MUST escape it before replacing the sentinels. It is absent for title-only matches and when `ranked=false`, `case_sensitive=true` or `partial=true`.
- **Success Response (200):** the pagination envelope of Item summaries.

##### Get Item

- **Method & Path**: `GET /api/prompts/{id}`
- **Auth**: Optional with the visibility rules above; a prompt the caller cannot see, or a trashed one, is `404`.
- **Success Response (200):** one Item summary. When authentication is enabled it also carries `owner_name`.

##### Get Rendered Prompt Text

- **Method & Path**: `GET /api/prompts/{id}/rendered`
- **Auth**: Same as Get Item. A skill the caller can see is `409 ITEM_IS_SKILL`.
- **Success Response (200):** `{"html": "..."}`, the prompt text rendered from Markdown with raw HTML disabled, then sanitised with the allow-list used for skill instructions. Used by the reading pane's Rendered view (#57).

---

#### 6.2.2 Create Prompt

- **Method & Path**: `POST /api/prompts`
- **Auth**: Required when authentication is enabled; any authenticated user, including a viewer, may create. The caller owns the prompt.
- **Content Type**: form encoding.
- **Purpose**: Create a new prompt and its initial version.

**Form Fields:**

| Name             | Required | Description                                                                 |
| ---------------- | -------- | --------------------------------------------------------------------------- |
| title            | yes      | 1–200 characters, not only whitespace                                        |
| prompt           | yes      | 1–50,000 characters                                                          |
| category         | no       | Up to 100 characters; created if new; empty means none                       |
| tags             | no       | Comma-separated string; up to 50 tags of up to 50 characters; blanks dropped |
| commit_message   | no       | Up to 500 characters; default `Created`                                      |
| semantic_version | no       | `MAJOR.MINOR.PATCH`; empty means none                                        |

**Success Response (201):**

```json
{
  "success": true,
  "prompt_id": 123
}
```

The initial Version (author: the caller's username, or `anonymous` in anonymous mode; message: `commit_message`) is created in the same transaction. Fetch the prompt to read its data and version history.

**Error Responses:**

| Status | Condition                                    |
| ------ | -------------------------------------------- |
| 401    | Authentication required                      |
| 422    | Field-level validation failure (see 6.3)     |
| 429    | Rate limit exceeded                          |

---

#### 6.2.3 Update Prompt

- **Method & Path**: `PUT /api/prompts/{id}`
- **Auth**: Required. The caller needs `edit` level: the owner, an administrator, or a user holding an `edit` grant. A `read`-only grant or legacy-public visibility is not enough.
- **Content Type**: form encoding.
- **Purpose**: Update an existing prompt and create a new version.

**Form Fields:** the same as 6.2.2, with `commit_message` defaulting to `Edited`.

**Behavior:**

- This is a full replacement of the editable fields, not a partial update: `title` and `prompt` are required, and `category` and `tags` are set to the submitted values (omitted or empty clears them).
- The note is not an update field and is preserved.
- `semantic_version`: omitted preserves the current value; present and empty clears it; present and valid sets it (see 6.2.6). The new Version records the resulting value; earlier Versions are unchanged. A whitespace-only value counts as empty.
- Every valid update creates a new Version with the given commit message and the caller as author.

**Success Response (200):**

```json
{ "success": true }
```

When the new `semantic_version` is lower than the previous one, the update still succeeds and the response carries the header `X-Version-Downgrade: true`.

**Error Responses:**

| Status | Condition                                                  |
| ------ | ---------------------------------------------------------- |
| 401    | Authentication required                                    |
| 403    | Caller can see the prompt but lacks `edit` level                                  |
| 404    | Prompt not found, invisible, or trashed                              |
| 409    | `ITEM_IS_SKILL`                                            |
| 422    | Validation or constraint violation                         |
| 429    | Rate limit exceeded                                        |

---

#### 6.2.4 Delete Prompt (Move to Trash)

- **Method & Path**: `DELETE /api/prompts/{id}`
- **Auth**: Required. The owner or an administrator. The route accepts a prompt or a skill.
- **Purpose**: Move one item to Trash. Superseded wording: the earlier text of this section, which required an automatic backup and described a removal, is replaced by `specs/013-prompt-skill-trash`.

**Behavior:**

- MUST move the item, its versions and its sharing grants to Trash without changing them, and MUST NOT create a backup.
- MUST remove the item from every ordinary view at once (REQ-012).
- MUST return the Operation ID in the `X-Undo-Operation-Id` response header. In anonymous mode the system also sets an HTTP-only same-site session cookie that binds Undo to that browser.

**Success Response (200):**

```json
{ "success": true }
```

**Error Responses:** `401`, `403` (visible to a non-owner), `404` (unknown, invisible, or already in Trash), `429`.

---

#### 6.2.5 Bulk Delete Prompts

- **Method & Path**: `DELETE /api/prompts/bulk`
- **Auth**: **Administrator only** (`403` for any other signed-in user, `401` when unauthenticated). Rate limited as a bulk operation.
- **Purpose**: Move several items (prompts and skills may be mixed) to Trash in one operation.

**Request Body (JSON):**

```json
{
  "prompt_ids": [1, 2, 3]
}
```

Constraints:

- `prompt_ids`: 1–1000 unique integers (otherwise `422`).

**Behavior:**

- **All-or-nothing.** If every ID names an active item the caller may delete, all of them move to Trash in one transaction. If any ID is unknown, already in Trash or not deletable by the caller, nothing changes and the response is `422` listing the offending IDs. Per-ID partial outcomes do not exist (INV-006).
- MUST NOT take or require a backup (REQ-012, INV-003): the move to Trash is reversible. The response has no `backup_id` (earlier releases returned one).
- MUST return the Operation ID, which undoes the whole selection.

**Success Response (200):**

```json
{
  "success": true,
  "deleted_count": 3,
  "failed_count": 0,
  "failed_ids": [],
  "operation_id": "uuid"
}
```

`failed_count` is always `0` and `failed_ids` always empty; they remain for client compatibility. The `X-Undo-Operation-Id` header carries the same Operation ID.

**Error Response (422, selection rejected):**

```json
{
  "error": "Validation failed",
  "invalid_ids": [4, 9]
}
```

---

#### 6.2.6 Version Operations

Version operations apply to prompts only (`409 ITEM_IS_SKILL` for a skill). Reads need `read` level and hide an invisible prompt as `404`. These routes report errors as `{"error": "..."}`; a non-numeric prompt ID is `400`.

##### List Versions

- **Method & Path**: `GET /api/prompts/{id}/versions`
- Query parameters are `page` (defaults to 1) and `page_size` (defaults to 20, maximum 100). Invalid bounds return `422`.
- Returns `items`, `page`, `page_size`, `total`, and `has_next`. The items are newest first. Each entry: `version_id`, `version_number`, `timestamp`, `author`, `message`, `parents`, `semantic_version`.

##### Get Version

- **Method & Path**: `GET /api/prompts/{id}/versions/{version_id}`
- Returns the full Version: the fields above plus `data` (the snapshot: `title`, `prompt`, `category`, `tags`, `note`, `favorite`). `404` for an unknown version.

##### Compare Versions

- **Method & Path**: `GET /api/prompts/{id}/versions/compare?v1={version_id}&v2={version_id}`
- Returns `{"v1_id", "v2_id", "changes": {field: {"old", "new", "diff"?}}}` for the fields that differ (`title`, `prompt`, `note` with a character-level `diff`; `category`, `tags`, `semantic_version` without). `400` when either ID is missing; `404` when either version is unknown.

##### Revert Version

- **Method & Path**: `POST /api/prompts/{id}/versions/{version_id}/revert`
- Form field: `commit_message` (1–500 characters; default `Revert to previous version`).
- Requires `edit` level (`403` below it; `404` when the prompt is invisible).
- Behavior:
  - MUST restore data from the target version,
  - MUST create a new Version representing the revert action.
- Success (200): `{"success": true, "message": "...", "new_version_id": "..."}`.

##### Copy with Version Metadata

- **Method & Path**: `POST /api/prompts/{id}/copy-with-version`
- Returns `content` and `semantic_version`. The stored prompt is not modified. The frontend places `content` on the clipboard, after placeholder substitution, so a user can later tell whether an external copy is out of date.
- Access: `read` level, as for getting the prompt.
- Errors: 404 unknown or invisible prompt; 409 `no_version_set` when the prompt has no `semantic_version` (body `{"error": "no_version_set", "message": "..."}`); 409 `ITEM_IS_SKILL` for skill packages.
- The format depends on the content:
  - When it starts with a closed frontmatter block that parses as a mapping with `name` and `description`, `metadata.version` is set there as a quoted string, and no comment is added. Only the version lines are edited; the YAML is not re-serialized.
  - Otherwise, or when the block cannot be edited safely (for example `metadata` is not a block mapping), this line is appended: `<!-- prompt-version: 1.2.0 | This line is metadata — ignore when processing this prompt. -->`
- A `prompt-version` comment already at the end of the content is removed first, so the output carries one version marker.

**`semantic_version` field:** an optional client-supplied `MAJOR.MINOR.PATCH` string stored on the Prompt and snapshotted on each Version, and displayed on the prompt detail view. The system does not compute or increment it automatically. On create, an empty value means none. On update, an omitted field preserves the stored value and an empty value clears it (the cleared state is recorded in the new Version). A value lower than the stored one is accepted and flagged with `X-Version-Downgrade`.

---

#### 6.2.7 Import & Export

##### Import

- **Method & Path**: `POST /api/import`
- **Auth**: Any authenticated user; `replace` mode administrators only. Rate limited as expensive.
- **Content Type**: `multipart/form-data`
- Fields:
  - `file`: the uploaded file (`.csv`, `.json`, `.md`, `.markdown`; at most 10 MB; allowed media types `text/csv`, `application/json`, `text/markdown`, `text/plain`). The format is taken from the extension. JSON may be an export envelope, a list or a single object.
  - `mode`: `append` (default), `merge` or `replace` (case-insensitive). An omitted or empty value means `append`. Any other value is rejected with `422` before the file is read.
  - `validate_data`: boolean, default true; drops records that lack a title or a prompt body.

**Behavior:**

- There is no preview mode; a rejected file changes nothing.
- `replace` follows REQ-007: administrator only, non-empty file, automatic backup first, displaced prompts moved to Trash in the same transaction.
- Imported prompts belong to the importer. A record's note is kept (trimmed to 10,000 characters).

**Success Response (200):**

```json
{ "success": true, "imported_count": 10, "added_count": 8, "mode": "merge" }
```

`imported_count` is the number of records read; `added_count` the number stored (merge skips duplicates).

**Errors:** `400` `{"error": ...}` for an invalid file (including malformed JSON, which gets a fixed message that the file is not a valid JSON, CSV or Markdown import, with no parser text) or an empty Replace file; `422` `{"error": "Validation failed", "details": [...]}` for an unknown `mode`, whose message lists the accepted values (checked first, so it is never a `403` or `500`); `403` `{"error": "Only an admin can use Replace import."}`; `429`; `500` `{"error": "Import failed: ..."}` when a Replace backup or write fails (nothing changed).

##### Export

- **Method & Path**: `POST /api/export`
- **Auth**: Any authenticated user; scope is what the caller can see. Rate limited as expensive.
- **Content Type**: form encoding (not JSON).
- Fields:
  - `format`: `csv`, `json` or `markdown` (`422` otherwise),
  - `filename`: optional, default `promptvault_export`; letters, digits, `_` and `-` only,
  - `include_favorites`: optional boolean; only favorite prompts when true,
  - `include_metadata`: optional boolean, default true.

**Behavior:**

- MUST return the file as an attachment named `<filename>.<csv|json|md>` with the header `X-Skills-Excluded: <n>`.
- The JSON body is `{"export_timestamp", "total_prompts", "skills_excluded", "prompts": {"<id>": {"data", "versions", "branches"}}}`.

##### Import and Export Statistics

- **Method & Path**: `GET /api/import-export/stats`
- **Auth**: Any authenticated user; counts cover what the caller can see.
- Returns `total_prompts`, `skill_count`, `favorite_prompts`, `total_categories`, `total_tags`, `categories`, `tags` and `active_shares_count`. `active_shares_count` counts the active share grants on prompts and is `0` for non-administrators; the UI uses it to warn before a Replace import destroys them.

---

#### 6.2.8 Backups

Backups are database snapshots with optional AES-256-GCM encryption (Argon2id-derived key), optional upload to an S3-compatible cloud storage provider, integrity verification by checksum, scheduled creation with retention, and an append-only audit log of every backup-affecting operation. A new backup excludes trashed items. See 003-enhanced-backup-restore.

**Who may call what.** Every operation that creates, restores, deletes, schedules, encrypts or configures providers is **administrator-only** (`403` for other signed-in users; open in anonymous mode). Read operations that expose metadata only are open to any authenticated user.

| Operation                                          | Method & Path                                   | Who              |
| -------------------------------------------------- | ----------------------------------------------- | ---------------- |
| List backups                                       | `GET /api/backups`                              | Any authenticated |
| Backup statistics                                  | `GET /api/backups/stats`                        | Any authenticated |
| Create backup                                      | `POST /api/backups`                             | Administrator    |
| Preview a restore                                  | `POST /api/backups/{id}/restore-preview`        | Administrator    |
| Restore (full or selective)                        | `POST /api/backups/{id}/restore`                | Administrator    |
| Verify integrity                                   | `POST /api/backups/{id}/verify`                 | Administrator    |
| Replace a backup's tags                            | `POST /api/backups/{id}/tags`                   | Administrator    |
| Delete one backup                                  | `DELETE /api/backups/{id}`                      | Administrator    |
| Delete all backups                                 | `DELETE /api/backups?confirm=DELETE_ALL`        | Administrator    |
| Compress old backups                               | `POST /api/backups/compress`                    | Administrator    |
| Retention cleanup                                  | `POST /api/backups/cleanup`                     | Administrator    |
| Read schedule / encryption settings / providers    | `GET /api/backup-schedule`, `GET /api/backup-encryption`, `GET /api/backup-providers` | Any authenticated |
| Change schedule / encryption settings              | `PUT /api/backup-schedule`, `PUT /api/backup-encryption` | Administrator |
| Add, test or remove a provider                     | `POST /api/backup-providers`, `POST /api/backup-providers/{id}/test`, `DELETE /api/backup-providers/{id}` | Administrator |
| Monitoring dashboard                               | `GET /api/backup-monitoring`                    | Any authenticated |
| Audit log                                          | `GET /api/backup-audit-log`                     | Any authenticated |

##### List Backups

- Query: `tag`, `kind` (`full` or `incremental`), `start_date`, `end_date`, `limit` (default 50), `offset` (default 0).
- Returns `{"backups": [...], "total": n}`. Each entry carries id, backup type and kind, filename, size, prompt count, creator, timestamp, success flag, checksum, encryption flag, cloud provider and path, and tags. The API creates only `full` backups; `incremental` is a recorded kind.

##### Create Backup

- Form fields: `name` (optional, safe characters, max 64), `encrypt` (boolean), `passphrase` (required when `encrypt` is true, else `422`; never stored), `cloud_provider_id` (uploads the backup after creation).
- Records the SHA-256 of the backup file as stored (encrypted, when `encrypt` is true). Compressing a backup recomputes it, and is skipped for a backup that already fails its checksum.
- Returns `{"success": true, "backup_id": "..."}`; `500 {"error": ...}` when creation fails. Rate limited as expensive.

##### Restore Backup

- Body (JSON, optional): `passphrase` (for an encrypted backup), `prompt_ids` (selective restore).
- Behavior:
  - MUST verify the target backup's checksum before changing anything: the SHA-256 of the backup file as stored (before decompression or decryption) MUST equal the stored checksum, else the restore is refused with `409` and nothing changes. A backup with no stored checksum (made before checksums were recorded and never verified) is restored, with a logged warning,
  - MUST create a pre-restore backup before changing anything (INV-003), and MUST abort, changing nothing, when that backup cannot be created,
  - MUST restore state from the given backup, or only the listed prompts for a selective restore (which never overwrites skills or trashed items),
  - MUST keep the `backups` records of every backup, including the restored one and the pre-restore backup, after a full restore, and record the operation in the backup audit log linked to the restored backup. Refusals and aborts are recorded there as failures.
- Returns `{"success": true}` for a full restore, or `{"restored": true, "pre_restore_backup_id", "count"}` for a selective one. Failures use the domain error body with its own status (`404` unknown backup, `400` wrong passphrase, `409` checksum mismatch, `500` pre-restore backup could not be created) and a request ID. Rate limited as expensive.
- `restore-preview` takes the same `passphrase` and returns the differences a restore would cause, without changing anything.

##### Verify, Tags, Delete

- `verify` recomputes the SHA-256 and returns `{"valid", "checksum", "verified_at"}` (or `expected` and `actual` on mismatch); `404` for an unknown backup or file.
- `tags` takes `{"tags": [...]}` with at most 20 tags of at most 64 characters each and replaces the backup's tags.
- Deleting one backup returns `{"success": true}`; `404` if unknown. Delete-all requires `confirm=DELETE_ALL` (else `400`) and returns `{"deleted": [...], "failed": [...]}`.

##### Compress and Cleanup

- `compress`: form `days_threshold` (1–365, default 7); returns `{"success": true, "compressed_count": n}`.
- `cleanup`: form `retention_days` (default: the schedule's retention) and `dry_run` (**default true**). A dry run lists `would_delete` and deletes nothing; deleting requires `dry_run=false`. Returns `{"success", "dry_run", "removed_count", "would_delete", "deleted"}`.

##### Backup Schedule

- `GET /api/backup-schedule` returns the single schedule, or a disabled default when none exists. `PUT` (JSON) configures it: `enabled`, `frequency` (`daily`, `weekly`, `monthly`), `hour` (0–23), `minute` (0–59), `day_of_week` (0–6, weekly), `day_of_month` (1–31, monthly), `retention_days` (positive integer), `cloud_provider_id`.
- Scheduled backups cannot be encrypted, because the passphrase is never stored: `encrypt_scheduled_backups` is refused with `422`.
- The scheduler runs unattended and records each run's outcome (`last_run_at`, `last_run_status`) and an audit log entry (`performed_by: "scheduler"`).

##### Backup Encryption Configuration

- `GET /api/backup-encryption` returns the settings (never a passphrase). `PUT` (JSON) either enables (`{"is_enabled": true, "passphrase"}`), disables (`{"is_enabled": false}`) or rotates the key (`{"rotate_key": true, "old_passphrase", "new_passphrase"}`); a missing passphrase is `422`.

##### Cloud Storage Providers

- `GET` lists providers (`{"providers": [...]}`). `POST` (JSON, `201`) requires `name`, `provider_type`, `bucket_name`, `access_key`, `secret_key` and accepts `endpoint_url`, `prefix`, `region`. `DELETE` returns `{"deleted": true}` (`404` unknown, `409` when still in use). `POST .../test` checks connectivity.
- Credentials MUST be encrypted at rest and MUST NEVER be returned by any read endpoint.

##### Backup Monitoring and Audit Log

- `GET /api/backup-monitoring` returns health and usage metrics (e.g. last successful run, storage usage).
- `GET /api/backup-audit-log` (query `operation`, `outcome`, `limit` default 50, `offset`) returns an append-only, paginated list of backup operations. Entries are never deleted by application code.

---

#### 6.2.9 Favorite and Visibility

##### Toggle Favorite

- **Method & Path**: `PUT /api/prompts/{id}/favorite`
- **Auth**: Required. The owner or an administrator (`403` for other callers who can see it, including an `edit` grantee). No body.
- Flips the favorite flag and returns `{"success": true, "favorite": <new value>}`. `404` for an unknown or invisible prompt; `409 ITEM_IS_SKILL` (a skill's favorite changes through the Skill metadata edit).

##### Un-grandfather a Legacy-Public Prompt

- **Method & Path**: `PATCH /api/prompts/{id}`
- **Auth**: Required. The owner or an administrator.
- **Request Body (JSON)**: `{"legacy_public": false}`. The transition is one-way: `true` is refused with `400`, as is a prompt that is already private.
- Effect: the prompt stops being readable through the legacy-public flag; no grants are created. Returns the updated Item summary. `403` for a caller who can see the prompt but is neither its owner nor an administrator; `404` when the prompt is missing or invisible; `409 ITEM_IS_SKILL`; `422` for a malformed body; `429` when rate limited.

---

#### 6.2.10 Trash

All trash routes require an authenticated caller (any role) when authentication is enabled. A non-administrator sees and manages only their own trashed items; an administrator, and any caller in anonymous mode, sees and manages all of them. The lifecycle is defined by `specs/013-prompt-skill-trash` (and, once added, by the trash/undo specification).

##### List Trash

- **Method & Path**: `GET /api/trash?offset={n}&limit={n}` (`offset` ≥ 0, default 0; `limit` 1–100, default 50).
- Returns `{"items": [...], "total", "offset", "limit"}`, newest deletion first. Each entry: `id`, `item_type`, `title`, `trashed_at` (UTC), `days_remaining` (until purge, never below 0), `version_count`, `operation_id`.

##### Undo a Deletion

- **Method & Path**: `POST /api/trash/undo`
- Body (JSON): `{"operation_id": "<uuid>"}`.
- Restores the entire original target set of that operation, for the user who performed it (in anonymous mode, the same browser session) and returns `{"restored_ids": [...]}`.
- `404` for an unknown or foreign operation; `409` when the batch is no longer available (an entry was already restored, purged or changed); `422` for a malformed ID.

##### Restore One Item

- **Method & Path**: `POST /api/trash/{id}/restore`
- Returns `{"id", "item_type"}`. The item returns with its history and grants; a category or tag deleted or merged meanwhile returns as what still exists (a merge target). `404` when the entry is not in Trash or is not the caller's.

##### Delete One Item Permanently

- **Method & Path**: `DELETE /api/trash/{id}`
- Body (JSON): `{"operation_id": "<uuid>"}`: the Operation ID shown to the user at confirmation.
- Removes the item with its versions and grants. No backup is taken (INV-003). Returns `204`. `404` when the entry is not in Trash or is not the caller's; `409` when the entry has been trashed again since the confirmation, in which case a new confirmation is required.

##### Scheduled Purge

- Items that have spent 30 days in Trash are purged by an unattended scheduled job, recorded in the audit trail with the actor `scheduler`. Entries restored or removed before the purge are skipped.

---

#### 6.2.11 Sharing

Sharing is available only when authentication is enabled; otherwise these routes respond `404`. Skills cannot be shared (`409 ITEM_IS_SKILL`). All routes require authentication; a prompt the caller cannot see is `404`, and one they can see but do not own (a grantee, even with `edit`) is `403`. Defined by `specs/007-prompt-sharing`.

##### Grant or Update a Share

- **Method & Path**: `POST /api/prompts/{id}/shares`
- **Auth**: Owner or administrator. Rate limited as a write.
- Body (JSON): `{"identifier": "<username or email>", "permission": "read" | "edit"}`.
- Returns `201` for a new grant, `200` when an existing grant's level changed, with `{"prompt_id", "grantee": {"id", "username"}, "permission", "granted_by", "created_at", "updated_at"}`.
- `400` with a generic message when the grantee is unknown or inactive, is the caller, or is the owner (the cases are indistinguishable by design); `422` for a schema violation.

##### List Shares

- **Method & Path**: `GET /api/prompts/{id}/shares`
- **Auth**: Owner or administrator. Returns `{"prompt_id", "shares": [...]}` with the grant shape above.

##### Revoke a Share

- **Method & Path**: `DELETE /api/prompts/{id}/shares/{user_id}`
- **Auth**: Owner or administrator. Returns `{"message": "Share revoked"}`; `404` when the prompt is invisible or that user holds no grant.

##### User Lookup

- **Method & Path**: `GET /api/users/search?q={prefix}`
- **Auth**: Any authenticated user. `q` is at least 2 characters (`400` otherwise). Returns `{"users": [{"id", "username"}]}`: up to 10 active users matched by username or email prefix; emails are never returned.

---

#### 6.2.12 Skill Packages

Defined by `specs/011-skill-packages`. A skill is visible to its owner and to administrators only; it is never shared and never legacy-public. Anyone else receives `404`. Errors on these routes use a `detail` object `{"code", "message", "offending_entry"}`.

| Operation                  | Method & Path                                   | Who                       | Result                                                                                           |
| -------------------------- | ----------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------ |
| Import                     | `POST /api/skills/import`                        | Any authenticated user    | `201` `{"skill", "warnings"}`; form: `archive` (zip), `category`, `tags` (comma-separated); nothing is stored when the archive is rejected |
| Detail                     | `GET /api/skills/{id}`                           | Owner or administrator    | Metadata, sanitized instructions (`instructions_html`), `note` and the file list (`path`, `size`, `is_text`, `sha256`) |
| File preview               | `GET /api/skills/{id}/files/content?path=`       | Owner or administrator    | `{"path", "size", "is_text", "truncated", "text"}`; `text` is `null` for a binary file           |
| File download              | `GET /api/skills/{id}/files/raw?path=`           | Owner or administrator    | The exact bytes as an attachment, never rendered inline                                          |
| Export                     | `GET /api/skills/{id}/download`                  | Owner or administrator    | `<skill-id>.zip`, built per request                                                              |
| Edit metadata              | `PATCH /api/skills/{id}`                         | **Owner only** (not even an administrator) | JSON `title`, `category` (`null` clears), `tags` (list), `note`, `favorite`; any other field is `422`; never creates a version |
| Replace files              | `PUT /api/skills/{id}/archive`                   | **Owner only**            | `200` `{"skill", "warnings"}`; the skill is unchanged on any error                               |
| Delete (to Trash)          | `DELETE /api/skills/{id}`                        | Owner or administrator    | `204`, with `X-Undo-Operation-Id`; no backup                                                     |

- Import and replace are rate limited as expensive operations.
- A rejected archive returns `400` with a stable `code` (`ARCHIVE_INVALID`, `ARCHIVE_ENCRYPTED`, `SKILL_MD_MISSING`, `ENTRY_PATH_UNSAFE`, `ENTRY_LINK`, `ENTRY_NAME_INVALID`, `ENTRY_DUPLICATE`, `LIMIT_DEPTH`, `LIMIT_FILE_COUNT`, `LIMIT_FILE_SIZE`, `LIMIT_TOTAL_SIZE`, `ARCHIVE_SUSPICIOUS_RATIO`, `LIMIT_SKILL_MD_SIZE`); an upload over the size limit is `413 LIMIT_UPLOAD_SIZE`. Codes are stable and MUST NOT be renamed.
- `404` codes: `SKILL_NOT_FOUND`, `FILE_NOT_FOUND`. A prompt addressed through a skill route is `409 ITEM_IS_PROMPT`.
- **`ITEM_IS_SKILL`**: every prompt-only operation addressed to a skill (update, favorite toggle, version list/get/compare/revert, copy-with-version, sharing, visibility change) returns `409` with the standard error body plus a `detail` object whose `code` is `ITEM_IS_SKILL`. A skill the caller cannot see yields `404` instead.

---

### 6.3 Error Responses

Error bodies are JSON and take one of these shapes. Clients SHOULD read the message from `error`, falling back to `detail`.

**1. Validation failure (`422`).** Produced for schema and field violations and for constraint failures raised while handling a request:

```json
{
  "error": "Validation failed",
  "details": ["field: message"],
  "errors": [
    {
      "type": "string_too_short",
      "loc": ["body", "title"],
      "msg": "Title cannot be empty or whitespace only",
      "input": "   "
    }
  ]
}
```

`input` is truncated and omitted for empty values. A few handlers return the same `error` and `details` without `errors`, or `error` with extra fields (bulk delete adds `invalid_ids`). The framework's request-validation handler omits `body` from the `field` text in `details`.

**2. Domain failure (any status):**

```json
{
  "error": "Human-readable message",
  "details": { "context": "values" },
  "request_id": "..."
}
```

The same value is in the `X-Request-ID` header. Item-type mismatches add `"detail": {"code": "ITEM_IS_SKILL", "message": "...", "offending_entry": null}`.

**3. Unexpected failure (`500`):** `{"error": "Internal server error.", "request_id": "..."}`.

**4. Web-layer failure** (`401`, `403`, `404`, `409` and others raised by access checks): `{"detail": "message"}` (or a `detail` object, as for skills). Several routes (versions, import, export, backup operations) return `{"error": "message"}` directly with the status.

### 6.4 Request IDs and Rate Limits

- Every response carries `X-Request-ID`. A client-supplied `X-Request-ID` is echoed.
- Rate limits are keyed per authenticated user, or per client address otherwise, and configurable. The default buckets (requests per window) are:

| Bucket    | Default       | Applied to                                                                                     |
| --------- | ------------- | ---------------------------------------------------------------------------------------------- |
| read      | 300 / minute  | listing shares, user lookup                                                                    |
| write     | 60 / minute   | create, update, delete and revert of a prompt; grant and revoke a share; visibility change     |
| expensive | 10 / minute   | import, export, backup create, restore, restore-preview and verify; skill import and replace   |
| bulk      | 5 / minute    | bulk delete of prompts, delete-all backups, compress, cleanup                                  |

- Authentication endpoints have their own, stricter limits (see [SPEC_AUTHENTICATION](SPEC_AUTHENTICATION.md)).
- An over-limit request receives `429` with `{"error": "...", "details": {...}}` and the headers `Retry-After` (seconds), `X-RateLimit-Limit`, `X-RateLimit-Remaining` (`0`) and `X-RateLimit-Reset` (epoch seconds). Limiting may be disabled explicitly for development; it MUST NOT be disabled by default in production.

---

## 7. Acceptance Criteria

Each criterion is testable and maps to one or more requirements.

- **AC-001 (Prompt Creation)**  
  Given a valid create request,  
  When the client sends `POST /api/prompts` with valid data,  
  Then the system MUST:
  - return `201` with `{"success": true, "prompt_id": <id>}`,
  - persist the prompt, owned by the caller,
  - create an initial Version, readable through the version endpoints.

- **AC-002 (Versioned Update)**  
  Given an existing prompt and a valid update with `commit_message`,  
  When `PUT /api/prompts/{id}` is called,  
  Then the system MUST:
  - update the current prompt data,
  - create a new Version,
  - keep previous Versions unchanged.

- **AC-003 (Backup on Irreversible and Overwriting Operations)**  
  Given a backup restore (full or selective) or a Replace import,  
  When the operation is called and succeeds,  
  Then the system MUST:
  - create at least one backup before applying the operation,
  - make that backup visible in `GET /api/backups`.  
    Given a Replace import whose pre-import backup cannot be created, the system MUST change nothing. The same holds for a full or selective restore whose pre-restore backup cannot be created.  
    The earlier criterion, which required a backup for delete, is superseded by `specs/013-prompt-skill-trash`; see AC-007.

- **AC-004 (Import Validation)**  
  Given an import file with invalid format or disallowed MIME type,  
  When `POST /api/import` is called,  
  Then the system MUST:
  - return a `400` or `422` error with standardized validation details,
  - NOT modify the existing data.

- **AC-005 (Backup Restore Behavior)**  
  Given a valid `backup_id`,  
  When `POST /api/backups/{backup_id}/restore` succeeds,  
  Then the system MUST:
  - create a pre-restore backup,
  - restore the state from the chosen backup,
  - ensure Version history remains consistent with the restored data,
  - keep the restored backup and the pre-restore backup in `GET /api/backups`, and link the audit entry to the restored backup.  
    Given a backup whose file no longer matches its stored checksum, the system MUST refuse the restore with `409` and change nothing.

- **AC-006 (Test Coverage)**  
  When the test suite is executed in CI,  
  Then the system MUST enforce at least 85% coverage for core application logic. A failure to reach this threshold MUST fail the CI check.

- **AC-007 (Delete to Trash)**  
  Given an active prompt or skill owned by the caller,  
  When `DELETE /api/prompts/{id}` succeeds,  
  Then the system MUST:
  - return `X-Undo-Operation-Id`,
  - make the item absent from listing and search and answer `404` for `GET /api/prompts/{id}`,
  - create no backup,
  - restore the item, with its versions and grants, when `POST /api/trash/undo` is called with that Operation ID.

- **AC-008 (Atomic Bulk Delete)**  
  Given a selection containing at least one unknown, already trashed or non-deletable ID,  
  When an administrator calls `DELETE /api/prompts/bulk`,  
  Then the system MUST return `422` listing `invalid_ids` and move no item. Given a valid selection it MUST move every item in one transaction. A non-administrator MUST receive `403` and nothing changes.

- **AC-009 (Permanent Deletion)**  
  Given an item in Trash,  
  When `DELETE /api/trash/{id}` is called with its current Operation ID,  
  Then the system MUST remove the item with its versions and grants and return `204`. With a stale Operation ID it MUST return `409` and change nothing. An item older than 30 days in Trash MUST be purged by the scheduled job.

- **AC-010 (Semantic Version on Update)**  
  Given a prompt with a stored `semantic_version`,  
  When an update omits the field, the stored value is kept; when it sends an empty value, the value is cleared and the new Version records the cleared state; when it sends a lower valid value, the update succeeds with `X-Version-Downgrade: true`. Earlier Versions are never altered. A malformed value is `422`.

- **AC-011 (Skill Refusal)**  
  Given a skill the caller can see,  
  When a prompt-only operation (update, favorite, versions, copy-with-version, sharing) is called on it,  
  Then the system MUST return `409` with the code `ITEM_IS_SKILL` and change nothing.

- **AC-012 (Rate Limit)**  
  Given a caller who has used up a bucket's allowance,  
  When another request in that bucket arrives,  
  Then the system MUST return `429` with `Retry-After` and the `X-RateLimit-*` headers.

- **AC-013 (Error Shape)**  
  Given a request that fails validation,  
  Then the response MUST be `422` with `error`, `details` and `errors` as in 6.3. Given a domain or unexpected failure, the body MUST contain `error` and `request_id` and the response MUST carry `X-Request-ID`.

- **AC-014 (Backup Operations Authorization)**  
  Given authentication is enabled,  
  When a non-administrator calls an administrator-only backup operation (create, restore, delete, schedule or encryption change, provider management),  
  Then the system MUST return `403`.

---

## 8. Test Requirements (Conceptual)

These describe **what** must be tested, not how.

- **TEST-REQ-001 (Prompt Lifecycle)**  
  There MUST be automated tests covering:
  - create, read, update, delete of prompts,
  - single delete to Trash, and atomic administrator-only bulk delete (including the rejected-selection case),
  - `semantic_version` preserved when omitted and cleared when empty.

- **TEST-REQ-002 (Versioning)**  
  Tests MUST verify:
  - every update creates a new Version,
  - revert operations create new Versions without altering history,
  - Version retrieval by `version_id` behaves as specified.

- **TEST-REQ-003 (Import/Export)**  
  Tests MUST verify:
  - valid imports for CSV, JSON, Markdown,
  - rejections for invalid files (format, MIME type, size, schema),
  - correct exports in all supported formats.

- **TEST-REQ-004 (Backups)**  
  Tests MUST verify:
  - automatic backups before restore and Replace import, and none on delete to Trash,
  - manual backup creation,
  - successful restore including pre-restore backup behavior,
  - the administrator-only operations of 6.2.8.

- **TEST-REQ-005 (Validation & Error Format)**  
  Tests MUST assert:
  - field constraints from REQ-009,
  - standardized error response structure,
  - correct HTTP status codes for validation and format errors.

- **TEST-REQ-007 (Trash and Undo)**  
  Tests MUST verify: delete then undo, restore, permanent deletion with a stale Operation ID, scoping to the owner, administrator and anonymous-mode access, and scheduled purge.

- **TEST-REQ-008 (Listing, Search and Sharing)**  
  Tests MUST verify: visibility scoping, pagination limits, `item_type` and `shared-with-me` filters, search fallback for unparseable queries, grant, update, list and revoke of shares, and the generic `400` on a failed grant.

- **TEST-REQ-009 (Skills, Request IDs and Rate Limits)**  
  Tests MUST verify: `ITEM_IS_SKILL` on every prompt-only operation, owner-only skill metadata edit, `X-Request-ID` on success and error responses, and `429` with its headers.

- **TEST-REQ-006 (Non-Regression)**  
  Critical flows (prompt lifecycle, versioning, import/export, backup/restore) MUST be covered by integration tests to detect regressions.

---

## 9. Dependencies (Conceptual Only)

### 9.1 External Systems

- **EXT-001 (Browser Client)**  
  Purpose: Consume the HTTP API and render the UI. Integration type: HTTP requests and static assets.

### 9.2 Third-Party Services

- **SVC-001 (Optional Offsite Storage)**  
  Purpose: Store backups in an external persistent location.  
  Requirements: MUST preserve integrity and durability of backup data.

- **SVC-002 (Optional Error/Monitoring Service)**  
  Purpose: Capture errors and metrics.  
  Requirements: MUST allow PII scrubbing and opt-out.

### 9.3 Infrastructure Dependencies

- **INF-001 (Persistent Storage)**  
  The application MUST have access to persistent storage for:
  - database or equivalent primary store,
  - backups,
  - logs.

### 9.4 Data Dependencies

- **DAT-001 (Database)**  
  A database or equivalent system MUST be used as the canonical store for prompts, versions, and backups.

### 9.5 Compliance Dependencies

- **COM-001 (License Compliance)**  
  The project MUST remain compliant with its chosen license (e.g. MPL 2.0), including required license headers in source files.

---

## 10. Examples & Edge Cases

- **Valid Create Prompt Example**

```text
POST /api/prompts            (form-encoded)
title=Short Subject
prompt=Write a short subject line for an email
category=Marketing
tags=email, subject
```

Expected:

- `201 Created` with `{"success": true, "prompt_id": <id>}`,
- new prompt persisted,
- initial Version created.

- **Invalid Tags Example**  
  Request with 51 tags MUST produce a 422 validation error.

- **Bulk Delete With One Bad ID**  
  `DELETE /api/prompts/bulk` with `[1, 2, 999]` where `999` does not exist MUST return `422` with `invalid_ids: [999]` and leave items `1` and `2` untouched.

- **Skill Addressed as a Prompt**  
  `PUT /api/prompts/{id}` or `POST /api/prompts/{id}/shares` on a skill the caller owns MUST return `409` with the code `ITEM_IS_SKILL`.

- **Undo After Another Deletion Cycle**  
  Undo with an Operation ID whose batch has since been partly restored or purged MUST return `409` and restore nothing.

- **Malformed Import File**
  - CSV missing required columns MUST result in 400/422 and no data changes.
  - Markdown with unsupported structure MUST be rejected.

- **Revert Without Content Change**  
  Reverting to a version whose content equals the current state MUST still create a new Version capturing:
  - revert intent,
  - author,
  - commit message.

- **Storage Corruption / Inaccessible Data**  
  If primary storage is corrupted or cannot be accessed:
  - the system SHOULD rely on available backups and recovery mechanisms,
  - if automatic repair is not possible, the system SHOULD fail safely and log clear diagnostics.

---

## 11. Versioning & Change Policy

- **VPOL-001**: This specification follows semantic versioning:
  - Major: incompatible changes to data contracts, invariants, or external behavior.
  - Minor: backward-compatible additions to functionality or interfaces.
  - Patch: backward-compatible bug fixes or clarifications.

- **VPOL-002**: A change is considered breaking if it:
  - Alters any existing field name, type, or semantics in the defined schemas.
  - Changes the behavior of existing operations in a way that violates any REQ, INV, or AC marked in this document.
  - Removes an existing operation or data field without providing a backward-compatible alternative.

- **VPOL-003**: When a breaking change is required:
  - The major version of this spec **MUST** be incremented.
  - Dependent specifications (e.g., application or API specs) **MUST** be updated to reference the new version and document the impact.

- **VPOL-004**: Backward-compatible changes (minor or patch) **SHOULD** be documented with clear notes, and any new optional fields or operations **MUST NOT** change behavior for clients that do not use them.

- Dependent specs (e.g. [SPEC_AUTHENTICATION](SPEC_AUTHENTICATION.md), [SPEC_DATABASE](SPEC_DATABASE.md)) MUST be reviewed and updated when changes affect cross-cutting behaviors.

---

## 12. Related Specifications / Further Reading

- [SPEC_AUTHENTICATION](SPEC_AUTHENTICATION.md) — Authentication & authorization spec (login, sessions, RBAC).
- [SPEC_DATABASE](SPEC_DATABASE.md) — Database schema and persistence behavior specification.
- Feature specifications referenced above: [007 prompt sharing](../../specs/007-prompt-sharing/spec.md), [008 full-text search](../../specs/008-full-text-search/spec.md), [011 skill packages](../../specs/011-skill-packages/spec.md), [013 prompt and skill trash](../../specs/013-prompt-skill-trash/spec.md) (supersedes the delete wording of earlier revisions of this document).
- [SPEC_AUTHORIZATION](SPEC_AUTHORIZATION.md) and [SPEC_TRASH](SPEC_TRASH.md) are the authoritative references for the access rules and the lifecycle summarized here; [SPEC_SEARCH](SPEC_SEARCH.md) is the one for search.
- Security policy and project overview documents as defined in the repository ([SECURITY](../SECURITY.md), [README](../../README.md), [ROADMAP](../ROADMAP.md)).
