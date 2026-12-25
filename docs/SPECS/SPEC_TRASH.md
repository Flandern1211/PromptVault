---
id: spec-trash
title: Trash, Undo and Deletion Lifecycle
version: 1.0.0
date_created: 2026-12-10
last_updated: 2026-12-10
owner: medenor
tags: [trash, undo, lifecycle, functional, api]
status: published
---

<!-- SPDX-License-Identifier: MPL-2.0 -->

## 1. Introduction

This specification defines what happens when an Item (a Prompt or a Skill) is deleted, how the
deletion is reversed or made permanent, and how Trash interacts with imports, Backups, Categories
and Tags. It also defines the separate Undo operations that reverse changes to Categories and Tags.

It promotes feature specification `specs/013-prompt-skill-trash` into a published specification.
Domain terms follow [`GLOSSARY.md`](../../GLOSSARY.md). Statements marked **KD-nnn** describe a
point where the shipped application differs from an intended behaviour; section 15.1 lists them.

### 1.1 Supersession

This specification supersedes, wherever they differ from it, the delete wording of:

- [`SPEC_APP`](SPEC_APP.md) **REQ-006** and **INV-003**, and
- [`SPEC_DATABASE`](SPEC_DATABASE.md) **REQ-CRUD-007** and **INV-002**.

In particular, deleting an Item **MUST** be understood as moving it to Trash. It is reversible, it
is not an irreversible or overwriting operation, and it requires no Backup. Any earlier wording that
describes delete as a removal, or that requires a Backup before a delete, no longer applies. The
term "soft delete" used by `SPEC_DATABASE` means "move to Trash". The Backup requirement of
`SPEC_APP` REQ-006 and INV-003 for Backup restore and Replace import is unchanged. Where those
documents cite `specs/013-prompt-skill-trash` for the lifecycle, this specification is now the
normative source.

---

## 2. Purpose, Scope, and Out-of-Scope

### 2.1 Purpose

Make deletion recoverable, make its permanent forms explicit and audited, and state exactly what
each Undo mechanism can bring back.

### 2.2 In Scope

- Moving Prompts and Skills to Trash, singly or as a selection.
- Trash operations and their Undo, including the binding of Undo to a browser in Anonymous mode.
- Listing Trash, Trash restore, Permanent deletion and the 30-day Purge.
- Audit events for the Trash lifecycle.
- Interaction with Backups, Replace import, merge import and Category and Tag usage.
- Undo operations for Categories and Tags.

### 2.3 Out of Scope

- Who may read, change or share an Item: [`SPEC_AUTHORIZATION`](SPEC_AUTHORIZATION.md).
- How search works beyond excluding Trash: [`SPEC_SEARCH`](SPEC_SEARCH.md).
- Storage layout of the records named here: [`SPEC_DATA_MODEL_ADDENDUM`](SPEC_DATA_MODEL_ADDENDUM.md).
- The Category and Tag operations themselves:
  [`SPEC_TAG_CATEGORY_MANAGEMENT`](SPEC_TAG_CATEGORY_MANAGEMENT.md).
- Revert of a Prompt to an earlier Version, which is not an Undo.
- Redo, emptying Trash in one action, and a configurable retention period. None exists.

### 2.4 Assumptions

- Authentication MAY be disabled for a deployment (Anonymous mode). Network exposure is then the
  only safeguard.
- Prompt titles and Skill names are not unique, so bringing an Item back never causes a name
  conflict.
- Backups made earlier keep their original contents.

---

## 3. Definitions & Terminology

| Term                    | Definition                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------------ |
| Item                    | A Prompt or a Skill.                                                                                   |
| Trash                   | The holding area for deleted Items, from which they can be brought back with everything they had.      |
| Active Item             | An Item that is not in Trash.                                                                          |
| Trash operation         | One deletion, of a single Item or a selection, that can be undone as a whole.                          |
| Operation ID            | The opaque identifier of a Trash operation.                                                            |
| Trash restore           | Bringing one Item back from Trash.                                                                     |
| Permanent deletion      | The irreversible removal of an Item from Trash at the request of its Owner or an Admin.                |
| Purge                   | The automatic, irreversible removal of an Item that has spent 30 days in Trash.                        |
| Undo operation          | A recorded change to Categories or Tags that the user who made it can reverse. Not a Trash operation. |
| Browser binding         | The proof, in Anonymous mode, that an Undo comes from the browser that performed the deletion.         |
| Share-destruction event | The audit event recording that Share grants were destroyed with an Item.                              |

