---
id: spec-authorization
title: Authorization and Visibility
version: 1.0.0
date_created: 2026-12-10
last_updated: 2026-12-10
owner: medenor
tags: [authorization, security, visibility, functional, api]
status: published
---

## 1. Introduction

This specification states, in one place, who may see and who may change what. It is the normative
source for authorization and visibility; other specifications summarize it. Domain terms (Item,
Viewer, Editor, Admin, Owner, Share grant, Permission level, Legacy-public, Anonymous mode,
Unauthenticated request, System user, Trash, Backup restore) are those of
[`GLOSSARY.md`](../../GLOSSARY.md).

---

## 2. Purpose, Scope, and Out-of-Scope

### 2.1 Purpose

Give one testable matrix of access rules, so that an implementation can be rebuilt or reviewed
without combining several documents.

### 2.2 In Scope

- Roles, ownership, share grants, legacy-public visibility and ownerless Items.
- Per-operation rules for Prompts, Skills, Categories, Tags, import/export, Trash, Backups and
  administration.
- Unauthenticated requests, invalid credentials and account states.
- Anonymous mode.
- Which refusals hide the existence of an Item.

### 2.3 Out of Scope

- Sign-in, tokens, sessions, passwords and second factors:
  [SPEC_AUTHENTICATION](SPEC_AUTHENTICATION.md).
- Trash retention, Purge and Undo behaviour beyond who may act: [SPEC_TRASH](SPEC_TRASH.md).
- Search matching and ranking: [SPEC_SEARCH](SPEC_SEARCH.md).
- Taxonomy operation behaviour: [SPEC_TAG_CATEGORY_MANAGEMENT](SPEC_TAG_CATEGORY_MANAGEMENT.md).
- Rate limiting, input validation and network-level protection.

### 2.4 Assumptions

- Authentication is enabled unless a requirement says "Anonymous mode".
- A deployment in Anonymous mode is protected only by its network exposure.

---

## 3. Definitions & Terminology

| Term             | Definition                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------- |
| Signed-in user   | A caller with a valid credential for an account that is allowed to act (REQ-002).                             |
| Invisible Item   | An Item the caller has no Permission level on.                                                                |
| Hidden (refusal) | The answer given for an Item that does not exist. The caller cannot tell the two apart.                       |
| Denied (refusal) | The caller is signed in but their role or Permission level is too low.                                        |
| Data operation   | Any operation on Items, taxonomy, import/export, Trash, Backups or the session cleanup scheduler.             |
| Account operation | Any operation on a user's own account or profile, and every administration operation except the scheduler.   |

---

## 4. System States & Lifecycle

### 4.1 Deployment modes

| Mode          | Meaning                                                                                              |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| Authenticated | Default. Every rule of this specification applies.                                                   |
| Anonymous     | No sign-in. Role checks and visibility scoping do not apply (REQ-031 to REQ-035).                    |

### 4.2 Visibility of a Prompt

| State         | Who can read it                                      | Transitions                                                              |
| ------------- | ---------------------------------------------------- | ------------------------------------------------------------------------ |
| Private       | Owner, Admins, Grantees                              | The state of every newly created Prompt.                                 |
| Legacy-public | The above and every signed-in user                   | MAY become Private, once, by the Owner or an Admin. Never created again. |
| Ownerless     | Admins and Grantees (and everyone if Legacy-public)  | Follows the permanent deletion of the Owner's account.                   |
| In Trash      | Nobody through ordinary operations (REQ-027)         | Returns to its earlier state on Trash restore or Undo.                   |

Share grants move from absent to `read` or `edit`, between those two levels, and back to absent.

---

## 5. Requirements

### 5.1 Callers

- **REQ-001 — Roles**  
  Every account has one role: `viewer`, `editor` or `admin`. The role in force **MUST** be the one
  stored on the account when the request is made, not the one claimed by the credential. The role
  limits taxonomy management and system-wide operations, not work on one's own Items: a Viewer
  **MUST** be able to create, edit, share and delete their own Prompts and to manage their own Skills.

