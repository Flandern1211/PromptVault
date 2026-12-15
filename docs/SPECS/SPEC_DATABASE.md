---
id: spec-database-migration
title: PromptVault Relational Database Migration
version: 2.0.0
date_created: 2025-11-29
last_updated: 2026-12-09
owner: medenor
tags: [database, functional, migration, storage, api]
status: published
dependencies: [spec-app]
---

## 1. Introduction

This specification defines the functional behavior and constraints of the PromptVault data layer migration from file-based JSON storage to a relational database backend. It describes WHAT the system MUST do to store, retrieve, migrate, and manage prompt data (including versions, categories, tags, and backups) while maintaining full backward compatibility with existing external interfaces. Since the migration, the same data layer also persists accounts and sessions, sharing, skill packages, the Trash lifecycle and two-factor authentication state; those entities are summarized in section 6.3.

---

## 2. Purpose, Scope, and Out-of-Scope

### 2.1 Purpose

- Define a normative, technology-agnostic data model and behavior for relational storage of prompts.
- Specify how existing JSON-based data MUST be migrated to the relational data store.
- Preserve existing externally visible behavior (API contracts, IDs, and semantics).
- Provide a basis for implementation, testing, and future extensions.

### 2.2 In Scope

- Migration of prompt data from JSON storage to a relational database.
- Functional behavior for:
  - Prompt creation, retrieval, update, and deletion (soft delete to Trash, restore, permanent deletion and scheduled purge).
  - Version history and versioning behavior.
  - Categories and tags management.
  - Search and filtering behavior, including full-text search.
  - Schema evolution through versioned migrations that work on every supported database engine.
  - Backup and restore at the database level.
  - Backward compatibility with existing external API contracts.
- Performance, reliability, and data consistency requirements for the data layer.
- Error-handling behavior for migration and normal operations.
- Conceptual service/API interfaces and data contracts.

### 2.3 Out of Scope

- Any change to existing external API paths, parameter names, or response shapes.
- User interface (UI) and frontend behavior.
- Authentication and authorization mechanism details (the persisted account, session, sharing and two-factor entities are only summarized in 6.3).
- Semantic or vector search, spelling correction, and ranking models beyond the full-text relevance ordering defined in 4.4.
- Support for non-relational databases or additional database engines.
- Analytics, recommendations, and real-time synchronization features.

### 2.4 Assumptions

- The system operates in an environment where a relational database management system (RDBMS) is available and reliable.
- The existing JSON data source is well-formed and accessible at migration time.
- An external authentication and authorization solution exists and is applied consistently to any externally exposed endpoints.
- Time is represented in a consistent, timezone-aware format (e.g., Coordinated Universal Time) for all timestamps.
- The system runs in a trusted environment where database connectivity and storage capacity are sufficient for the specified dataset sizes.
- Existing clients depend on stable prompt identifiers and response formats.

---

## 3. Definitions & Terminology

- **Prompt**: A record representing a user-facing text snippet (and associated metadata) used as input for other systems.
- **Prompt ID**: A stable, unique numeric identifier for a Prompt.
- **Category**: A named grouping for prompts (e.g., "General", "Coding").
- **Tag**: A label attached to prompts for classification and filtering.
- **Version**: An immutable snapshot of a prompt’s state at a given time.
- **Version ID**: A unique identifier for a version snapshot.
- **JSON** (JavaScript Object Notation): A text-based data format used for representing structured data.
- **RDBMS** (Relational Database Management System): A database that stores data in relational tables with support for transactions and constraints.
- **ACID**: Atomicity, Consistency, Isolation, Durability; properties that database transactions MUST satisfy.
- **Backup**: A complete copy of the database (or relevant subset) used for recovery.
- **Restore**: The process of reconstructing the database state from a backup.
- **Soft Delete**: Marking a record as deleted without physically removing it. In this system, soft delete means moving the item to Trash (a trashed timestamp and a trash operation identifier are set on the prompt row).
- **Hard Delete**: Permanently removing a record from storage.
- **Client**: Any external system or component that interacts with the PromptVault data via defined interfaces.
- **API** (Application Programming Interface): The conceptual set of operations exposed to clients (e.g., HTTP endpoints or equivalent service methods).
- **Search Query**: A text input used to match prompts based on title, prompt body and note.
- **Prompt body**: The main text of a prompt. It is exposed as the `prompt` field in every resource and request (see 6.1.1).
- **Item**: A row of the prompt table. Its `item_type` is `prompt` (default) or `skill`; a skill stores its main instruction text in the prompt body and its files in dedicated file records (see 6.3). Unless stated otherwise, requirements about prompts apply to both item types.
- **Trash**: The state of an item that has been soft-deleted. A trashed item is hidden from normal access, can be restored, and is permanently removed after the retention period.
- **Purge**: The scheduled permanent deletion of items that have been in Trash for longer than the retention period (30 days).
- **Schema migration**: A versioned, ordered change to the database schema, applied by the migration framework (Alembic in the reference implementation).
- **Favorite**: A boolean attribute indicating whether a prompt is marked as preferred.

---

## 4. Functional Requirements

Normative keywords (MUST, MUST NOT, SHOULD, SHOULD NOT, MAY) follow RFC 2119.

### 4.1 Data Storage

- **REQ-DS-001**: The system **MUST** store all prompt-related data (prompts, versions, categories, tags, backups) in a relational schema with explicit primary keys and foreign keys.
- **REQ-DS-002**: The system **MUST** support at least two distinct deployment profiles (e.g., development and production) that both use a relational database backend.
- **REQ-DS-003**: The system **MUST** maintain referential integrity between prompts, versions, categories, tags, and backups.
- **REQ-DS-004**: The system **MUST** preserve all existing prompt attributes and metadata present in the JSON source, including title, prompt body, category, tags, favorite status, and timestamps.
- **REQ-DS-005**: The system **MUST** represent each prompt version as an immutable snapshot containing all necessary data to reconstruct that version.
- **REQ-DS-006**: The system **MUST** ensure that each prompt ID is unique, stable over time, and preserved during and after migration.
- **REQ-DS-007**: Every change to the persisted schema **MUST** be delivered as a versioned schema migration (Alembic in the reference implementation) that upgrades an existing database to the latest revision in order. Deployment **MUST** include upgrading the database to the latest revision, and the system **SHOULD** report a schema-validation failure that names the migration command when the schema is behind.
- **REQ-DS-008**: Every schema migration **MUST** work on both supported engines (SQLite and PostgreSQL), because development and production commonly use different engines. In particular, a migration **MUST NOT** introspect the schema through engine-specific catalogs or commands (for example `sqlite_master` or `PRAGMA table_info`); it **MUST** use the migration framework's engine-neutral inspection (`sa.inspect()` in the reference implementation). Boolean column defaults **MUST** use engine-neutral constructs (`sa.true()` / `sa.false()` in the reference implementation), not integer literals such as `1` or `0`. A migration that needs engine-specific statements (for example the full-text index in REQ-SRCH-008) **MUST** branch on the active engine and provide both branches and a downgrade.
- **REQ-DS-009**: The system **MUST** persist, with explicit primary keys and foreign keys (REQ-DS-001, REQ-DS-003), the additional entities listed in 6.3: users, sessions, password-reset tokens, two-factor authentication state, prompt shares, prompt branches, skill packages and files, Trash operations and audit events, undo operations and backup encryption configuration.