---

## 4. System States & Lifecycle

### 4.1 States

| State    | Meaning                                                                  |
| -------- | ------------------------------------------------------------------------ |
| Active   | Normal Item.                                                             |
| In Trash | Hidden from every ordinary view; carries a deletion time and Operation ID. |
| Removed  | Permanently gone. No lifecycle operation can bring it back.              |

A Trash operation is `pending` until its Undo succeeds, then `undone`. An Item brought back by
Trash restore does not change the state of its operation.

### 4.2 Events / Triggers

- MOVE_TO_TRASH (single, bulk, Replace import)
- UNDO
- TRASH_RESTORE
- PERMANENT_DELETE
- PURGE

### 4.3 Allowed State Transitions

| From     | Event            | To      |
| -------- | ---------------- | ------- |
| Active   | MOVE_TO_TRASH    | In Trash |
| In Trash | UNDO             | Active  |
| In Trash | TRASH_RESTORE    | Active  |
| In Trash | PERMANENT_DELETE | Removed |
| In Trash | PURGE            | Removed |

Any transition not listed MUST be considered invalid. In particular, no user operation removes an
Active Item without first moving it to Trash. A Backup restore replaces stored data as a whole and
is outside this table (REQ-017).

---

## 5. Functional Requirements

### 5.1 Functional Requirements (REQ-\*\*\*)

- **REQ-001 — Delete Moves to Trash**  
  Deleting an Item **MUST** move it to Trash, recording the deletion time and the Operation ID. The
  Item **MUST** keep its identifier, Owner, content, note, Versions, Category, Tags, favorite flag,
  Share grants and, for a Skill, its files and metadata. Its last-updated time **MUST NOT** change.
  Skills have no version history.

- **REQ-002 — Delete Entry Points**
  - A Prompt or a Skill **MAY** be deleted through the prompt delete operation, and a Skill also
    through the skill delete operation, by its Owner or an Admin (any caller in Anonymous mode).
  - Bulk delete **MUST** be restricted to Admins (any caller in Anonymous mode). It accepts 1 to
    1000 distinct identifiers and **MAY** mix Prompts and Skills.
  - Bulk delete **MUST** be atomic: if any identifier is unknown, already in Trash or not deletable
    by the caller, nothing moves and the invalid identifiers are reported.
  - Every successful delete **MUST** create exactly one Trash operation and return its Operation ID.
  - Delete needs no Backup, and bulk delete takes none.

- **REQ-003 — Visibility of Trashed Items**  
  A trashed Item **MUST** be absent from listing, every search mode, favorites, shared-with-me,
  export, Tag suggestions, orphan reports, usage counts and co-occurrence, for its Owner, Grantees
  and Admins alike. Every ordinary request that names it (read, update, Version history, download,
  sharing, favorite, bulk Tag update, Category assignment) **MUST** behave as if it does not exist.
  It is reachable only through the Trash operations.

- **REQ-004 — Undo a Trash Operation**  
  Undo **MUST** bring back the whole original target set of one Trash operation, or nothing. It
  succeeds only while the operation is `pending`, every target is still in Trash under that same
  operation and the caller may still manage every target. Otherwise it **MUST** fail with a conflict.
  Undo has no time limit of its own: it stays possible until a target leaves that Trash operation.
  The user interface offers it as a single action on a temporary "Moved to Trash" notification.

- **REQ-005 — Undo Is Bound to Its Initiator**
  - With authentication enabled, only the user who performed the Trash operation **MAY** undo it,
    from any session. Another user, including an Admin, **MUST** receive not-found.
  - In Anonymous mode, only the browser that performed the deletion **MAY** undo it (REQ-006).
    Knowing the Operation ID is not sufficient.
  - A Trash operation made in one mode **MUST NOT** be undoable in the other.

- **REQ-006 — Anonymous Browser Binding**  
  In Anonymous mode, each delete **MUST** bind its Trash operation to the requesting browser through
  an opaque, server-issued browser-session cookie that scripts cannot read (`HttpOnly`,
  `SameSite=Lax`, `Secure` when the connection is HTTPS, including when a proxy reports HTTPS). The
  system **MUST** store only a one-way digest of it. A browser that already has the cookie keeps it.
  Once the browser discards the cookie, Undo is no longer possible; Trash restore remains.