- **REQ-002 — Account state**  
  A deactivated or locked account **MUST NOT** be treated as signed in. An account whose role
  requires a second factor it has not enrolled **MUST** be refused (see SPEC_AUTHENTICATION).

- **REQ-003 — Invalid credentials**  
  On Prompt list, search, detail and copy-with-version, an invalid or expired credential **MUST**
  yield `401` so the client can sign in again. On Prompt version reads and Skill reads it **MUST**
  be treated as no credential (Hidden). Every other protected operation **MUST** answer `401`.

- **REQ-004 — Unauthenticated requests**  
  An Unauthenticated request **MUST** receive: an empty Prompt list and empty search results;
  Hidden for Prompt detail, copy-with-version, version reads and Skill reads, Legacy-public Prompts
  included; and `401` for every other protected operation. The only operations open without a
  credential are registration, sign-in, second-factor sign-in, token refresh, sign-out (which is
  authenticated by the refresh token), password reset, health checks, validation statistics and
  client error reporting.

### 5.2 Prompt visibility and changes

- **REQ-005 — Permission level**  
  The Permission level of a signed-in user on a Prompt **MUST** be the first that applies:
  1. Admin: **owner**.
  2. The user is the Owner: **owner**.
  3. The user holds a Share grant: **read** or **edit**, as granted.
  4. The Prompt is Legacy-public: **read**.
  5. Otherwise: none.

- **REQ-006 — Listing and search scope**  
  Lists and search results **MUST** contain only Items the caller has a Permission level on; Admins
  see all. The "shared with me" filter **MUST** contain only Items with a Share grant naming the
  caller. The favorites filter **MUST** require sign-in and **MUST** match only the caller's own
  Items, except for Admins, for whom it matches every favorite.

- **REQ-007 — Hidden reads**  
  Reading an Invisible Prompt (detail, copy-with-version, version list, version detail, comparison,
  tag suggestion by Prompt identifier) **MUST** be Hidden.

- **REQ-008 — Legacy-public**  
  Legacy-public **MUST** give signed-in users read access only. The Owner or an Admin **MAY** make
  the Prompt private; asking to make a Prompt Legacy-public, or to make a private one private,
  **MUST** be refused (`400`). The change takes effect immediately and creates no Share grant.

- **REQ-009 — Create**  
  Any signed-in user **MUST** be able to create a Prompt. They become its Owner and it is Private.

- **REQ-010 — Edit and Revert**  
  Changing a Prompt's content, Category or Tags, and Reverting it, **MUST** require **edit** or
  **owner**.

- **REQ-011 — Owner-level actions**  
  Moving a Prompt to Trash, toggling its favorite flag and ending its Legacy-public state **MUST**
  require **owner**.

- **REQ-012 — Refusal on writes**  
  Single-item Prompt operations **MUST** be Hidden (`404`) when the Prompt is Invisible, and
  Denied (`403`) when it is visible and the caller's permission level is too low.
  Bulk Tag update and Category assignment **MUST** be Denied for insufficient access.

- **REQ-013 — Bulk delete**  
  Only Admins **MUST** be able to move a selection of Items to Trash in one request. It is all or
  nothing: one invalid identifier **MUST** leave every Item untouched and report the invalid ones.

- **REQ-014 — Share management**  
  Only the Owner or an Admin **MUST** be able to grant, list, change and revoke Share grants. A
  Grantee, at any level, **MUST** be Denied. Revocation takes effect immediately.

- **REQ-015 — Choosing a Grantee**  
  Grants to an unknown or inactive account, to oneself or to the Owner **MUST** fail with one
  identical generic error. Any signed-in user **MUST** be able to search active accounts by prefix;
  the result contains no email address.

- **REQ-016 — Ownerless Items and account changes**  
  An ownerless Item **MUST** be manageable by Admins only; existing Share grants keep their effect.
  Deactivation changes no Share grant. Permanent deletion of an account removes the grants that name
  it as Grantee and keeps the grants it issued.

### 5.3 Skills

- **REQ-017 — Import and read**  
  Any signed-in user **MUST** be able to import a Skill and becomes its Owner. Only the Owner and
  Admins **MUST** be able to read, preview and download it. For anyone else it is Hidden.