### 4.2 Data Migration

- **REQ-MIG-001**: The system **MUST** provide an automated migration process that reads prompts from the JSON source and writes them into the relational database.
- **REQ-MIG-002**: The migration process **MUST** preserve all prompts, their version histories, categories, tags, favorite status, and relevant timestamps.
- **REQ-MIG-003**: The migration process **MUST** preserve existing prompt IDs from the JSON source.
- **REQ-MIG-004**: The migration process **MUST** be idempotent: re-running the migration with the same input data **MUST NOT** create duplicate logical prompts or versions.
- **REQ-MIG-005**: The migration process **MUST** provide a dry-run mode that validates the input data and reports what would change without modifying the database.
- **REQ-MIG-006**: The migration process **MUST** produce a summary report of processed records, successes, and failures.
- **REQ-MIG-007**: The migration process **MUST NOT** commit partial data when a fatal error occurs in a batch that is intended to be atomic.

### 4.3 CRUD Operations

- **REQ-CRUD-001**: The system **MUST** support creating new prompts with automatically assigned unique IDs (except for prompts created during migration, which **MUST** preserve existing IDs).
- **REQ-CRUD-002**: The system **MUST** support retrieving a prompt by Prompt ID.
- **REQ-CRUD-003**: The system **MUST** support listing prompts with pagination parameters.
- **REQ-CRUD-004**: The system **MUST** support updating prompts, automatically creating a new version snapshot for each update.
- **REQ-CRUD-005**: The system **MUST** support deleting prompts by Prompt ID. A delete request **MUST** move the item to Trash (REQ-CRUD-007); permanent removal is a separate operation (REQ-CRUD-010) and a scheduled job (REQ-CRUD-011).
- **REQ-CRUD-006**: The system **MUST** support bulk delete of multiple prompts in a single request, moving them to Trash under one Trash operation, and **MUST** return success/failure statistics (deleted count, failed count, failed identifiers) and the Trash operation identifier. A selection is applied atomically: if any identifier is missing, already in Trash or not permitted, no item is moved and the request fails with a validation error listing the invalid identifiers.
- **REQ-CRUD-007**: Deleting an item **MUST** be a soft delete. The system **MUST** record the Trash timestamp and the identifier of the Trash operation on the item and **MUST** keep its versions, branches, tags, category, note, shares and (for a skill) files unchanged. Soft delete semantics **MUST** be identical for every item type and every entry point (single delete and bulk delete). A trashed item **MUST** be reversible by restore (REQ-CRUD-009) or by undoing its Trash operation until it is permanently deleted. Trash is the default deletion behavior. The earlier wording of this requirement, which described delete as an unrecoverable removal, is superseded by `specs/013-prompt-skill-trash`.
- **REQ-CRUD-008**: The system **MUST** ensure that updates and deletes apply only to existing prompts; operations on non-existing IDs **MUST** result in a defined error. An item in Trash is not an existing prompt for update, read and delete operations (it behaves as not found) and is reachable only through the Trash operations.
- **REQ-CRUD-009**: The system **MUST** support restoring an item from Trash, which clears its Trash timestamp and Trash operation identifier and returns it, with its full version history, to normal listings and searches. The system **MUST** also support undoing a whole Trash operation, restoring every item it moved, and **MUST** refuse the undo (conflict) if any of those items is no longer in Trash under that operation. Only the owner of an item or an administrator **MAY** restore or permanently delete it.
- **REQ-CRUD-010**: The system **MUST** support permanently deleting an item that is in Trash. The request **MUST** name the Trash operation the client last observed and **MUST** fail with a conflict if the item has changed since (for example restored and trashed again). Permanent deletion **MUST** remove the item together with its versions, branches, tag associations, shares and skill files, and **MUST** write an audit event (including one recording the number of shares destroyed).
- **REQ-CRUD-011**: The system **MUST** retain a trashed item for 30 days and **MUST** run a purge job at least daily that permanently deletes every item whose Trash timestamp is at least 30 days old. The purge **MUST** process candidates in bounded batches, each item in its own transaction, **MUST** skip (not fail on) an item restored or changed concurrently, **MUST** attribute its audit events to the scheduler, and **MUST** remove Trash operation records that no item in Trash references any more. The Trash listing **MUST** show the days remaining before purge.
- **REQ-CRUD-012**: Every Trash, restore, undo, permanent delete and purge action **MUST** write an audit event to durable storage in the same transaction as the action; publication of those events to the audit log **MAY** happen afterwards and **SHOULD** be retried until it succeeds.

### 4.4 Search and Filtering

- **REQ-SRCH-001**: The system **MUST** support text search across prompt title, prompt body and note.
- **REQ-SRCH-002**: The system **MUST** support filtering prompts by category.
- **REQ-SRCH-003**: The system **MUST** support filtering prompts by a single tag name: only prompts carrying a tag with exactly that name are returned. Combining several tags with logical AND or OR is not supported (see `SPEC_SEARCH` REQ-018 and KD-007).
- **REQ-SRCH-004**: The system **MUST** support filtering by favorite status.
- **REQ-SRCH-005**: The system **MUST** support combined search and filter criteria (e.g., text search + category + tags + favorite).
- **REQ-SRCH-006**: The system **MUST** support pagination (offset/limit or equivalent) for search results.
- **REQ-SRCH-007**: The system **SHOULD** perform searches in a case-insensitive manner for text-based criteria, unless the client explicitly requests case-sensitive matching (REQ-SRCH-010).
- **REQ-SRCH-008**: Text search **MUST** use a native full-text index over title, prompt body and note: an FTS5 virtual table kept in sync by insert, update and delete triggers on SQLite, and a generated, weighted `tsvector` column with a GIN index on PostgreSQL. The index is derived data and **MUST** stay consistent with the prompt table automatically, including for rows that existed when the index was created. By default matching is by whole words, a bare multi-word query matches rows containing any of its words (OR), a quoted phrase matches as a unit, and results are ordered by relevance with title ranked above prompt body, and prompt body above note. The client **MAY** instead request ordering by most recent update.
- **REQ-SRCH-009**: A search query **MUST** be sanitized before it reaches the engine. A query that is empty after sanitizing (for example only operator characters) or that makes the engine fail **MUST NOT** produce an error response: the system **MUST** fall back to a substring match and return a normal result.
- **REQ-SRCH-010**: The system **MUST** also support substring (partial) matching anywhere in title, prompt body or note, and case-sensitive matching, each as an explicit option.
- **REQ-SRCH-011**: Items in Trash **MUST NOT** appear in any search result, in either engine path or in the fallback path (INV-002).
- **REQ-SRCH-012**: When the ranked engine matches in the prompt body or note, a result **MAY** carry a match snippet in which the match is wrapped in neutral sentinel markers (`[[MATCH]]` and `[[/MATCH]]`), not markup. Clients **MUST** escape the snippet before turning the markers into highlights. Snippets are omitted for title-only matches and in substring or case-sensitive mode.

