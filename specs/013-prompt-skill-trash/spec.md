<!-- SPDX-License-Identifier: MPL-2.0 -->

# Feature Specification: Trash for Prompts and Skills with Undo

**Feature Branch**: `Medenor/feat-trash-for-prompts-and-skills-with-undo` (Orca-managed branch, allowed by constitution 1.1.0 Development Workflow 1; spec-kit resolves this feature through `.specify/feature.json`)

**Created**: 2026-12-08

**Status**: Implemented

**Input**: [GitHub issue #145](https://github.com/Medenor/PromptVault/issues/145)

## Clarifications

### Session 2026-12-08

- Q: Should new application backups include prompts and skills in Trash? → A: Exclude trashed items and their retained history and grants from new application backups.
- Q: What happens to a trashed item's category or tags when that category or tag is deleted or merged while the item is in Trash? → A: Taxonomy changes apply to trashed items too. A delete removes the category or tag from trashed items, and a merge re-points them to the merge target. Restore brings back the taxonomy that still exists at restore time. Trashed items do not count as usage that blocks or warns about a category or tag delete.
- Q: Who may list, restore and permanently delete in anonymous mode (`AUTH_ENABLED=false`)? → A: Anonymous mode is a single-tenant instance, protected only by network exposure (constitution Principle III). Every caller that can reach the server has administrator-equivalent Trash rights: it sees every entry regardless of owner and may restore or permanently delete any of them. Undo stays bound to the initiating browser session.
- Q: Can a restore be blocked by a name conflict? → A: No. Prompt titles and skill names have no uniqueness constraint, so a restored item coexists with any newer item of the same name. Restore fails only when the entry is no longer in Trash.
- Q: Can skills be part of a bulk selection? → A: Yes. Skill cards share the prompt bulk selection, so `DELETE /api/prompts/bulk` trashes prompts and skills together.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Delete and immediately undo (Priority: P1)

A user can remove a prompt or skill from the library and undo an accidental deletion without losing its history or sharing settings.

**Why this priority**: Everyday deletion must preserve the user's work and remove access immediately.

**Independent Test**: Delete and undo a versioned prompt with tags, a category, a favourite flag and a share. Repeat with a skill and with a bulk selection.

1. **Given** a prompt with multiple versions, tags, a category, a favourite flag and share grants, **when** its owner deletes it and selects Undo from the “Moved to trash” notification, **then** the same prompt and all those attributes are restored, and eligible grantees regain access.
2. **Given** a prompt or skill that has been moved to Trash, **when** an owner or grantee browses, searches by title or content, opens Favourites or Shared with me, or requests the item directly, **then** the item is absent from every applicable view and a direct request outside Trash returns 404.
3. **Given** a valid bulk selection of items the user may delete, **when** the user bulk deletes it, **then** every selected item moves to Trash and one Undo restores the entire selection.
4. **Given** a skill with package contents and version history, **when** its owner deletes and undoes the deletion, **then** the same skill, package contents, history and applicable metadata return.

### User Story 2 - Recover or permanently delete from Trash (Priority: P1)

A user can recover an item after the Undo notification has gone, or choose to permanently delete it. Administrators can manage Trash across owners.

**Why this priority**: Users may discover a mistake later and need to know when recovery will expire.

**Independent Test**: Seed trashed prompts and skills for two owners at different ages, then exercise the view as an owner, a grantee and an administrator.

1. **Given** trashed items from two owners, **when** an owner opens Trash, **then** they see only their own items, with the deletion date, days remaining and available actions. An administrator sees both owners' items.
2. **Given** a recoverable item, **when** the owner or administrator selects Restore, **then** the item leaves Trash and returns with its preserved history and applicable metadata under the existing access rules.
3. **Given** a trashed item with four versions, **when** an authorised user selects Delete permanently, **then** an in-app dialog states that four versions will be lost and the action cannot be undone. Cancelling leaves the item in Trash. Confirming removes it and makes restoration impossible.
4. **Given** one item under 30 days old and one at least 30 days old, **when** scheduled cleanup runs, **then** it retains the younger item and permanently removes the eligible item with a purge audit record. Any share grants destroyed by the purge are covered by the share-destruction audit.

### User Story 3 - Recover prompts replaced by import (Priority: P1)

A user can run Replace import and recover displaced prompts from Trash. Merge import can add a prompt whose title exists only in Trash.

**Why this priority**: Imports can affect many prompts and shares in a single action.

**Independent Test**: Use a library with a shared versioned prompt, a skill package and an existing trashed prompt. Exercise successful and failed Replace imports, then Merge using a title found only in Trash.

1. **Given** an active shared prompt and an existing skill package, **when** Replace import succeeds, **then** the new prompts become active, the displaced prompt can be restored with its history and shares, and the skill package remains available as before.
2. **Given** a Replace import that fails after processing starts, **when** the operation fails, **then** it creates no partial import and no displaced prompt is left in Trash.
3. **Given** an incoming prompt whose title exists only in Trash, **when** Merge import runs, **then** the new prompt is imported and the older item stays in Trash.
4. **Given** a replaced prompt with retained grants, **when** Replace completes, **then** no share-destruction audit is emitted for those grants. When authorised permanent deletion later destroys those grants, the share-destruction audit is emitted.

### Edge Cases

- A recoverable item remains available through Trash after its Undo notification disappears. The countdown floors at zero while an eligible item awaits the next scheduled cleanup.
- If an item has already been purged or permanently deleted, a stale Restore or Undo reports that it is unavailable. Repeated or competing actions yield a single consistent outcome without duplicate items or grants.
- If a restored item is trashed again, its new deletion starts a fresh retention period. A permanent-delete confirmation from the earlier deletion cannot remove the new entry. Refresh the entry and ask for confirmation again.
- If an invalid or unauthorised item is present in a bulk selection, the operation reports failure and leaves the selection unchanged. Bulk Undo restores the entire selection or reports that it could not do so.
- Restoring an item whose title matches a newer active item restores it alongside that item. Neither item is renamed or altered.
- In anonymous mode, Undo belongs to the browser session that performed the delete. A different browser session cannot redeem it, even with the operation ID.
- A grantee's former access to an item confers no Trash permissions. A restored share follows current account and access rules.
- Category or tag deleted or merged while an item is in Trash: see FR-005.
- Trash access in anonymous mode: see FR-004.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001** — Delete MUST move prompts and skills to Trash, recording the deletion date and retaining the item's identity, owner, content, package contents where applicable, versions, tags, category, favourite flag and share grants.
- **FR-002** — Trashed items MUST be absent from browse, search, full-text matches, Favourites, Shared with me, applicable grantee views, tag and category counts, tag suggestions and category or tag usage checks. Ordinary item requests outside Trash MUST return 404, including direct links and version or download requests where applicable.
- **FR-003** — A successful direct or bulk delete MUST display a localised “Moved to trash” notification with one Undo action. Bulk delete and bulk Undo MUST apply to the entire selection atomically.
- **FR-004** — Trash MUST list each eligible entry's item name, type, deletion date and days until purge eligibility, with Restore and Delete permanently actions. Owners MUST be able to see and manage their own trashed items, and administrators MUST be able to see and manage all trashed items. In anonymous mode, which relies on network exposure as its only safeguard, every caller MUST have administrator-equivalent Trash rights.
- **FR-005** — Undo and Restore MUST bring the original item back with its preserved history and applicable metadata, and restore access for eligible grantees. Category and tag deletes and merges MUST also apply to trashed items, so Restore returns the category and tags that still exist at restore time (a merged category or tag returns as its merge target).
- **FR-006** — User-initiated permanent deletion MUST be available only in Trash. It MUST require explicit confirmation in an in-app dialog that identifies the item, states exactly how many versions will be lost and explains that the deletion cannot be undone.
- **FR-007** — Scheduled cleanup MUST permanently purge prompts and skills on its next successful run at or after 30 elapsed days in Trash. A successful run MUST process all entries eligible at its starting cutoff, including when they span multiple batches. It MUST skip entries restored or removed before their purge. Manual permanent deletion and scheduled purge MUST remove the item and its retained versions and grants.
- **FR-008** — The audit trail MUST record moves to Trash, restorations (including Undo), manual permanent deletions and scheduled purges. Permanent deletions and purges that destroy share grants MUST emit the share-destruction audit established by issue #138. Moving to Trash MUST preserve grants without emitting that audit. Audit records MUST survive interruption after the item change commits. Retrying audit publication MUST preserve one logical event per action and event type.
- **FR-009** — Replace import MUST move the active prompts it displaces into Trash in the same transaction as the replacement writes. Failure MUST roll back both changes. Skill packages and existing Trash entries MUST stay intact.
- **FR-010** — Merge import MUST consider only active items for its existing-title check. A title present only in Trash MUST import successfully and leave the trashed item intact.
- **FR-011** — Newly generated application backups MUST exclude trashed items and their retained history and grants. The docs portal MUST explain this boundary and describe delete, Undo, Trash, restoration, permanent deletion and the 30-day retention policy.
- **FR-012** — All new user-facing strings and audit event labels MUST be available in all four supported locales.
- **FR-013** — Existing deployments on SQLite and PostgreSQL MUST support upgrading to the Trash feature with existing prompts, skills and their histories still available in their original state.

### Key Entities

- **Prompt or skill** — Owned library item with a stable identity, version history and applicable metadata or share grants. A skill also includes its package contents.
- **Trash entry** — Recoverable state of a library item with a deletion date that determines its purge eligibility.
- **Trash operation** — One successful single or bulk delete, identified by one operation ID. The same ID is returned to the Undo action, shown on each Trash entry and required to confirm permanent deletion.
- **Undo action** — A notification action that restores the item or batch affected by a single Trash operation.
- **Audit event** — Record of an item's move to Trash, restoration, manual permanent deletion or scheduled purge, with a share-destruction record where applicable.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** — A single Undo restores 100% of the selected items in a successful bulk delete. A before-and-after comparison for both item types preserves identity, history and all applicable metadata when no taxonomy change happened in between.
- **SC-002** — Every applicable active view in the visibility test matrix hides both trashed item types from owners and former grantees, and all tested direct requests outside Trash return 404.
- **SC-003** — For a four-version item, the permanent-deletion dialog reports exactly four versions lost. Cancelling preserves the item, and confirming makes it unrecoverable through Undo or Trash.
- **SC-004** — A cleanup run removes every seeded item at or beyond 30 days, keeps every younger item and records a purge for each removed item. Every tested permanent removal that destroys grants generates the corresponding audit record.
- **SC-005** — The import scenarios pass for successful Replace, failed Replace and Merge with a title found only in Trash. A newly generated backup excludes every seeded trashed item and its associated history and grants.
- **SC-006** — All four supported locales display the new strings and audit event labels in the selected language.

## Assumptions

- Existing ownership, administrative privileges and share-access rules govern who can trash and recover items. Existing item metadata rules apply to each item type.
- Trash retention governs recovery inside the app. Previously generated backup archives keep their original contents.
- The storage upgrade must work on both supported backends without dialect-specific introspection and with portable boolean expressions, as required by issue #145. The plan will capture the issue's SQLAlchemy expression constraint.
- The skill Delete action stays in its current location for this slice. Issues #151 and #155 cover its relocation. Replace uses the transactional and share-audit behaviour established by issue #138.

## Known deviations

Verified against the code on 2026-12-09. The requirements above match the shipped behaviour. These details are not in the wording above or in the contract.

- **Where Trash opens**: the Settings menu and the mobile drawer link to `/?open=trash` (012 shell), which opens the Trash view in the library page.
- **Bulk delete takes no backup**: `DELETE /api/prompts/bulk` moves the selection to Trash without a backup, because the delete is reversible (INV-003 as rewritten under #223, fixed by #236). Releases up to 1.20.0 took a best-effort `bulk_delete` backup first and returned its `backup_id`; the field is gone.
- **Bulk delete roles**: the route stays admin-only (`get_admin_or_bypass`), as before; owners trash single items with `DELETE /api/prompts/{id}`.