- **REQ-018 — Change and delete**  
  Only the Owner **MUST** be able to change a Skill's metadata or favorite flag or replace its
  files; Admins are included in the refusal, which is Hidden. The Owner or an Admin **MUST** be able
  to move it to Trash.

- **REQ-019 — No sharing**  
  Share grants and the Legacy-public flag **MUST NOT** apply to Skills. A Prompt-only operation on a
  Skill **MUST** be Hidden when the Skill is Invisible and refused as `409 ITEM_IS_SKILL` otherwise.
  A Skill operation on a Prompt **MUST** be refused as `409 ITEM_IS_PROMPT` to a caller who can read
  the Prompt and Hidden otherwise. See KD-005.

### 5.4 Categories and Tags

- **REQ-020 — Every role**  
  Any signed-in user **MUST** be able to list Categories and Tags, request Tag suggestions, and
  apply bulk Tag updates to Items they own (Admins: any Item). A bulk update naming one Item the
  caller may not modify **MUST** change nothing.

- **REQ-021 — Management**  
  Every other taxonomy operation, and the management pages, **MUST** require Editor or Admin. An
  Editor's reports of Uncategorized and Untagged Items, and Category assignment to them, **MUST** be
  limited to their own Items. An Undo operation **MUST** be reversible only by the user who made it.

- **REQ-022 — Library-wide taxonomy**  
  Category and Tag names and usage counts are shared by the whole library and are not scoped by
  visibility. Saving an Item **MUST** create the missing Categories and Tags it names, whatever the
  caller's role. Managing taxonomy affects every Item that uses it, including Items the manager
  cannot read.

### 5.5 Import and export

- **REQ-023 — Export and statistics**  
  Any signed-in user **MUST** be able to export Prompts and read import/export statistics. Both
  cover only what the caller can read.

- **REQ-024 — Import**  
  Any signed-in user **MUST** be able to import in append and merge modes; imported Prompts belong
  to them, and merge compares only against what they can read. Replace mode **MUST** require Admin;
  it moves the active Prompts of every Owner to Trash.

### 5.6 Trash

- **REQ-025 — Manage Trash**  
  A signed-in user **MUST** see, restore and permanently delete only their own trashed Items; Admins
  all of them. For anyone else, Grantees included, a trashed Item is Hidden.

- **REQ-026 — Undo a deletion**  
  Only the user who made a Trash operation **MUST** be able to undo it; for anyone else, Admins
  included, it is Hidden. The Undo **MUST** be refused (`409`) if that user may no longer manage
  every Item in it. In Anonymous mode the operation is bound to the browser that made it.

- **REQ-027 — Trashed Items**  
  A trashed Item **MUST** be absent from lists, search, versions, suggestions and counts, and every
  ordinary operation on it **MUST** be Hidden, for Owners and Admins too.

### 5.7 Backups and system operations

- **REQ-028 — Backup information**  
  Any signed-in user **MUST** be able to read the Backup list and statistics, the schedule, the
  encryption settings, the storage providers (without credentials), the monitoring summary and the
  Backup audit log.

- **REQ-029 — Backup management**  
  Creating, verifying, tagging, compressing, deleting and cleaning up Backups, previewing and
  running a Backup restore, and changing the schedule, encryption or providers **MUST** require
  Admin.

- **REQ-030 — Administration**  
  User, session, statistics, second-factor policy and session cleanup scheduler operations, reads
  included, and the administration pages **MUST** require Admin. An Admin cannot deactivate or
  delete their own account.

### 5.8 Anonymous mode

- **REQ-031 — Unmounted operations**  
  Authentication, user and session administration, administration statistics, second-factor policy,
  share management and user search **MUST NOT** exist (`404`). The session cleanup scheduler
  **MUST** remain available, although its path is under the administration prefix.

- **REQ-032 — Open operations**  
  Every remaining Data operation **MUST** be available without a credential and without role checks.
  Every Item is visible and changeable, including Trash and Backups; Share grants and the
  Legacy-public flag have no effect.

- **REQ-033 — Attribution to the System user**  
  The System user **MUST** be the acting user for editing and reverting a Prompt, ending its
  Legacy-public state, toggling its favorite flag, importing Prompts, and importing, editing and
  replacing Skills. See KD-003.