### 4.5 Version Control

- **REQ-VERS-001**: The system **MUST** automatically create an initial version when a new prompt is created.
- **REQ-VERS-002**: The system **MUST** automatically create a new version snapshot whenever a prompt is updated.
- **REQ-VERS-003**: Each version **MUST** store sufficient data (title, prompt body, note, category reference, tags, favorite status, semantic version label, and relevant metadata) to reconstruct the prompt state at that version.
- **REQ-VERS-004**: The system **MUST** store version metadata, including at least: creation timestamp and an optional author identifier and message.
- **REQ-VERS-005**: The system **MUST** support retrieval of version history for a given prompt, ordered from newest to oldest.
- **REQ-VERS-006**: The system **MUST** represent parent-child relationships between versions (e.g., version chains).
- **REQ-VERS-007**: The system **MUST NOT** allow modification of an existing version snapshot (versions are immutable).
- **REQ-VERS-008**: The system **MAY** support reverting a prompt to a previous version by creating a new version that copies the reverted state.

### 4.6 Categories and Tags

- **REQ-CT-001**: The system **MUST** implement a get-or-create behavior for categories when assigning a category by name to a prompt.
- **REQ-CT-002**: The system **MUST** implement a get-or-create behavior for tags when assigning tag names to a prompt.
- **REQ-CT-003**: The system **MUST** support renaming categories and tags.
- **REQ-CT-004**: The system **MUST** support merging duplicate tags, consolidating associations onto a single canonical tag.
- **REQ-CT-005**: The system **MUST** report usage counts for categories and tags. A usage count is computed on demand from the current associations with active (non-trashed) prompts; the system **MUST NOT** persist usage counts as stored attributes, so a count cannot drift from the data it summarizes.
- **REQ-CT-006**: The system **MUST** provide a way to list all category names.
- **REQ-CT-007**: The system **MUST** provide a way to list all tag names, and **MAY** provide counts alongside the names.
- **REQ-CT-008**: A category **MAY** carry a description, a display color and a sort order; a tag **MAY** carry a description, a display color and a parent tag (`parent_tag_id`) that forms a hierarchy. Deleting a parent tag **MUST** leave its children in place with no parent. See 6.3.1.

### 4.7 Backup and Restore

- **REQ-BKP-001**: The system **MUST** support full database backups at the logical level (e.g., schema and data).
- **REQ-BKP-002**: The system **MUST** record backup metadata, including at least: backup identifier, type, creation timestamp, size (if known), and optional descriptive metadata.
- **REQ-BKP-003**: The system **MUST** support a restore operation that can restore the database from a selected backup.
- **REQ-BKP-004**: Before performing any destructive restore, the system **SHOULD** create a pre-restore backup of the current state.
- **REQ-BKP-005**: The system **MUST** support listing available backups and their metadata.
- **REQ-BKP-006**: The system **MUST** support a retention policy for backups (e.g., maximum count or age) and **MUST** enforce this policy deterministically.
- **REQ-BKP-007**: The system **MAY** support compression for backups, but if enabled, backup and restore operations **MUST** remain logically lossless.
- **REQ-BKP-008**: Backups **MUST** exclude items in Trash together with their dependent rows and the Trash operations that reference them. A backup is therefore a snapshot of active items only; restoring one does not bring back items that were in Trash when it was taken.

### 4.8 Backward Compatibility

- **REQ-BC-001**: The system **MUST** maintain existing external API response formats (field names, types, and overall structure) for all existing endpoints.
- **REQ-BC-002**: The system **MUST NOT** change existing API paths or HTTP methods (or equivalent external invocation semantics).
- **REQ-BC-003**: The system **MUST** provide a dictionary-like interface or equivalent abstraction to allow legacy code to access prompts as key/value data.
- **REQ-BC-004**: The system **MUST** preserve the existing prompt ID sequence for prompts that pre-exist the migration.
- **REQ-BC-005**: Deprecated methods that are effectively no-ops **MUST** continue to behave as before (e.g., return a success indicator) but **SHOULD** emit a deprecation signal (e.g., log message) for observability.

### 4.9 Security Requirements

- **SEC-001**: The system **MUST** ensure that only authorized clients can access prompt data, consistent with the broader platform’s authentication and authorization policies.
- **SEC-002**: The system **MUST NOT** expose internal database identifiers or structural details beyond what is required by the public data contract.
- **SEC-003**: The system **MUST NOT** log full prompt content or sensitive fields in plaintext in error logs, except in explicitly configured debugging modes.
- **SEC-004**: Backup files **MUST** be protected by the same or stronger access controls as the primary database.

### 4.10 Non-Functional Requirements

- **NFR-001**: Loading all prompts (up to 10,000 prompts) via the standard listing interface **MUST** complete in less than 1 second under nominal conditions.
- **NFR-002**: Search operations across up to 10,000 prompts **MUST** complete in less than 500 milliseconds under nominal conditions.
- **NFR-003**: Single prompt create, read, update, and delete operations **MUST** complete in less than 100 milliseconds under nominal conditions.
- **NFR-004**: The system **MUST** use ACID transactions for all operations that modify the database.
- **NFR-005**: The system **MUST** support at least 20 concurrent logical client operations without degradation below the above latencies under nominal conditions.
- **NFR-006**: The system **SHOULD** be able to handle datasets of at least 10,000 prompts, each with multiple versions and tags, without violating the above performance constraints.
- **NFR-007**: The system **MUST** provide observability signals (e.g., logs, metrics) sufficient to diagnose failures in migration, backup, and critical CRUD operations.

### 4.11 Error-Handling Requirements

- **ERR-001**: If the migration encounters malformed JSON or invalid data for a given prompt, the system **MUST** log the error, skip the invalid record, and continue processing other records, unless configured to fail-fast.
- **ERR-002**: If a duplicate Prompt ID is encountered during migration, the system **MUST** treat it as a conflict and **MUST NOT** create a second prompt with the same ID.
- **ERR-003**: In case of a database error during a transactional operation, the system **MUST** roll back all changes in that transaction and return a failure status.
- **ERR-004**: Operations on non-existent Prompt IDs **MUST** return a standardized “not found” error.
- **ERR-005**: Requests with invalid input payloads (e.g., missing required fields, invalid types) **MUST** result in a standardized “validation error” response.
- **ERR-006**: If a restore operation fails, the system **MUST** report the failure and **MUST** leave the database in a consistent state (either fully restored to the selected backup or left unchanged).