- **REQ-007 — List Trash**  
  The system **MUST** list trashed Items, newest deletion first (ties by identifier, descending),
  with offset pagination. Each entry **MUST** give identifier, item type, title, deletion time (UTC),
  days remaining, number of Versions and Operation ID. Days remaining is the time left before Purge
  eligibility rounded up to whole days, never below 0.

- **REQ-008 — Who Manages Trash**  
  An Owner **MUST** see and manage only their own trashed Items. An Admin, and every caller in
  Anonymous mode, **MUST** see and manage all of them, including ownerless Items. A Share grant, even
  at edit level, confers no Trash right.

- **REQ-009 — Trash Restore**  
  Trash restore **MUST** bring back one Item with everything it kept (REQ-001), subject to REQ-018.
  Eligible Grantees regain access under the current access rules. An Item with the same title as the
  restored one is left untouched.

- **REQ-010 — Permanent Deletion**  
  Permanent deletion **MUST** be available only for an Item in Trash. The request **MUST** name the
  Operation ID the caller saw when confirming; if the Item has since been brought back and deleted
  again, it **MUST** fail with a conflict and change nothing. It removes the Item with its Versions,
  Tag links, Share grants and, for a Skill, its files and metadata. No Backup is taken.

- **REQ-011 — Permanent Deletion Confirmation**  
  The user interface **MUST** obtain explicit confirmation in an in-app dialog that identifies the
  Item, states how many stored Versions will be lost (omitted when there are none) and says the
  action cannot be undone. After a conflict or a vanished entry it **MUST** refresh the list and
  require a new confirmation. The confirmation is a user-interface obligation: the server requires
  only the Operation ID (REQ-010).

- **REQ-012 — Purge**  
  The system **MUST** run a Purge when the application starts and then every 24 hours. It **MUST**
  remove, as Permanent deletion does, every Item whose deletion time is at least 30 days (720 hours)
  before the start of the run, processing all of them in bounded batches, each Item in its own
  transaction. It **MUST** skip an Item brought back, removed or deleted again meanwhile. An
  unexpected error stops the run; remaining Items are taken by a later run. An Item moved to Trash
  again starts a new 30-day period. After processing, the Purge **MUST** discard Trash operation
  records older than 30 days that no trashed Item refers to.

- **REQ-013 — Audit Events**  
  Every move to Trash, Undo, Trash restore, Permanent deletion and Purge **MUST** record one audit
  event per Item, in the same transaction as the change, naming the action, the Item, the acting
  user's name (none in Anonymous mode; `scheduler` for Purge) and the Operation ID. A Permanent
  deletion or Purge that destroys Share grants **MUST** also record a Share-destruction event with
  the number destroyed; moving to Trash **MUST NOT**. For a Skill, move to Trash, Permanent deletion
  and Purge are all recorded as `skill.delete`, distinguished by a lifecycle field (`trash`,
  `delete`, `purge`) and carrying the Skill identifier, file count and total size.

- **REQ-014 — Audit Publication**  
  Recorded events **MUST** be published to the audit log after the change commits. A failed
  publication **MUST NOT** fail the user's operation and **MUST** be retried at a later Trash change
  or Purge run, with a stable event identifier so that consumers can discard duplicates. A change
  that is rolled back **MUST** leave no event.

- **REQ-015 — Replace Import**  
  Replace import (Admins, or any caller in Anonymous mode) **MUST** take a Backup first and refuse
  to proceed without one, then move every Active Prompt of every Owner to Trash in the same
  transaction as it writes the imported Prompts. Failure **MUST** roll back both. Skills and Items
  already in Trash **MUST NOT** change. A file with no usable Prompt **MUST** be refused. The
  displaced Prompts form one Trash operation recorded for the importing Admin, who **MAY** undo it
  with the Operation ID shown in the Trash list; the import itself offers no Undo action. In
  Anonymous mode this operation has no Browser binding, so only Trash restore applies.

- **REQ-016 — Merge Import**  
  Merge import **MUST** compare an incoming title only with Active Prompts visible to the importer.
  A title that exists only in Trash **MUST** be imported, leaving the trashed Item intact.