- **REQ-034 — Operations without an acting user**  
  Deleting, bulk delete, Trash, bulk Tag update, Backups, export and the scheduler **MUST** work with
  no acting user; no ownership check applies. Taxonomy changes **SHOULD** still be undoable: see
  KD-004.

- **REQ-035 — Account pages**  
  The profile and administration pages **MUST NOT** be usable without sign-in.

### 5.9 Security Requirements (SEC-\*\*\*)

- **SEC-001 — No disclosure to Unauthenticated requests**  
  No Unauthenticated request may obtain the content, metadata or existence of an Item (REQ-004).

- **SEC-002 — Existence hiding**  
  Reads and single-item Prompt writes **MUST** use Hidden for Invisible Items. Page shells addressed
  to a Prompt **MUST NOT** reveal whether it exists.

- **SEC-003 — Revocation**  
  Ending a session (sign-out, revocation, or eviction by the session limit) **MUST** end access for
  the access tokens issued to it, immediately and on every operation, including server-rendered
  pages. The user's other sessions **MUST** keep working.

### 5.10 Error-Handling Requirements (ERR-\*\*\*)

- **ERR-001**: A missing or invalid credential on a protected operation **MUST** yield `401`.
- **ERR-002**: Denied **MUST** yield `403`.
- **ERR-003**: Hidden **MUST** yield `404`, identical in form to a non-existent Item.
- **ERR-004**: A refused request **MUST** change nothing.

---

## 6. Invariants (INV-\*\*\*)

- **INV-001**: A Prompt has at most one Share grant per Grantee.
- **INV-002**: Legacy-public never gives more than read.
- **INV-003**: No Share grant level allows deleting, sharing, favoriting or changing the visibility
  of a Prompt.
- **INV-004**: Skills are never readable through a Share grant or the Legacy-public flag.
- **INV-005**: A Prompt that has left Legacy-public never returns to it.

---

## 7. Authorization Matrix

`yes` = allowed. `own` = only on the caller's own Items. `401`, `403`, `404`, `409` = the refusal.
`n/a` = the operation does not exist in that mode.

### 7.1 Prompts, by Permission level (signed-in users)

| Operation                                 | none | Legacy-public | read | edit | Owner / Admin |
| ----------------------------------------- | ---- | ------------- | ---- | ---- | ------------- |
| Read detail, copy-with-version, versions  | 404  | yes           | yes  | yes  | yes           |
| Appear in list and search                 | no   | yes           | yes  | yes  | yes           |
| Appear in "shared with me"                | no   | no            | yes  | yes  | with a grant  |
| Edit content, Category, Tags              | 404  | 403           | 403  | yes  | yes           |
| Revert                                    | 404  | 403           | 403  | yes  | yes           |
| Move to Trash                             | 404  | 403           | 403  | 403  | yes           |
| Toggle favorite                           | 404  | 403           | 403  | 403  | yes           |
| End Legacy-public                         | 404  | 403           | 403  | 403  | yes           |
| Bulk Tag update                           | 403  | 403           | 403  | 403  | yes           |
| Grant, list, revoke shares                | 404  | 403           | 403  | 403  | yes           |

### 7.2 Skills

| Operation                                 | Other signed-in user | Owner | Admin (not Owner)      |
| ----------------------------------------- | -------------------- | ----- | ---------------------- |
| Read, preview, download                   | 404                  | yes   | yes                    |
| Edit metadata or favorite, replace files  | 404                  | yes   | 404                    |
| Move to Trash (Skill operation)           | 404                  | yes   | yes                    |
| Move to Trash (Prompt delete operation)   | 404                  | yes   | yes                    |
| Bulk Tag update                           | 403                  | yes   | yes                    |
| Share                                     | 404                  | 409   | 409                    |

### 7.3 By role and caller