### 4.12 Guidelines

- **GUD-001**: The system **SHOULD** minimize the number of database round-trips required for common operations (e.g., use set-based operations where possible).
- **GUD-002**: The system **SHOULD** structure queries to leverage indexes on frequently filtered fields (title, category, tags, favorite, timestamps).
- **GUD-003**: The system **SHOULD** avoid long-running transactions for bulk operations by batching where appropriate.
- **GUD-004**: The system **MAY** expose additional read-only statistics (e.g., total prompt count, per-category counts) as separate operations if needed for observability or UI.

---

## 5. Invariants

- **INV-001**: A Prompt ID **MUST** uniquely identify a single prompt at any point in time.
- **INV-002**: An item in Trash (soft-deleted) **MUST NOT** appear in any listing, search result, direct lookup, tag or category usage count, or backup that is intended to show active items; it is visible only through the Trash operations and only to its owner or an administrator. A permanently deleted item **MUST NOT** appear anywhere. An item's Trash timestamp and Trash operation identifier **MUST** be either both set or both clear.
- **INV-003**: Once created, a version record **MUST NOT** be modified or deleted, except as part of the permanent deletion of its prompt (REQ-CRUD-010, REQ-CRUD-011). Moving a prompt to Trash, restoring it, or undoing a Trash operation **MUST NOT** change or delete any version.
- **INV-004**: Every version **MUST** be associated with exactly one prompt.
- **INV-005**: Each prompt’s current state **MUST** correspond to the most recent version in its version history.
- **INV-006**: Tag and category names **MUST** be unique within their respective namespaces, compared case-insensitively (the stored index is on the lowercased name).
- **INV-007**: The combination of prompt ID and version number **MUST** be unique.
- **INV-008**: The usage count reported for a category or tag **MUST** equal the number of active (non-trashed) prompts that currently reference it at the time of the query. A count greater than zero therefore implies that at least one active prompt references it. Moving a prompt to Trash lowers the counts and restoring it raises them again.
- **INV-009**: Backup metadata **MUST** accurately describe the associated backup artifact (identifier, creation time, and type).
- **INV-010**: Migration **MUST NOT** alter the externally observable semantics of existing endpoints (input parameters, output fields, and error semantics).

---

## 6. Interfaces & Data Contracts

All schemas are expressed in JSON-like pseudo-notation and are conceptual. They do not mandate any specific transport (e.g., HTTP) or framework.

### 6.1 Core Prompt Data Schema

#### 6.1.1 Prompt Resource

```json
{
  "id": 123,
  "item_type": "prompt",
  "title": "Example prompt",
  "prompt": "Prompt text",
  "category": "General",
  "tags": ["tag1", "tag2"],
  "category_color": "blue | null",
  "tag_colors": { "tag1": "red", "tag2": null },
  "note": "Optional note",
  "favorite": false,
  "semantic_version": "1.2.0",
  "user_id": "owner-user-id",
  "created_at": "2025-01-01T12:00:00Z",
  "updated_at": "2025-01-02T13:00:00Z"
}
```

The prompt body is the field `prompt`, in responses and in create and update requests, and it is stored under the same name. The name `content` used by earlier revisions of this specification was never part of the contract and **MUST NOT** be used by clients; where this document says "content" in prose it means this field (the prompt body). `category` is the category name (empty string when none) and `note` is an empty string when absent; `category_color` and `tag_colors` are display conveniences resolved from the category and tag attributes (6.3.1). `item_type` is `prompt` for a prompt resource; an item with `item_type` `skill` is returned as a skill summary that omits `prompt` (skill details are in 6.3.2). Items in Trash are never returned as prompt resources (INV-002); their Trash representation is described in 6.3.3.

`semantic_version` is an optional MAJOR.MINOR.PATCH string set by the client on create/update; the system does not compute it automatically (see 001-prompt-versioning).

#### 6.1.2 Version Resource

```json
{
  "version_id": "string-unique-id",
  "version_number": 1,
  "timestamp": "2025-01-01T12:00:00Z",
  "author": "user-identifier",
  "message": "Initial version",
  "semantic_version": "1.2.0",
  "data": {
    "title": "Example prompt",
    "prompt": "Prompt text",
    "category": "General",
    "tags": ["tag1", "tag2"],
    "note": "Optional note",
    "favorite": false
  },
  "parents": []
}
```

The owning prompt is identified by the request path. `timestamp` is the version creation time, `data` is the immutable snapshot, and `parents` holds the identifier of the parent version (empty for the first version), which represents the version chain (REQ-VERS-006). Earlier revisions of this specification named these fields `created_at`, `snapshot` and `parent_version_id`; the names above are the shipped contract (REQ-BC-001).

A version is stored as a denormalized snapshot, so it stays accurate when the live prompt, category or tags later change:

| Stored field       | Notes                                                                                                                  |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `version_id`       | Unique version identifier (UUID); `(prompt_id, version_number)` is also unique (INV-007)                               |
| `prompt_id`        | Owning prompt; versions are removed with the prompt on permanent deletion only                                         |
| `title`            | Snapshot of the title                                                                                                  |
| `prompt`           | Snapshot of the prompt body                                                                                            |
| `category_id`      | Snapshot of the category as a reference to the category record; exposed as the category name in `data.category`        |
| `note`             | Snapshot of the note                                                                                                   |
| `tags`             | JSON array of tag names stored in the version row itself (not a join table), so it survives tag rename, merge or delete |
| `favorite`         | Snapshot of the favorite flag                                                                                          |
| `semantic_version` | Snapshot of the semantic version label                                                                                 |
| `author`, `message`, `created_at`, `parent_version_id` | Version metadata (REQ-VERS-004, REQ-VERS-006)                                                      |

#### 6.1.3 Backup Resource

```json
{
  "backup_id": "string-unique-id",
  "backup_type": "pg_dump | sqlite_copy | json_export",
  "backup_kind": "full",
  "parent_backup_id": "null (reserved for incremental backups, which are not created)",
  "filename": "logical or physical name",
  "size_bytes": 123456,
  "prompt_count": 42,
  "created_by": "user-identifier",
  "created_at": "2025-01-03T10:00:00Z",
  "succeeded": true,
  "checksum": "sha256-hex-digest",
  "integrity_verified_at": "2025-01-03T11:00:00Z",
  "is_encrypted": false,
  "cloud_provider_id": "string-unique-id | null",
  "cloud_path": "remote/key/path | null",
  "cloud_uploaded_at": "2025-01-03T10:05:00Z",
  "tags": ["pre-migration"],
  "delta_payload": "null (reserved for incremental backups, which are not created)",
  "metadata": {
    "schema_version": "1.0.0"
  }
}
```