- **REQ-017 — Backups and Trash**
  - Every new Backup (manual, scheduled, or taken automatically before another operation) **MUST**
    exclude trashed Items, their Versions, Share grants, Tag links and Skill files, and the Trash
    operations. Recorded audit events are included.
  - A full Backup restore overwrites current data, so Trash is empty afterwards: Items that were in
    Trash before the restore are lost, with no Permanent-deletion or Share-destruction event, and
    the pre-restore Backup does not contain them either. Items that were active when the Backup was
    taken come back active.
  - A selective Backup restore **MUST NOT** change an Item that is currently in Trash or any Skill.
    From an older Backup it **MAY** recreate a Prompt that has since been permanently removed, with
    only its title, text, note and favorite flag. **KD-008** concerns its preview.
  - Restoring a Backup made before Trash existed **MUST** leave the data upgraded and usable.

- **REQ-018 — Categories and Tags of Trashed Items**
  - Trashed Items **MUST NOT** count as usage of a Category or Tag. A Category or Tag carried only
    by trashed Items is Unused and **MAY** be deleted without the force override; those Items lose
    the reference (**KD-003**).
  - Rename, merge, find-and-replace and delete **MUST** also apply to trashed Items, so that an Item
    brought back has the Category and Tags that exist at that time (a merged one returns as its
    merge target).

- **REQ-019 — Owner Account Changes**  
  Deactivation leaves trashed Items and their 30-day period unchanged. Permanent deletion of an
  Owner's account leaves their trashed Items ownerless: only Admins can manage them, and Purge still
  applies (**KD-007**).

- **REQ-020 — Recorded Undo Operations**  
  The system **MUST** record an Undo operation, per user and per kind (Tag or Category), for these
  successful changes: update, delete, merge, bulk delete, and find-and-replace that changes
  something. Create, reorder, orphan assignment, bulk Tag update and import **MUST NOT** record one.
  Undo operations persist across restarts. At most 50 are kept per user and per kind; the oldest is
  discarded first. They are meant to expire after 30 days (**KD-004**). None is recorded in
  Anonymous mode (**KD-005**).

- **REQ-021 — Applying an Undo Operation**  
  One request **MUST** apply and consume the caller's most recent Undo operation of that kind, or
  report that there is none. A failed Undo **MUST** leave data and the recorded operation unchanged.
  - **Update**: the previous name, description, color and sort order (Category) or parent Tag (Tag)
    are written back. If the entry no longer exists, the request reports success and changes nothing.
  - **Delete and bulk delete**: each removed Category or Tag is recreated, or an existing one with
    the same name (case-insensitive) is reused, and the former Items are linked to it again. A
    recreated entry is not guaranteed to keep its identifier.
  - **Merge and find-and-replace**: each source is recreated or reused as above and its former Items
    are linked to it. A Category Item moves back from the target. For Tags, the target is removed
    only from Items that gained it through the merge. A target created by find-and-replace remains.
  - Undo overwrites a Category assigned to those Items after the original change.
  - Child links of a deleted parent Tag are not restored, and Category references that a delete or
    merge changed in Version history are not put back.
  - Trashed Items are not treated the same way as Active ones (**KD-002**).

### 5.2 Security Requirements (SEC-\*\*\*)

- **SEC-001 — Authentication**  
  With authentication enabled, every Trash and Undo-operation route **MUST** require an
  authenticated caller.

- **SEC-002 — Non-disclosure in Trash**  
  An entry the caller may not manage **MUST** be reported as not found by Trash restore and
  Permanent deletion, and an Undo of another initiator's operation likewise.

- **SEC-003 — Roles for Undo Operations**  
  Applying a Tag or Category Undo operation **MUST** require the Editor or Admin role (open in
  Anonymous mode), and a user **MUST** only ever apply their own (**KD-006** concerns auditing).

- **SEC-004 — Current Rights Apply**  
  Undo of a Trash operation **MUST** re-check the caller's right on every target at the time of the
  Undo.

### 5.3 Non-Functional Requirements (NFR-\*\*\*)

- **NFR-001 — Atomicity**  
  Move to Trash, Undo, Trash restore, Permanent deletion and each single Purge removal **MUST** be
  atomic.

- **NFR-002 — Concurrency**  
  Competing lifecycle operations on the same Item **MUST** yield one consistent outcome, with no
  duplicate Item or Share grant.

- **NFR-003 — Portability**  
  Behaviour **MUST** be the same on every supported database, and upgrading an existing deployment
  **MUST** leave existing Items and their histories available.

- **NFR-004 — Localisation**  
  User-facing Trash strings and audit labels **MUST** exist in all supported interface languages.

### 5.4 Error-Handling Requirements (ERR-\*\*\*)