| Operation                                              | viewer | editor | admin | Unauthenticated   | Anonymous mode |
| ------------------------------------------------------ | ------ | ------ | ----- | ----------------- | -------------- |
| List and search Prompts and Skills                     | yes (scoped) | yes (scoped) | all | empty        | all |
| Read one Prompt, version or Skill                      | by 7.1, 7.2 | by 7.1, 7.2 | yes | 404 | yes |
| Create Prompt, import Skill                            | yes    | yes    | yes   | 401               | yes            |
| Change an Item                                         | by 7.1, 7.2 | by 7.1, 7.2 | by 7.1, 7.2 | 401 | yes |
| Delete one Item to Trash                               | own    | own    | yes   | 401               | yes            |
| Bulk delete to Trash                                   | 403    | 403    | yes   | 401               | yes            |
| Share management, user search                          | own / yes | own / yes | yes | 401            | n/a (404)      |
| Export, statistics, append and merge import            | yes    | yes    | yes   | 401               | yes            |
| Replace import                                         | 403    | 403    | yes   | 401               | yes            |
| Taxonomy lists, suggestions                            | yes    | yes    | yes   | 401               | yes            |
| Bulk Tag update                                        | own    | own    | yes   | 401               | yes            |
| Other taxonomy management                              | 403    | yes    | yes   | 401               | yes            |
| Uncategorized / Untagged reports and assignment        | 403    | own    | yes   | 401               | yes            |
| Trash list, restore, permanent deletion                | own    | own    | yes   | 401               | yes            |
| Undo a Trash operation                                 | own operation | own operation | own operation | 401 | same browser |
| Backup information                                     | yes    | yes    | yes   | 401               | yes            |
| Backup management and Backup restore                   | 403    | 403    | yes   | 401               | yes            |
| Session cleanup scheduler                              | 403    | 403    | yes   | 401               | yes            |
| User, session, statistics, second-factor administration | 403   | 403    | yes   | 401               | n/a (404)      |

---

## 8. Acceptance Criteria (AC-\*\*\*)

| ID           | Criterion (summary)                                                           | Requirement IDs                   |
| ------------ | ----------------------------------------------------------------------------- | --------------------------------- |
| AC-AUTHZ-001 | A Viewer takes their own Prompt through create, edit, share, delete, restore  | REQ-001, REQ-009 to REQ-011       |
| AC-AUTHZ-002 | Each Permission level allows exactly the operations of 7.1                    | REQ-005, REQ-010 to REQ-012       |
| AC-AUTHZ-003 | Invisible Prompts are Hidden on every read                                    | REQ-007, SEC-002, ERR-003         |
| AC-AUTHZ-004 | Lists, search, filters and exports are scoped to the caller                   | REQ-006, REQ-023                  |
| AC-AUTHZ-005 | Share grants and Legacy-public behave as stated                               | REQ-008, REQ-014 to REQ-016       |
| AC-AUTHZ-006 | Skills follow 7.2 whatever grants or flags exist                              | REQ-017 to REQ-019                |
| AC-AUTHZ-007 | Taxonomy access follows role and ownership                                    | REQ-020 to REQ-022                |
| AC-AUTHZ-008 | Import is attributed to the caller and Replace is Admin only                  | REQ-024                           |
| AC-AUTHZ-009 | Trash is visible and usable only as stated                                    | REQ-025 to REQ-027                |
| AC-AUTHZ-010 | Backup, scheduler and administration access follows role                      | REQ-028 to REQ-030                |
| AC-AUTHZ-011 | Unauthenticated requests obtain nothing outside the public operations         | REQ-004, SEC-001                  |
| AC-AUTHZ-012 | Deactivated, locked and second-factor-pending accounts are refused            | REQ-002, REQ-003                  |
| AC-AUTHZ-013 | Anonymous mode mounts, opens and attributes operations as stated              | REQ-031 to REQ-035                |

---

## 9. Test Requirements (TEST-REQ-\*\*\*)

- **TEST-REQ-001**: Every requirement **MUST** map to an automated test (section 13).
- **TEST-REQ-002**: Every route that serves taxonomy, Backups or administration **MUST** have a
  declared access level that a test checks against the served routes.
- **TEST-REQ-003**: A test **MUST** call every programmatic route without a credential, so that a
  new route cannot be left open unnoticed.