Encryption fields (`encryption_salt`, `encryption_nonce`) are internal (Argon2id-derived AES-256-GCM key material) and MUST NOT be exposed via any read API. See 003-enhanced-backup-restore.

##### 6.1.3.1 Backup Schedule Resource

```json
{
  "id": "string-unique-id",
  "enabled": true,
  "frequency": "daily | weekly | monthly",
  "hour": 3,
  "minute": 0,
  "day_of_week": null,
  "day_of_month": null,
  "retention_days": 30,
  "encrypt_scheduled_backups": false,
  "cloud_provider_id": "string-unique-id | null",
  "last_run_at": "2025-01-03T03:00:00Z",
  "last_run_status": "success | failure"
}
```

At most one active `BackupSchedule` MAY exist per system (enforced at the service layer, not a DB constraint).

##### 6.1.3.2 Backup Storage Provider Resource

```json
{
  "id": "string-unique-id",
  "name": "Admin-given display name",
  "provider_type": "s3",
  "endpoint_url": "https://s3-compatible-endpoint | null",
  "bucket_name": "bucket-name",
  "prefix": "optional/key/prefix",
  "region": "us-east-1 | null",
  "enabled": true,
  "created_at": "2025-01-01T00:00:00Z"
}
```

Credentials (`credentials_encrypted`, `credentials_salt`, `credentials_nonce`) are stored AES-256-GCM encrypted and MUST NOT be exposed via any read API.

##### 6.1.3.3 Audit Log Entry Resource

```json
{
  "id": "string-unique-id",
  "occurred_at": "2025-01-03T10:00:00Z",
  "operation": "backup.create | backup.restore | backup.delete | schedule.update | ...",
  "outcome": "success | failure",
  "backup_id": "string-unique-id | null",
  "performed_by": "user-identifier | scheduler",
  "detail": { "...": "operation-specific context" }
}
```

Append-only: rows are never deleted or modified by application code (INV-level guarantee for the backup subsystem).

### 6.2 Logical API Operations

The following tables define conceptual operations. They may map to HTTP endpoints or equivalent service methods.

#### Operation: Create Prompt

| Field         | Description                                                 |
| ------------- | ----------------------------------------------------------- |
| Name          | `CreatePrompt`                                              |
| Auth Required | YES (authenticated client)                                  |
| Inputs        | `title`, `prompt`, optional `category`, `tags`, `favorite`  |
| Output        | Created Prompt resource                                     |
| Errors        | Validation error, unauthorized, internal error              |

**Input Fields**

| Name     | Type     | Required | Description                                           |
| -------- | -------- | -------- | ----------------------------------------------------- |
| title    | string   | yes      | Prompt title, max length defined by system constraint |
| prompt   | string   | yes      | Prompt body (1 to 50,000 characters)                  |
| category | string   | no       | Category name; get-or-create                          |
| tags     | string[] | no       | Tag names; get-or-create                              |
| favorite | boolean  | no       | Default `false` if omitted                            |

**Output Schema**

- Prompt resource (see 6.1.1).

**Error Conditions**

| Code | Condition                 | Description                                       |
| ---- | ------------------------- | ------------------------------------------------- |
| 400  | Invalid or missing fields | Violates **ERR-005**                              |
| 401  | Unauthenticated           | Violates **SEC-001**                              |
| 500  | Storage failure           | Violates **ERR-003** if transaction cannot commit |

#### Operation: Get Prompt

| Field         | Description                             |
| ------------- | --------------------------------------- |
| Name          | `GetPrompt`                             |
| Auth Required | YES                                     |
| Inputs        | `id` (Prompt ID)                        |
| Output        | Prompt resource                         |
| Errors        | Not found, unauthorized, internal error |

**Error Conditions**

| Code | Condition        | Description |
| ---- | ---------------- | ----------- |
| 404  | Prompt not found | **ERR-004** |
| 401  | Unauthenticated  | **SEC-001** |
| 500  | Storage failure  | **ERR-003** |

#### Operation: List/Search Prompts

| Field         | Description                                                  |
| ------------- | ------------------------------------------------------------ |
| Name          | `SearchPrompts`                                              |
| Auth Required | YES                                                          |
| Inputs        | `query`, `category`, `tags[]`, `favorite`, `offset`, `limit` |
| Output        | List of Prompt resources + paging metadata                   |
| Errors        | Validation error, unauthorized, internal error               |

**Input Fields**

| Name     | Type     | Required | Description                                |
| -------- | -------- | -------- | ------------------------------------------ |
| query    | string   | no       | Text search string                         |
| category | string   | no       | Category filter                            |
| tag      | string   | no       | One tag name (no AND/OR combination)       |
| favorite | boolean  | no       | Favorite-only filter                       |
| offset   | integer  | no       | Pagination offset (default 0)              |
| limit    | integer  | no       | Page size (system-defined maximum)         |

**Output Schema**

```json
{
  "items": [],
  "total": 0,
  "offset": 0,
  "limit": 50
}
```

#### Operation: Update Prompt

| Field         | Description                                 |
| ------------- | ------------------------------------------- |
| Name          | `UpdatePrompt`                              |
| Auth Required | YES                                         |
| Inputs        | `id`, fields identical to CreatePrompt      |
| Output        | Updated Prompt resource                     |
| Errors        | Not found, validation error, internal error |

On success, a new version **MUST** be created (REQ-VERS-002).

#### Operation: Delete Prompt

| Field         | Description                             |
| ------------- | --------------------------------------- |
| Name          | `DeletePrompt`                          |
| Auth Required | YES (owner or administrator)            |
| Inputs        | `id`, or a list of ids for bulk delete  |
| Output        | Operation result + statistics (if bulk) |
| Errors        | Not found, forbidden, internal error    |

Delete moves the item to Trash (REQ-CRUD-007) and returns the Trash operation identifier so the client can undo it. Bulk delete is atomic (REQ-CRUD-006).

#### Operation: List Trash

| Field         | Description                                                                 |
| ------------- | --------------------------------------------------------------------------- |
| Name          | `ListTrash`                                                                 |
| Auth Required | YES (an administrator sees all items; others see only their own)            |
| Inputs        | `offset`, `limit`                                                           |
| Output        | Paged list of Trash entries                                                 |

```json
{
  "items": [
    {
      "id": 123,
      "item_type": "prompt | skill",
      "title": "Example prompt",
      "trashed_at": "2025-01-03T10:00:00Z",
      "days_remaining": 27,
      "version_count": 3,
      "operation_id": "string-unique-id"
    }
  ],
  "total": 1,
  "offset": 0,
  "limit": 50
}
```