- **ERR-001 — Not Found**  
  Unknown, already trashed (on delete), not in Trash (on Trash operations) or hidden entries
  **MUST** yield not-found.

- **ERR-002 — Conflict**  
  An invalidated Trash operation, or a Permanent deletion naming an outdated Operation ID, **MUST**
  yield a conflict.

- **ERR-003 — Rejected Selection**  
  A bulk delete with invalid targets **MUST** return a validation error listing them.

- **ERR-004 — User Feedback**  
  A failed Undo or a stale Trash action **MUST** be reported to the user, and a rejected bulk delete
  **MUST** keep the selection.

---

## 6. Invariants (INV-\*\*\*)

- **INV-001 — Paired Trash State**  
  An Item's deletion time and Operation ID **MUST** be both set or both clear.

- **INV-002 — Trash Is Invisible Elsewhere**  
  A trashed Item **MUST NOT** appear in any view, count or new Backup of active data.

- **INV-003 — Reversible Delete**  
  Moving to Trash and bringing back **MUST NOT** change or destroy Versions, Share grants or files.

- **INV-004 — Single Removal Path**  
  Permanent removal of an Item **MUST** happen only from Trash, by Permanent deletion or Purge, and
  **MUST** leave an audit event. Backup restore is the exception described in REQ-017.

- **INV-005 — Whole Operations**  
  An Undo **MUST NOT** partially apply.

---

## 7. Interfaces & Data Contracts

### 7.1 Operations / API Overview

| Operation                 | Identifier                                          | Who (authentication enabled) |
| ------------------------- | --------------------------------------------------- | ---------------------------- |
| Delete a Prompt or Skill  | `DELETE /api/prompts/{id}`                          | Owner or Admin               |
| Delete a Skill            | `DELETE /api/skills/{id}`                           | Owner or Admin               |
| Bulk delete               | `DELETE /api/prompts/bulk`                          | Admin                        |
| List Trash                | `GET /api/trash`                                    | Any role, scoped (REQ-008)   |
| Undo a Trash operation    | `POST /api/trash/undo`                              | Initiator                    |
| Trash restore             | `POST /api/trash/{id}/restore`                      | Owner or Admin               |
| Permanent deletion        | `DELETE /api/trash/{id}`                            | Owner or Admin               |
| Undo a Category change    | `POST /api/categories/undo`                         | Editor or Admin (own)        |
| Undo a Tag change         | `POST /api/tags/undo`                               | Editor or Admin (own)        |

Every route is open in Anonymous mode, subject to REQ-005 and REQ-020. Purge has no route.

### 7.2 Input and Output Schema

**Delete operations** return the Operation ID in the `X-Undo-Operation-Id` response header.