- **TEST-REQ-004**: Refusal tests **MUST** verify that nothing changed.
- **TEST-REQ-005**: A known deviation **MUST** be recorded as an expected failure that turns into a
  test failure once the behaviour is corrected.

---

## 10. Dependencies (Conceptual Only)

- **EXT-001**: Authentication provider that identifies the caller.
- **EXT-002**: Persistent store of accounts, ownership, Share grants and sessions.

---

## 11. Examples & Edge Cases

NOTE: Examples are illustrative.

- A signed-in stranger receives `404` when reading or editing a private Prompt by identifier (REQ-012).
- An `edit` Grantee can change a Prompt's Tags by saving it, but cannot retag it by bulk update.
- A Skill the caller cannot see answers `404` on Skill operations and on the Prompt delete operation.
  Bulk Tag update returns `403` for insufficient access.
- An Admin who deleted another user's Item, and is then demoted, can no longer undo that deletion.
- Making a Legacy-public Prompt private removes it at once from everyone without a grant.
- Import/export and Backup management page shells are served without sign-in. They carry no data;
  the operations behind them apply the rules above.

---

## 12. Known Deviations

The requirements above state the intended rules. The application currently differs as follows.

| ID     | Requirement      | Actual behaviour                                                                                                                                                                                                                                                              |
| ------ | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| KD-003 | REQ-033          | In Anonymous mode a **created Prompt has no Owner** instead of belonging to the System user. Its first Version is authored `anonymous`.                                                                                                                                        |
| KD-004 | REQ-034          | In Anonymous mode, Category and Tag changes record no Undo operation; the taxonomy Undo operations always answer that none is available.                                                                                                                                       |
| KD-005 | REQ-019          | A Grantee who calls a Skill operation on a Prompt they can read receives `404` instead of `409 ITEM_IS_PROMPT`.                                                                                                                                                                |

---

## 13. Traceability Matrix

Test files, all under `tests/`:

| Key | File                                           | Key | File                                            |
| --- | ---------------------------------------------- | --- | ----------------------------------------------- |
| AM  | `integration/test_authorization_matrix.py`     | TX  | `integration/test_taxonomy_access.py`           |
| PA  | `test_prompt_access.py`                        | SK  | `integration/test_skills_auth_modes.py`         |
| SH  | `test_sharing_api.py`                          | SG  | `integration/test_skill_prompt_guards.py`       |
| SR  | `test_sharing_repository.py`                   | TM  | `integration/test_trash_management.py`          |
| PR  | `test_prompts_router.py`                       | TU  | `integration/test_trash_undo.py`                |
| CV  | `integration/test_copy_with_version_access.py` | TV  | `integration/test_trash_visibility.py`          |
| API | `test_api_endpoints.py`                        | ADM | `test_admin_api.py`                             |
| US  | `test_users_api.py`                            | UP  | `test_undo_persistence.py`                      |
| LO  | `unit/web/test_lockout_enforcement_dependencies.py` | TO | `unit/web/test_totp_enforcement_dependencies.py` |
| TC  | `contract/test_totp_endpoints.py`              |     |                                                 |

Every name below starts with `test_` in the file (omitted here).