#### Operation: Restore From Trash, Undo Trash, Permanently Delete

| Operation               | Inputs                      | Effect                                                         | Errors                      |
| ----------------------- | --------------------------- | -------------------------------------------------------------- | --------------------------- |
| `RestoreTrashItem`      | `id`                        | Restores one item (REQ-CRUD-009)                               | Not found                   |
| `UndoTrash`             | `operation_id`              | Restores every item moved by that operation (REQ-CRUD-009)     | Not found, conflict         |
| `DeleteTrashItemForever` | `id`, `operation_id`       | Permanently deletes one item (REQ-CRUD-010)                    | Not found, conflict         |

#### Operation: Get Prompt Versions

| Field         | Description               |
| ------------- | ------------------------- |
| Name          | `GetPromptVersions`       |
| Auth Required | YES                       |
| Inputs        | `prompt_id`               |
| Output        | List of Version resources |
| Errors        | Not found, internal error |

#### Operation: List Categories

| Field         | Description                   |
| ------------- | ----------------------------- |
| Name          | `ListCategories`              |
| Auth Required | YES                           |
| Inputs        | none                          |
| Output        | List of category names/counts |

#### Operation: List Tags

| Field         | Description              |
| ------------- | ------------------------ |
| Name          | `ListTags`               |
| Auth Required | YES                      |
| Inputs        | none                     |
| Output        | List of tag names/counts |

#### Operation: Create Backup

| Field         | Description                         |
| ------------- | ----------------------------------- |
| Name          | `CreateBackup`                      |
| Auth Required | YES (privileged role)               |
| Inputs        | `backup_type`, optional description |
| Output        | Backup resource                     |

#### Operation: List Backups

| Field         | Description              |
| ------------- | ------------------------ |
| Name          | `ListBackups`            |
| Auth Required | YES (privileged role)    |
| Inputs        | none                     |
| Output        | List of Backup resources |

#### Operation: Restore From Backup

| Field         | Description                                 |
| ------------- | ------------------------------------------- |
| Name          | `RestoreFromBackup`                         |
| Auth Required | YES (privileged role)                       |
| Inputs        | `backup_id`                                 |
| Output        | Operation result                            |
| Errors        | Not found, validation error, internal error |

### 6.3 Persisted Entities Beyond the Core Resources

This section lists the entities that exist in the shipped schema in addition to those in 6.1. The full data model (every column, type, index and constraint) lives in [SPEC_DATA_MODEL_ADDENDUM](SPEC_DATA_MODEL_ADDENDUM.md); the tables below fix only each entity's purpose and key fields. Identifiers of accounts, sessions and tokens are opaque 36-character strings (UUIDs); all timestamps are timezone-aware (UTC).

#### 6.3.1 Attributes of the core entities not shown in 6.1

| Entity     | Attribute                         | Notes                                                                                                                    |
| ---------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Prompt     | `note`                            | Optional free text, full-text indexed                                                           |
| Prompt     | `semantic_version`                | Optional MAJOR.MINOR.PATCH label                                                                                         |
| Prompt     | `item_type`                       | `prompt` or `skill` (constrained); default `prompt`                                                                      |
| Prompt     | `user_id`                         | Owner (references a user)                                                                                                |
| Prompt     | `legacy_public`                   | Marks an item that existed before the ownership model: view-only for all authenticated users until its owner or an administrator opts it into private visibility; false for new items                                       |
| Prompt     | `trashed_at`, `trash_operation_id` | Trash state (6.3.3); both null for an active item                                                                       |
| Category   | `description`, `color`, `sort_order` | Optional; `color` is a display token or hex value (up to 20 characters); `sort_order` is a custom display order      |
| Tag        | `description`, `color`, `parent_tag_id` | Optional; `parent_tag_id` references another tag and is cleared when the parent is deleted (hierarchy)            |
| Prompt tag | `prompt_id`, `tag_id`             | Association of prompts and tags; composite key; removed with either side                                                 |
| Prompt branch | `prompt_id`, `branch_name`, `current_version_id` | Named pointer to a version (default branch `main`); `(prompt_id, branch_name)` is unique; removed with the prompt |

Category and tag names are unique case-insensitively (INV-006). Neither entity stores a usage count (REQ-CT-005).

#### 6.3.2 Search index

The full-text index (REQ-SRCH-008) is derived from title, prompt body and note: on SQLite a virtual table with insert, update and delete triggers on the prompt table, on PostgreSQL a generated search-vector column with an index. It is not part of the logical model, holds no data that is not in the prompt table, and is created by a schema migration (REQ-DS-007, REQ-DS-008).

#### 6.3.3 Trash lifecycle

An item is in Trash when `trashed_at` is set. Each Trash action creates one Trash operation recording its actor, entity type, target identifiers and state; every item moved by that action points to it through `trash_operation_id`. Trash audit events are written in the same transaction as the action and published to the audit log afterwards (REQ-CRUD-012). A restore or permanent deletion of an item does not delete the Trash operation immediately; the purge job prunes operations that no longer have items in Trash (REQ-CRUD-011).

#### 6.3.4 Summary of additional entities

| Entity                  | Purpose                                                                                                         | Key fields                                                                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| User                    | Account that owns items and signs in                                                                            | `id`, unique `username` and `email`, password hash, `role` (`viewer`, `editor`, `admin`), `theme`, active and lockout state, 2FA-enabled flag   |
| User session            | Refresh-token session with rotation and reuse detection                                                         | `id`, `user_id`, unique `family_id` and refresh-token identifier, revoked flag, device and address, `expires_at`                                |
| Password-reset token    | Single-use, time-limited token for password recovery                                                            | `id`, `user_id`, unique hashed `token`, used flag and time, `expires_at`                                                                        |
| TOTP credential         | One encrypted authenticator secret per user                                                                     | `user_id` (unique), encrypted secret and nonce, `confirmed`, last verified time-step (replay guard)                                             |
| TOTP login challenge    | Short-lived challenge between password check and code check                                                     | `id`, `user_id`, `expires_at`, `consumed_at`                                                                                                    |
| TOTP recovery code      | One-time recovery codes, only the latest batch valid                                                            | `id`, `user_id`, `batch_id`, code hash, `used_at`                                                                                               |
| TOTP role policy        | Per-role requirement to enable two-factor authentication                                                        | `role` (key), `required`, `updated_by_user_id`                                                                                                  |
| Prompt share            | Grant of access to one prompt from its owner to another user                                                    | `prompt_id`, `grantee_user_id`, `permission` (`read` or `edit`), `granted_by`; `(prompt_id, grantee_user_id)` unique; removed with the prompt or the grantee |
| Skill package           | Metadata of a skill item (one row per skill)                                                                    | `prompt_id` (key), skill identifier, description, total bytes, file count, format warnings, source archive name, `files_updated_at`             |
| Skill file              | One file of a skill, stored byte for byte                                                                       | `prompt_id`, `path`, case-folded path (unique with `prompt_id`), size, SHA-256, text flag, content                                              |
| Trash operation         | The targets and state of one Trash action                                                                      | `id`, actor, session binding digest (for anonymous mode), `entity_type`, `target_ids`, `created_at`, `state`                                    |
| Trash audit event       | Durable outbox of Trash audit events awaiting publication                                                       | `id`, `created_at`, `published_at`, payload                                                                                                     |
| Undo operation          | Persisted undo history for tag and category changes                                                             | `id`, `user_id`, `entity_type` (`tag` or `category`), `operation`, payload, `created_at`, `expires_at` (30 days)                                |
| Encryption key config   | Parameters of backup encryption (the passphrase is never stored)                                                | `id`, enabled flag, algorithm, key-derivation function and cost parameters, key version, rotation time, passphrase-verification sentinel         |