| Operation        | Success                                                                                                   | Errors                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Prompt delete    | `200 {"success": true}`                                                                                   | `401`, `403` (not Owner or Admin), `404`, `429`                                         |
| Skill delete     | `204`, no body                                                                                            | `401`, `404` (unknown, trashed or not the caller's), `409` (a Prompt the caller can see) |
| Bulk delete      | `200 {"success": true, "deleted_count", "failed_count": 0, "failed_ids": [], "operation_id"}`           | `401`, `403`, `422 {"error", "invalid_ids"}`, `429`                                     |

Bulk delete input: `{"prompt_ids": [1, 2, 3]}`.

**List Trash**: `GET /api/trash?offset={n}&limit={n}` (`offset` ≥ 0, default 0; `limit` 1 to 100,
default 50).

```json
{
  "items": [
    {
      "id": 0,
      "item_type": "prompt",
      "title": "string",
      "trashed_at": "2026-01-01T00:00:00Z",
      "days_remaining": 30,
      "version_count": 1,
      "operation_id": "uuid"
    }
  ],
  "total": 1,
  "offset": 0,
  "limit": 50
}
```

| Operation          | Input                    | Success                        | Errors                    |
| ------------------ | ------------------------ | ------------------------------ | ------------------------- |
| Undo               | `{"operation_id": uuid}` | `200 {"restored_ids": [int]}`  | `404`, `409`, `422`       |
| Trash restore      | none                     | `200 {"id", "item_type"}`      | `404`                     |
| Permanent deletion | `{"operation_id": uuid}` | `204`                          | `404`, `409`, `422`       |
| Tag/Category Undo  | none                     | `200 {"success", "affected"}`  | `404` (nothing to undo)   |

### 7.3 Audit Actions

| Event                   | Action                                                                        |
| ----------------------- | ----------------------------------------------------------------------------- |
| Move to Trash           | `prompt.trash`; Skill: `skill.delete` (lifecycle `trash`)                     |
| Undo                    | `prompt.undo`, `skill.undo`                                                   |
| Trash restore           | `prompt.restore`, `skill.restore`                                             |
| Permanent deletion      | `prompt.delete`; Skill: `skill.delete` (lifecycle `delete`)                   |
| Purge                   | `prompt.purge`; Skill: `skill.delete` (lifecycle `purge`)                     |
| Share grants destroyed  | `prompt.shares.destroyed_by_trash_delete`, `…_by_trash_purge`                 |

### 7.4 Error Model

| Status | Code           | Condition                                                  |
| ------ | -------------- | ---------------------------------------------------------- |
| 401    | ERR-AUTH       | Authentication missing or invalid                          |
| 403    | ERR-FORBIDDEN  | Role or ownership insufficient on a delete or Undo route   |
| 404    | ERR-NOT-FOUND  | Entry absent or hidden; nothing to undo                    |
| 409    | ERR-CONFLICT   | Invalidated Trash operation; outdated Operation ID         |
| 422    | ERR-VALIDATION | Malformed input; invalid bulk targets                      |

---

## 8. Acceptance Criteria (AC-\*\*\*)

### 8.1 Acceptance Criteria & Requirements Mapping

| ID           | Criterion (summary)                                                         | Requirement IDs                       | Test Cases (section 13) |
| ------------ | --------------------------------------------------------------------------- | ------------------------------------- | ----------------------- |
| AC-TRASH-001 | Delete keeps the Item and its history, grants and files                     | REQ-001, INV-001, INV-003             | T-SKILLS, T-MIG         |
| AC-TRASH-002 | Single and bulk delete return one Operation ID; invalid bulk changes nothing | REQ-002, ERR-003                     | T-API, T-UNDO, T-UI     |
| AC-TRASH-003 | Trashed Items are absent from every ordinary view and count                 | REQ-003, INV-002                      | T-VIS, T-VER            |
| AC-TRASH-004 | Undo restores a whole operation or nothing, only for its initiator          | REQ-004, REQ-005, SEC-002, INV-005    | T-UNDO                  |
| AC-TRASH-005 | Anonymous Undo is bound to the issuing browser                              | REQ-005, REQ-006                      | T-UNDO                  |
| AC-TRASH-006 | Trash is listed and managed according to ownership                          | REQ-007, REQ-008, REQ-009             | T-MGMT                  |
| AC-TRASH-007 | Permanent deletion needs the current Operation ID and a confirmation        | REQ-010, REQ-011                      | T-MGMT, T-UI            |
| AC-TRASH-008 | Purge removes everything older than 30 days and nothing younger             | REQ-012, NFR-002                      | T-PURGE                 |
| AC-TRASH-009 | Lifecycle and share destruction are audited durably                         | REQ-013, REQ-014, INV-004             | T-MGMT, T-PURGE         |
| AC-TRASH-010 | Replace import is recoverable and atomic; merge ignores Trash               | REQ-015, REQ-016                      | T-IMPORT                |
| AC-TRASH-011 | Backups exclude Trash                                                       | REQ-017                               | T-BKP                   |
| AC-TRASH-012 | Category and Tag changes apply to trashed Items                             | REQ-018                               | T-MGMT, T-VIS           |
| AC-TRASH-013 | Category and Tag Undo is persistent, user-scoped and bounded                | REQ-020, REQ-021, SEC-003             | T-TAXUNDO               |

---

## 9. Test Requirements (TEST-REQ-\*\*\*)

- **TEST-REQ-001**: All functional requirements and invariants MUST have automated tests.
- **TEST-REQ-002**: Every error in section 7.4 MUST be tested.
- **TEST-REQ-003**: Atomicity (bulk delete, Undo, Replace import, Permanent deletion) MUST be tested
  with an injected or forced failure.
- **TEST-REQ-004**: Visibility, Backup exclusion and Purge MUST be tested on every supported
  database.

Not covered by an existing test at the time of writing: Undo of a Replace import (REQ-015), the
restart-and-24-hour Purge schedule (REQ-012), Trash after a Backup restore and the selective-restore
rule for trashed Items (REQ-017), account deletion with trashed Items (REQ-019), and the items listed
in section 15.1.

---

## 10. Dependencies (Conceptual Only)

- **EXT-001**: Authentication and authorization.
- **EXT-002**: A scheduler for the Purge.
- **EXT-003**: Audit logging capability.
- **EXT-004**: Backup capability.

---

## 11. Examples & Edge Cases

NOTE: Examples are illustrative only.

- Delete, Trash restore, delete again: Undo of the first Trash operation fails with a conflict, and
  so does a Permanent deletion confirmed during the first deletion.
- Bulk delete of three Items, then Trash restore of one: Undo of the bulk operation fails with a
  conflict; the other two stay in Trash.
- Undo repeated after success: conflict.
- Undo of a Purged operation: conflict while other Items still refer to it, not-found once its
  record has been discarded.
- An Item past 30 days but not yet processed shows 0 days remaining and can still be brought back.
- A Grantee deleting a shared Prompt, even with edit level, receives `403`.
- An Admin who bulk deleted other users' Items and then lost the Admin role cannot undo it.
- Two Items with the same title may be active together after a Trash restore or a merge import.

---

## 12. Versioning & Change Policy

- **VPOL-001**: The specification follows semantic versioning.
- **VPOL-002**: Breaking changes require a major version increment.
- **VPOL-003**: Backward-compatible changes require a minor version increment.
- **VPOL-004**: Patch updates apply to clarifications and non-functional corrections only.

### Revision history

- **1.0.0** (2026-12-10): Initial publication, promoting `specs/013-prompt-skill-trash` and the Tag
  and Category Undo operations, checked against the shipped behaviour.

---

## 13. Traceability Matrix

### 13.1 Test Groups

| Group     | Existing tests |
| --------- | -------------- |
| T-MGMT    | `tests/integration/test_trash_management.py`: `test_trash_permissions_counts_and_stale_confirmation`, `test_restore_uses_taxonomy_remaining_after_merge_and_delete` |
| T-UNDO    | `tests/integration/test_trash_undo.py`: `test_skill_undo_preserves_files_and_rejects_another_actor`, `test_bulk_undo_is_atomic_for_mixed_selection`, `test_anonymous_undo_is_bound_to_the_issuing_browser`, `test_anonymous_cookie_is_secure_behind_a_tls_proxy` |
| T-VIS     | `tests/integration/test_trash_visibility.py`: `test_trashed_items_are_filtered_before_search_and_counts`, `test_suggestions_and_version_links_hide_trashed_prompts` |
| T-VER     | `tests/test_version_system.py`: `test_version_history_is_hidden_but_retained_in_trash` |
| T-PURGE   | `tests/integration/test_trash_purge.py`: `test_purge_drains_eligible_batches_and_retries_publication`, `test_failed_permanent_delete_rolls_back_audit`, `test_purge_rechecks_the_cycle_after_waiting_for_restore`, `test_purge_normalises_offsets_skips_conflicts_and_prunes_operations`, `test_audit_publication_continues_after_a_short_batch` |
| T-IMPORT  | `tests/integration/test_trash_import.py`: `test_replace_moves_only_active_prompts_and_merge_ignores_trash`; `tests/test_api_endpoints.py`: `test_import_csv_replace_preserves_shares_and_audits_trash`, `test_import_replace_rejects_empty_upload`, `test_import_replace_requires_backup`, `test_import_replace_rolls_back_after_staging_a_prompt`, `test_non_admin_cannot_replace`; `tests/integration/test_skill_prompt_guards.py`: `test_replace_mode_keeps_skills` |
| T-BKP     | `tests/integration/test_trash_backup_roundtrip.py`: `test_backup_excludes_trashed_graph_and_preserves_binary_files`, `test_manual_scheduled_and_pre_restore_backups_share_trash_filter`, `test_failed_backup_filter_keeps_partial_artifact_private`, `test_postgres_legacy_backup_restores_under_new_trash_schema` |
| T-MIG     | `tests/integration/test_trash_migration.py`: `test_upgrade_preserves_existing_items_and_dependents` |
| T-SKILLS  | `tests/integration/test_skills_api_manage.py`, class `TestDelete` |
| T-API     | `tests/test_api_endpoints.py`: `test_bulk_delete_success`, `test_bulk_delete_invalid_selection_is_atomic`, `test_bulk_delete_validation_empty_list`, `…_duplicate_ids`, `…_too_many_ids`, `test_bulk_delete_takes_no_backup` |
| T-UI      | `src/web/static/ts/app/__tests__/trash-undo.test.ts`, `trash-view.test.ts`; `tests/journeys/prompt-address.spec.ts` (Trash with Undo) |
| T-TAXUNDO | `tests/test_tag_category_management.py`: `test_category_undo_update`, `test_tag_undo_delete`, `test_undo_category_delete`, `test_undo_category_merge`, `test_undo_tag_update`, `test_undo_tag_merge`, `test_multiple_undos_sequential`, `test_undo_empty_history_tag`; `tests/test_undo_persistence.py`; `tests/test_undo_service.py` |

### 13.2 Requirements to Tests

| Requirement IDs               | Test groups                | Interfaces                              |
| ----------------------------- | -------------------------- | --------------------------------------- |
| REQ-001, REQ-002              | T-SKILLS, T-API, T-UNDO    | Delete operations                       |
| REQ-003                       | T-VIS, T-VER               | All ordinary read and write operations  |
| REQ-004, REQ-005, REQ-006     | T-UNDO, T-UI               | `POST /api/trash/undo`                  |
| REQ-007, REQ-008, REQ-009     | T-MGMT                     | `GET /api/trash`, restore               |
| REQ-010, REQ-011              | T-MGMT, T-UI               | `DELETE /api/trash/{id}`                |
| REQ-012                       | T-PURGE                    | Scheduled job                           |
| REQ-013, REQ-014              | T-MGMT, T-PURGE, T-SKILLS  | Audit log                               |
| REQ-015, REQ-016              | T-IMPORT                   | `POST /api/import`                      |
| REQ-017                       | T-BKP                      | Backup operations                       |
| REQ-018                       | T-MGMT, T-VIS              | Category and Tag operations             |
| REQ-019                       | none                       | Account deletion                        |
| REQ-020, REQ-021              | T-TAXUNDO                  | `POST /api/*/undo`                      |

---

## 14. Related Specifications / References

- [`SPEC_APP`](SPEC_APP.md), [`SPEC_DATABASE`](SPEC_DATABASE.md) (see section 1.1)
- [`SPEC_TAG_CATEGORY_MANAGEMENT`](SPEC_TAG_CATEGORY_MANAGEMENT.md)
- [`SPEC_AUTHORIZATION`](SPEC_AUTHORIZATION.md), [`SPEC_SEARCH`](SPEC_SEARCH.md),
  [`SPEC_DATA_MODEL_ADDENDUM`](SPEC_DATA_MODEL_ADDENDUM.md)
- [013 prompt and skill trash](../../specs/013-prompt-skill-trash/spec.md) and its
  [HTTP and UI contract](../../specs/013-prompt-skill-trash/contracts/trash.md)

---

## 15. Implementation Notes (Non-normative)

### 15.1 Known Deviations

Checked against the code on 2026-12-10.

| ID     | Shipped behaviour | Differs from |
| ------ | ----------------- | ------------ |
| KD-002 | Undo of a Tag delete, bulk delete, merge or find-and-replace does not relink the Tag to trashed Items; after a merge they keep the target. Undo of a Category delete does not reassign trashed Items when no Active Item carried the Category. | REQ-018, REQ-021 |
| KD-003 | Bulk deleting, without force, a Category carried only by trashed Items fails with a server error and deletes nothing. Single delete and forced bulk delete work. | REQ-018; 013 FR-002 |
| KD-004 | Expired Undo operations are never removed and can still be applied: no job runs the expiry cleanup. Only the 50-entry limit bounds them. | REQ-020; `SPEC_TAG_CATEGORY_MANAGEMENT` REQ-014a |
| KD-005 | No Tag or Category Undo operation is recorded in Anonymous mode, so Undo there always reports that there is nothing to undo. | `SPEC_TAG_CATEGORY_MANAGEMENT` REQ-014 |
| KD-006 | Tag and Category Undo writes no audit event (nor do the changes it reverses). | `SPEC_TAG_CATEGORY_MANAGEMENT` SEC-003 |
| KD-007 | Permanently deleting a user account that has recorded Undo operations fails with a server error. | REQ-019 |
| KD-008 | A restore preview lists a Prompt that is currently in Trash as one to be added; the selective restore then skips it. | REQ-017 |

### 15.2 General

- The Trash view opens from the Settings menu and the mobile drawer (`/?open=trash`) and shows 25
  entries per page.
- The "Moved to Trash" notification stays for a few seconds; Trash remains the way back afterwards.