| Requirement      | Tests                                                                                                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| REQ-001          | AM `viewer_manages_their_own_prompt_through_its_whole_life`, `role_comes_from_the_account_not_from_the_token`; TX `viewer_can_create_an_owned_prompt`                                                              |
| REQ-002          | AM `deactivated_account_is_refused`; LO `active_lock_raises_401_with_locked_challenge`, `locked_user_with_valid_token_gets_401`; TO `non_enrolled_user_in_required_role_gets_403`                                    |
| REQ-003          | PR `prompt_reads_resume_after_access_token_expires`; CV `expired_token_asks_the_client_to_refresh`; AM `stale_credential_on_other_reads_is_unauthenticated`, `deactivated_account_is_refused`                        |
| REQ-004, SEC-001 | AM `unauthenticated_requests_get_nothing_outside_the_public_list`, `legacy_public_is_hidden_from_unauthenticated_detail_reads`, `unauthenticated_listing_omits_legacy_public_prompts`; CV `anonymous_cannot_see_a_private_prompt`, `anonymous_cannot_copy_a_legacy_public_prompt` |
| REQ-005          | PA `admin_gets_owner_level`, `owner_gets_owner_level`, `read_grantee_gets_read_level`, `edit_grantee_gets_edit_level`, `legacy_public_only_gets_read_never_edit`, `no_access_returns_none`; AM `admin_manages_another_users_prompt` |
| REQ-006          | SH `stranger_does_not_see_private_prompt`, `admin_sees_private_prompt`, `shared_with_me_filter_excludes_legacy_public`, `search_endpoint_visibility_scoping`; AM `favorites_filter_is_own_items_unless_admin`; SR `favorite_filter_restricted_to_owned_when_visibility_scoped`; API `favorites_without_auth_still_401_with_pagination_params` |
| REQ-007, SEC-002 | SH `stranger_direct_access_404`; CV `user_without_access_cannot_see_the_prompt`; AM `version_reads_of_an_invisible_prompt_are_not_found`; TX `tag_suggestions_do_not_read_an_invisible_prompt`                       |
| REQ-008, INV-005 | SH `legacy_public_prompt_visible_to_any_authenticated_user`, `owner_can_ungrandfather`, `ungrandfather_hides_prompt_from_others_immediately`, `non_owner_forbidden`, `setting_legacy_public_true_rejected`            |
| REQ-009          | TX `viewer_can_create_an_owned_prompt`, `anonymous_cannot_create_a_prompt`; AM `created_prompt_is_private_to_its_owner_and_admins`                                                                                 |
| REQ-010, INV-002 | SH `edit_grantee_is_author_of_edit_and_revert`; AM `read_level_cannot_change_a_prompt`                                                                                                                             |
| REQ-011, INV-003 | AM `edit_grant_does_not_cover_delete_favorite_sharing_or_bulk_tags`, `read_level_cannot_change_a_prompt`                                                                                                            |
| REQ-012, ERR-002 to ERR-004 | AM `prompt_route_visibility`, `stranger_cannot_revert_and_learns_nothing`; SH `grant_by_non_owner_forbidden`, `list_shares_stranger_gets_404` |
| REQ-013          | AM `bulk_delete_is_for_admins_only`; TU `bulk_undo_is_atomic_for_mixed_selection`                                                                                                                                  |
| REQ-014, INV-001 | SH `list_shares_grantee_forbidden`, `list_shares_edit_grantee_also_forbidden`, `revoke_by_non_owner_forbidden`, `revoke_share_returns_200_and_ends_access`, `regrant_updates_permission_returns_200`                  |
| REQ-015          | SH `grant_failure_cases_share_generic_400`, `all_grant_failures_share_identical_body_shape`; US `unauthenticated_returns_401`, `excludes_inactive_users`, `response_contains_no_email_field`                         |
| REQ-016          | AM `ownerless_prompt_is_for_admins_and_grantees`; SR `cascade_on_grantee_delete`, `granted_by_set_null_on_grantor_delete`, `grantee_deactivation_leaves_share_untouched`                                            |
| REQ-017          | AM `viewer_can_import_and_own_a_skill`; SK `owner_has_full_access`, `non_owner_gets_404_on_every_endpoint`, `unauthenticated_reads_are_404_and_writes_are_401`                                                      |
| REQ-018          | SK `admin_reads_everything_but_cannot_edit_or_replace_others`; SG `admin_cannot_favorite_another_users_skill`                                                                                                       |
| REQ-019, INV-004 | AM `share_grants_and_legacy_public_do_not_open_a_skill`, `grantee_using_a_skill_route_on_a_prompt_is_told_it_is_a_prompt` (KD-005); SG `grant_is_refused`, `other_user_gets_404_everywhere`; SK `prompt_id_on_skill_endpoints_is_409_for_the_owner_and_404_otherwise` |
| REQ-020          | TX `viewer_can_use_the_library_lists`; SG `another_user_cannot_retag_a_skill`, `a_mixed_selection_changes_nothing`, `owner_and_admin_can_retag`                                                                     |
| REQ-021          | TX `every_tag_and_category_route_has_a_declared_access_level`, `viewer_cannot_manage`, `editor_and_admin_can_manage`, `editor_sees_only_own_orphans`, `editor_cannot_recategorize_somebody_elses_prompt`, `management_pages_are_for_editors_and_admins`; UP `user_cannot_pop_other_users_undo_operations` |
| REQ-022          | AM `taxonomy_is_library_wide_and_created_by_any_role`                                                                                                                                                             |
| REQ-023          | AM `export_covers_what_the_caller_can_read`; API `anonymous_is_rejected`, `non_admin_sees_only_own_prompts_and_owns_imports`                                                                                       |
| REQ-024          | API `non_admin_cannot_replace`, `non_admin_sees_only_own_prompts_and_owns_imports`; SG `replace_mode_keeps_skills`                                                                                                 |
| REQ-025          | TM `trash_permissions_counts_and_stale_confirmation`; AM `stranger_cannot_permanently_delete`                                                                                                                      |
| REQ-026          | TU `skill_undo_preserves_files_and_rejects_another_actor`, `anonymous_undo_is_bound_to_the_issuing_browser`; AM `only_the_acting_user_can_undo_a_trash_operation`, `undo_requires_that_the_actor_may_still_manage_the_item` |
| REQ-027          | TV `trashed_items_are_filtered_before_search_and_counts`, `suggestions_and_version_links_hide_trashed_prompts`; AM `a_trashed_prompt_is_gone_for_its_owner_and_for_admins`                                          |
| REQ-028, REQ-029 | AM `every_backup_route_has_a_declared_access_level`, `backup_information_is_readable_by_any_signed_in_user`, `backup_management_is_for_admins_only`                                                                |
| REQ-030          | AM `every_admin_route_is_for_admins_only`; ADM `all_endpoints_require_admin_role`, `editor_cannot_access_admin_endpoints`, `delete_user_self_prevention`; TC `get_policy_requires_admin_role`                        |
| REQ-031          | AM `anonymous_mode_mounts_no_account_routes`                                                                                                                                                                      |
| REQ-032          | AM `anonymous_mode_has_no_visibility_scope`, `anonymous_mode_opens_the_whole_trash`, `anonymous_mode_opens_backup_and_scheduler_routes`; TX `auth_disabled_keeps_management_open`, `auth_disabled_keeps_prompt_creation_open` |
| REQ-033          | AM `anonymous_mode_updates_and_skill_imports_use_the_system_user`, `anonymous_mode_creations_belong_to_the_system_user` (KD-003)                                                                                  |
| REQ-034          | AM `anonymous_mode_has_no_visibility_scope`, `anonymous_mode_opens_the_whole_trash`, `anonymous_mode_can_undo_a_category_change` (KD-004)                                                                          |
| REQ-035          | AM `anonymous_mode_keeps_account_pages_closed`                                                                                                                                                                    |
| SEC-003          | AM `logout_ends_access_for_that_session`, `page_shell_cookie_check_follows_the_session`                                                                                                                                                                       |
| ERR-001          | AM `unauthenticated_requests_get_nothing_outside_the_public_list`                                                                                                                                                 |

---

## 14. Related Specifications / References

- [SPEC_APP](SPEC_APP.md)
- [SPEC_AUTHENTICATION](SPEC_AUTHENTICATION.md)
- [SPEC_DATABASE](SPEC_DATABASE.md)
- [SPEC_TAG_CATEGORY_MANAGEMENT](SPEC_TAG_CATEGORY_MANAGEMENT.md)
- [SPEC_TRASH](SPEC_TRASH.md)
- [SPEC_SEARCH](SPEC_SEARCH.md)
- Feature specifications `specs/007-prompt-sharing`, `specs/011-skill-packages`,
  `specs/013-prompt-skill-trash`

---

## 15. Versioning & Change Policy

- **VPOL-001**: The specification follows semantic versioning.
- **VPOL-002**: A change that widens or narrows who may do something requires a major version
  increment, unless it removes a known deviation.
- **VPOL-003**: A new operation with its access rule requires a minor version increment.
- **VPOL-004**: Clarifications and removal of a known deviation are patch updates.

### Revision history

- **1.0.0** (2026-12-10): Initial specification, verified against the application.