Secrets in these entities (password hashes, reset tokens, TOTP secrets, recovery-code hashes, encryption verification data) **MUST NOT** be exposed through any read API (SEC-002). The Trash-related entities and prompt shares are removed according to REQ-CRUD-010 and REQ-CRUD-011.

---

## 7. Acceptance Criteria

Each acceptance criterion references one or more requirements.

- **AC-001 (Migration Completeness)**:  
  Given a valid JSON source with N prompts and associated metadata,  
  When the migration (REQ-MIG-001–REQ-MIG-006) is executed in normal mode,  
  Then exactly N prompts with corresponding versions, categories, tags, and preserved IDs (REQ-DS-006, REQ-MIG-002, REQ-MIG-003) MUST exist in the database and all invariants in section 5 MUST hold.

- **AC-002 (Migration Idempotence)**:  
  Given the same JSON source and an already migrated database,  
  When the migration is re-run in idempotent mode,  
  Then no duplicate prompts, versions, categories, or tags MUST be created (REQ-MIG-004).

- **AC-003 (Migration Dry-Run)**:  
  Given a valid JSON source,  
  When the migration is executed in dry-run mode,  
  Then no database changes MUST occur, and a report of intended changes MUST be generated (REQ-MIG-005).

- **AC-004 (Create Prompt)**:  
  Given a valid create request,  
  When `CreatePrompt` is invoked,  
  Then a new prompt with a unique ID MUST be created and returned, an initial version MUST exist (REQ-CRUD-001, REQ-VERS-001), and the response MUST conform to the Prompt schema in 6.1.1 (REQ-BC-001).

- **AC-005 (Get Prompt Not Found)**:  
  Given a non-existent Prompt ID,  
  When `GetPrompt` is invoked,  
  Then a standardized “not found” error MUST be returned (ERR-004).

- **AC-006 (Search Behavior)**:  
  Given prompts with distinct titles, categories, tags, and favorite flags,  
  When `SearchPrompts` is invoked with combinations of query, category, tags, and favorite filters,  
  Then only prompts satisfying all specified filters MUST be returned (REQ-SRCH-001–REQ-SRCH-006).

- **AC-007 (Version Creation on Update)**:  
  Given an existing prompt,  
  When `UpdatePrompt` modifies any persisted field,  
  Then a new version MUST be created and associated with that prompt (REQ-VERS-002, REQ-VERS-003).

- **AC-008 (Version Immutability)**:  
  Given an existing version,  
  When an attempt is made to modify that version directly,  
  Then the system MUST reject the modification and leave the version unchanged (REQ-VERS-007, INV-003).

- **AC-009 (Category and Tag Get-or-Create)**:  
  Given a create or update operation with a new category or tags,  
  When the operation completes successfully,  
  Then the new category/tag MUST exist and be associated with the prompt, and the usage counts computed afterwards MUST include that prompt (REQ-CT-001–REQ-CT-005, INV-008).

- **AC-010 (Backup Creation and Listing)**:  
  Given an operational database,  
  When `CreateBackup` is invoked,  
  Then a backup MUST be created, metadata MUST be recorded (REQ-BKP-001–REQ-BKP-003), and the backup MUST appear in `ListBackups` with correct metadata (INV-009).

- **AC-011 (Restore With Pre-Backup)**:  
  Given at least one backup and a configured pre-restore policy,  
  When `RestoreFromBackup` is invoked,  
  Then a new backup MUST be created before the restore (REQ-BKP-004), and after a successful restore, all invariants MUST still hold.

- **AC-012 (Backward Compatibility)**:  
  Given an existing external client request used prior to migration,  
  When the same request is made after migration,  
  Then the response body, status code, and error behavior MUST remain identical in structure and semantics (REQ-BC-001, REQ-BC-002, INV-010).

- **AC-013 (Performance)**:  
  Given a dataset of at least 10,000 prompts under nominal system load,  
  When listing all prompts, performing search operations, or single CRUD operations,  
  Then observed latencies MUST satisfy NFR-001–NFR-003.

- **AC-014 (Error Handling and Transactions)**:  
  Given an operation that causes a database error (e.g., constraint violation),  
  When the operation is executed,  
  Then all changes in that transaction MUST be rolled back, and a standardized error MUST be returned (ERR-003, NFR-004).

- **AC-015 (Security)**:  
  Given an unauthenticated or unauthorized request,  
  When any protected operation is invoked,  
  Then the system MUST deny access and MUST NOT leak any prompt data (SEC-001, SEC-002).

- **AC-016 (Soft Delete and Restore)**:  
  Given an active prompt with versions, tags and shares,  
  When `DeletePrompt` is invoked and then `RestoreTrashItem` (or `UndoTrash` with the returned operation identifier) is invoked,  
  Then after the delete the prompt MUST be absent from listings, searches, direct reads and usage counts and present in `ListTrash` with `days_remaining` of 30; and after the restore it MUST reappear with all versions, tags and shares unchanged (REQ-CRUD-007, REQ-CRUD-009, INV-002, INV-003).

- **AC-017 (Purge and Permanent Delete)**:  
  Given one item trashed 31 days ago and one trashed 29 days ago,  
  When the purge job runs,  
  Then only the first MUST be permanently deleted with its versions, branches, tag associations, shares and skill files, an audit event attributed to the scheduler MUST exist, and the second MUST remain in Trash; and `DeleteTrashItemForever` with a stale `operation_id` MUST return a conflict (REQ-CRUD-010, REQ-CRUD-011, REQ-CRUD-012).

- **AC-018 (Full-Text Search)**:  
  Given prompts whose title, prompt body or note contain a word, and one trashed prompt that also contains it,  
  When `SearchPrompts` is invoked with that word, with an operator-only query, and with a quoted phrase,  
  Then matching active prompts MUST be returned ranked title before body before note, the trashed prompt MUST NOT be returned, the operator-only query MUST return a normal (non-error) response through the substring fallback, and the phrase MUST match as a unit (REQ-SRCH-008–REQ-SRCH-011).

- **AC-019 (Migrations on Both Engines)**:  
  Given an empty database and a database at an older revision, on SQLite and on PostgreSQL,  
  When the migrations are applied up to the latest revision,  
  Then both engines MUST reach the same revision and the schema in 6.1 and 6.3 without error, no migration MUST use engine-specific catalog introspection or integer boolean defaults, and the full-text index MUST exist and return results for pre-existing rows (REQ-DS-007, REQ-DS-008, REQ-SRCH-008).

- **AC-020 (Usage Counts On Demand)**:  
  Given a tag used by three active prompts,  
  When one of them is moved to Trash, then restored,  
  Then the reported usage count MUST be 2 and then 3 again, without any stored count being updated (REQ-CT-005, INV-008).

---

## 8. Test Requirements (NOT test implementation)

- **TEST-REQ-001**: All migration scenarios, including success, dry-run, idempotence, invalid data, and duplicate IDs, **MUST** be validated (REQ-MIG-001–REQ-MIG-007, ERR-001–ERR-003).
- **TEST-REQ-002**: All CRUD operations **MUST** be tested for normal behavior, invalid input, and boundary conditions (REQ-CRUD-001–REQ-CRUD-012, ERR-004–ERR-005), including the Trash lifecycle: delete, bulk delete atomicity, restore, undo, permanent delete conflict, the 30-day purge boundary and audit events.
- **TEST-REQ-003**: Search and filtering behavior **MUST** be validated for:
  - Single and combined filters.
  - Case sensitivity behavior.
  - Pagination correctness (REQ-SRCH-001–REQ-SRCH-007).
- **TEST-REQ-004**: Versioning behavior **MUST** be tested, including automatic version creation, immutability, ordering, and optional revert (REQ-VERS-001–REQ-VERS-008, INV-003–INV-005).
- **TEST-REQ-005**: Category and tag operations (get-or-create, rename, merge, usage counts) **MUST** be tested (REQ-CT-001–REQ-CT-008, INV-006–INV-008).
- **TEST-REQ-006**: Backup and restore operations, including pre-restore backup and retention policies, **MUST** be tested (REQ-BKP-001–REQ-BKP-007, INV-009).
- **TEST-REQ-007**: Backward compatibility **MUST** be validated by comparing pre- and post-migration responses for all existing endpoints (REQ-BC-001–REQ-BC-005, INV-010).
- **TEST-REQ-008**: Non-functional performance requirements (NFR-001–NFR-007) **MUST** be verified using appropriate load scenarios.
- **TEST-REQ-009**: All invariants in section 5 **MUST** have explicit tests that attempt to violate them.
- **TEST-REQ-010**: Every schema migration **MUST** be run against SQLite and PostgreSQL, upgrade and downgrade, before merging (REQ-DS-007, REQ-DS-008, AC-019).
- **TEST-REQ-011**: Full-text search **MUST** be tested on both engines for ranking, phrase and OR semantics, sanitization fallback, exclusion of Trash and consistency of the index after insert, update and delete (REQ-SRCH-008–REQ-SRCH-012, AC-018).

---

## 9. Dependencies (Conceptual Only)

- **EXT-001**: The system requires a relational database engine that supports ACID transactions and foreign key constraints.
- **EXT-002**: The system requires an authentication and authorization provider to enforce access control for all protected operations.
- **EXT-003**: The system requires a logging and metrics facility to record migration, backup/restore, and critical operational events.
- **SVC-001**: The system depends on an external API or service layer that exposes the logical operations defined in section 6 to clients.
- **SVC-002**: The system MAY depend on a configuration mechanism to define database connection parameters, performance thresholds, and retention policies.

---

## 10. Examples & Edge Cases

- **Example 1 (Duplicate Tags)**:  
  Given multiple prompts referencing tag names `"AI"` and `"ai"`,  
  When tags are normalized according to a chosen naming rule,  
  Then tag merging MUST preserve all prompt associations and usage counts (REQ-CT-004, INV-006, INV-008).

- **Example 2 (Invalid JSON Record)**:  
  Given a JSON file where one prompt record is missing required fields,  
  When migration is executed,  
  Then that record MUST be skipped with a logged validation error (ERR-001), and other valid records MUST still be migrated (REQ-MIG-001, REQ-MIG-006).

- **Example 3 (Large Dataset)**:  
  Given 10,000 prompts, each with multiple versions and tags,  
  When performing full listing and search operations,  
  Then the system MUST satisfy performance NFR-001–NFR-003 while maintaining all invariants.

- **Example 4 (Restore Failure)**:  
  Given a corrupted backup artifact,  
  When `RestoreFromBackup` is invoked with that backup,  
  Then the system MUST detect the failure, MUST NOT partially apply the restore, and MUST leave the database in a consistent pre-restore state (ERR-006).

- **Example 5 (Trash and Purge)**:  
  Given a prompt that its owner deletes,  
  Then it is moved to Trash and excluded from every listing, search, direct read and usage count, remains restorable by its owner or an administrator for 30 days with all its versions, and is permanently deleted by the purge job once it has been in Trash for 30 days, or earlier if its owner permanently deletes it from Trash (REQ-CRUD-007, REQ-CRUD-009–REQ-CRUD-011, INV-002).

- **Example 6 (Migration Portability)**:  
  Given a migration that must add a boolean column with a default and check whether a table exists,  
  Then it uses the framework's engine-neutral inspection and `true`/`false` defaults, so it behaves identically on SQLite and PostgreSQL; querying `sqlite_master` or `PRAGMA table_info` or defaulting to `1` or `0` would pass on SQLite and fail on PostgreSQL (REQ-DS-008).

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

---

## 12. Related Specifications / References

- [SPEC_AUTHENTICATION](SPEC_AUTHENTICATION.md) — Authentication & authorization spec (login, sessions, RBAC).
- [SPEC_DATABASE](SPEC_DATABASE.md) — Database schema and persistence behavior specification.
- [SQLAlchemy Documentation](https://docs.sqlalchemy.org/)
- [Alembic Documentation](https://alembic.sqlalchemy.org/)
- [SPEC_TAG_CATEGORY_MANAGEMENT](SPEC_TAG_CATEGORY_MANAGEMENT.md) — Tag and category management behavior.
- [PostgreSQL Documentation](https://www.postgresql.org/docs/)
- [SQLite Documentation](https://www.sqlite.org/docs.html)
- [Pydantic Settings](https://docs.pydantic.dev/latest/concepts/pydantic_settings/)
