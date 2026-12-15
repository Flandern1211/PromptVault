---
id: spec-search
title: Search
version: 1.0.1
date_created: 2026-12-10
last_updated: 2026-12-13
owner: medenor
tags: [search, functional, process, api]
status: published
---

<!-- SPDX-License-Identifier: MPL-2.0 -->

## 1. Introduction

This specification defines how a user finds Items (Prompts and Skills): text matching, relevance
ordering, result snippets, filters, pagination, visibility and the upkeep of the search index. It
promotes feature specification `specs/008-full-text-search` and includes the later changes to it.

Domain terms are those of [`GLOSSARY.md`](../../GLOSSARY.md).

---

## 2. Purpose, Scope, and Out-of-Scope

### 2.1 Purpose

Return the Items a user is looking for, most relevant first, without ever showing an Item the user
may not see and without ever failing because of what the user typed.

### 2.2 In Scope

- Whole-word text search with relevance ranking over title, body and note.
- Quoted phrases, query sanitising and fallback.
- Partial (substring) and case-sensitive matching.
- Match snippets and their safe display.
- Category, Tag, favorite, shared-with-me and item type filters combined with text search.
- Pagination and result counts.
- Visibility of results and exclusion of Items in Trash.
- Upkeep of the search index.

### 2.3 Out of Scope

- Boolean operator syntax (AND, OR, NOT, NEAR), wildcards and field-qualified queries.
- Stemming, spelling correction, synonyms, language-specific tuning, semantic or vector search.
- User-selectable sort options.
- Search of Version history, of Skill files other than `SKILL.md`, and of Items in Trash.
- Name filtering on the Category, Tag, user and session management screens.
- The rules that decide who may read an Item (see `SPEC_AUTHORIZATION.md`) and the Trash lifecycle
  (see `SPEC_TRASH.md`).

### 2.4 Assumptions

- A deployment either has authentication enabled or runs in Anonymous mode.
- A Prompt's searchable body is its text. A Skill's searchable body is the text of its `SKILL.md`.
- Both supported storage engines provide a native full-text index.

---

## 3. Definitions & Terminology

| Term             | Definition                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------- |
| Query            | The text a user submits.                                                                     |
| Searchable text  | The title, body and note of an Item.                                                          |
| Word             | A run of letters and digits. Spaces, punctuation and underscores separate words.              |
| Term             | A word-like token of a Query outside quotes, delimited by spaces.                             |
| Phrase           | The text between a pair of double quotes in a Query.                                          |
| Whole-word search| The default mode: Terms and Phrases are matched against whole words through the index.        |
| Partial search   | An opt-in mode: the whole Query is matched literally, anywhere inside a field.                |
| Fallback         | Literal substring matching used when whole-word search cannot process a Query.                |
| Relevance        | The score that orders whole-word results, weighted by the field that matched.                 |
| Snippet          | A short excerpt of an Item's body with the matched words marked.                              |
| Sentinel         | The neutral markers `[[MATCH]]` and `[[/MATCH]]` that delimit a match inside a Snippet.       |
| Visibility scope | The set of Items a given caller may see.                                                      |

---

## 4. System States & Lifecycle

### 4.1 States

An Item is either **searchable** or **not searchable**. Items outside Trash are searchable; Items in
Trash are not. Visibility to a particular caller is decided at the time of each request.

### 4.2 Events / Triggers

| Event                                              | Effect on search                                        |
| -------------------------------------------------- | ------------------------------------------------------- |
| Item created or imported                           | Searchable                                              |
| Title, body or note changed (edit, Revert, Skill replacement) | New text matches; removed text no longer matches |
| Item moved to Trash                                | Not searchable                                          |
| Trash restore                                      | Searchable again                                        |
| Permanent deletion or Purge                        | Gone from the index                                     |
| Schema upgrade that creates the index              | Existing Items become searchable                        |
| Backup restore                                     | Search reflects the restored data                       |
| Category, Tag, favorite, Share grant or Legacy-public change | Takes effect on the next request (filters and visibility) |

### 4.3 Allowed State Transitions

- searchable → not searchable (move to Trash, Permanent deletion).
- not searchable → searchable (Trash restore).

---

## 5. Functional Requirements

### 5.1 Matching

- **REQ-001 — Searchable fields**  
  Text search **MUST** cover title, body and note, and nothing else. Category names, Tag names,
  Version history and Skill files other than `SKILL.md` are not text-searched.

- **REQ-002 — Whole-word default**  
  By default a Term **MUST** match whole words only, ignoring letter case. A fragment of a word
  (`orchid` for `orchidée`) **MUST NOT** match.

- **REQ-003 — OR semantics**  
  An Item **MUST** be returned when it matches at least one Term or Phrase of the Query. Words such
  as `AND`, `OR`, `NOT` and `NEAR` are ordinary Terms.

- **REQ-004 — Quoted phrases**  
  Text between double quotes **MUST** match only as a contiguous sequence of words in that order,
  within one field. Phrases and Terms combine with OR. An unbalanced quote is ignored and the words
  are treated as Terms. A pair of quotes holding only spaces is ignored.

- **REQ-005 — Sanitising**  
  A Query **MUST** be sanitised before it reaches the search engine, so that no input is interpreted
  as engine syntax. Sanitising **MUST NOT** cause a search for text that an Item contains to miss
  that Item.

- **REQ-006 — Fallback**  
  When nothing usable remains after sanitising (for example a Query made only of operator
  characters), or when the engine fails on the Query, the system **MUST** use Fallback and return a
  normal result. Fallback matches the Query literally in title, body or note, honours case-sensitive
  mode, produces no Snippet, and orders by most recent update. Rows and total **MUST** come from the
  same decision.

- **REQ-007 — Empty Query**  
  An empty or whitespace-only Query **MUST** apply no text criterion (see KD-004).

- **REQ-008 — Partial search**  
  On request, the system **MUST** match the whole Query as one literal substring of title, body or
  note. Quotes and wildcard characters (such as `%` and `_`) are literal. Letter case is ignored
  unless case-sensitive mode is also on. Results have no relevance ordering and no Snippet and are
  ordered by most recent update.

- **REQ-009 — Case-sensitive mode**  
  On request, matching **MUST** also require the same capitalisation:
  - without partial search: the whole-word matches are narrowed to those holding at least one Term or
    Phrase, as whole words and with the same case, in title, body or note. Words of a Phrase may be
    separated by any punctuation or spaces. Relevance ordering is kept;
  - with partial search: the literal substring is compared with its case.

  No Snippet is returned in either case.

### 5.2 Ordering

- **REQ-010 — Relevance ordering**  
  Whole-word results **MUST** be ordered by relevance by default, with a title match weighted above a
  body match, and a body match above a note match. Equal scores **MUST** be ordered by ascending Item
  identifier.

- **REQ-011 — Multiple matched words**  
  Among Items that match in the same field and have text of comparable length, an Item matching more
  of the Query's Terms **MUST** rank above one matching fewer. This is a property of the score, not a
  strict tier: a title match on one word MAY outrank a body match on two (see KD-005).

- **REQ-012 — Update-time ordering**  
  The caller **MAY** turn relevance off. The set of matches is unchanged, results are ordered by last
  update (newest first, never-updated Items last), then by creation time (newest first), and no
  Snippet is returned. Partial search, Fallback and requests without a Query use this ordering.

- **REQ-013 — Order seen by the user**  
  A client **MUST** present results in the order the server selected them, both within a page and
  across pages (see KD-002).

### 5.3 Snippets

- **REQ-014 — Snippet content**  
  In whole-word mode with relevance ordering and without case-sensitive mode, a result whose body
  contains a match **MUST** carry a Snippet: a short excerpt of the body around the match (in the
  order of a few dozen words, with an ellipsis where text is cut), each match wrapped in Sentinels.

- **REQ-015 — No Snippet**  
  The Snippet **MUST** be absent (omitted, not empty or null) when only the title matches, when
  relevance is off, in case-sensitive mode, in partial search and in Fallback. A match in the note
  alone currently yields no Snippet (see KD-003).

- **REQ-016 — Safe display**  
  A Snippet is plain text, not markup. A client **MUST** treat all of it as text and turn only the
  Sentinel pairs into highlighting. Sentinels **MUST NOT** be shown to the user.

### 5.4 Filters and Pagination

- **REQ-017 — Category filter**  
  A single Category name **MAY** be given; only Items in the Category with exactly that name are
  returned.

- **REQ-018 — Tag filter**  
  A single Tag name **MAY** be given; only Items carrying the Tag with exactly that name are
  returned. The search interface does not express "all of these Tags" or "any of these Tags"
  (see KD-007).

- **REQ-019 — Other filters**  
  The system **MUST** support:
  - *favorites*: only Items marked favorite. A non-Admin gets only favorites they own, because the
    favorite flag belongs to the Owner. Admins and Anonymous mode get every favorite;
  - *shared-with-me*: only Items shared with the caller by an explicit Share grant, excluding owned
    and Legacy-public Items (see KD-006);
  - *item type*: all (default), Prompts only, or Skills only.

- **REQ-020 — Combination**  
  Text, filters and Visibility scope **MUST** combine with logical AND. An Item **MUST** appear at
  most once. An unknown Category or Tag name yields an empty result, not an error. Filters work with
  or without a Query.

- **REQ-021 — Pagination**  
  Results **MUST** be paginated with the flat envelope of `specs/005-pagination-lazy-loading`
  (section 7.3). The page size defaults to 50 and is clamped to 100; a size below 1 means 50 and a
  page below 1 means 1. All matching, narrowing, filtering and ordering **MUST** happen before the
  page is cut, so that on unchanged data no Item is repeated or skipped between pages.

- **REQ-022 — Totals**  
  The total **MUST** be computed from the same criteria and the same Fallback decision as the rows.
  A page beyond the end is empty and still reports the true total.

### 5.5 Index

- **REQ-023 — Automatic upkeep**  
  The index **MUST** follow every event of section 4.2 as part of the data change itself, with no
  manual reindex and no reliance on each application write path calling the index.

- **REQ-024 — Upgrade**  
  The upgrade that introduces the index **MUST** index all existing Items. It **MUST** be applied
  before the application serves requests; large libraries may make it take several minutes. If the
  index is missing, search degrades to Fallback instead of failing.

- **REQ-025 — Engine parity**  
  Both supported storage engines **MUST** provide the behavior of sections 5.1 to 5.4. Exact scores
  and snippet boundaries MAY differ (see section 15 for the known differences).

### 5.6 Security Requirements (SEC-\*\*\*)

- **SEC-001 — Visibility scope**  
  Results and totals **MUST** be limited to what the caller may see:
  - Anonymous mode and Admins: every Item;
  - any other signed-in user: Items they own, Items shared with them and Legacy-public Items;
  - Unauthenticated request: no Item.

- **SEC-002 — Trash exclusion**  
  Items in Trash **MUST NOT** appear in any result, Snippet or total, in any mode, for any role.

- **SEC-003 — Credentials**  
  With authentication enabled, a request carrying an invalid or expired credential **MUST** be
  refused (401) rather than treated as an Unauthenticated request. The favorites filter **MUST**
  require a signed-in caller (401); in Anonymous mode it needs none.

- **SEC-004 — Injection**  
  Query and filter values **MUST** be passed to storage as data. No Query may alter the criteria,
  widen the Visibility scope or execute markup in a client.

### 5.7 Non-Functional Requirements (NFR-\*\*\*)

- **NFR-001 — Latency**  
  On 5,000 Items, a single-word search **MUST** answer in under 1 second.

- **NFR-002 — Index benefit**  
  Whole-word search **MUST** be faster than a literal scan of the same data, and for a fixed number
  of matches its cost **MUST** grow clearly more slowly than the size of the library.

- **NFR-003 — No new service**  
  Search **MUST** use the full-text facility of the storage engine and require no external search
  service.

### 5.8 Error-Handling Requirements (ERR-\*\*\*)

- **ERR-001**: No Query text, whatever its content, may produce an error response.
- **ERR-002**: A request parameter of the wrong type or outside its allowed values (for example an
  unknown item type) **MUST** be rejected as invalid input.
- **ERR-003**: A client whose search request fails **MUST** tell the user. In a view with its own
  base filter (Favorites, Shared with me, Skills) it **MUST NOT** show unfiltered Items instead; the
  library view MAY revert to the unfiltered list.

---

## 6. Invariants (INV-\*\*\*)

- **INV-001**: Every returned Item satisfies the Query, every filter and the Visibility scope.
- **INV-002**: The total equals the number of distinct Items that the same request would return over
  all pages, on unchanged data.
- **INV-003**: An Item in Trash is never returned.
- **INV-004**: The index holds nothing that is not derived from the Items, and can be rebuilt from
  them without loss.
- **INV-005**: Searching changes no data.

---

## 7. Interfaces & Data Contracts

### 7.1 Operation

| Field         | Description                                                                          |
| ------------- | ------------------------------------------------------------------------------------ |
| Identifier    | GET /api/prompts/search                                                              |
| Auth Required | no for the request itself; results follow SEC-001. Required for favorites (SEC-003). |
| Description   | Searches and filters Items.                                                          |

### 7.2 Input Schema

| Parameter      | Type    | Default | Meaning                                                        |
| -------------- | ------- | ------- | -------------------------------------------------------------- |
| search         | string  | empty   | The Query                                                      |
| category       | string  | empty   | Category name                                                  |
| tag            | string  | empty   | One Tag name                                                   |
| favorites      | boolean | false   | Only favorites                                                 |
| filter         | string  | none    | `shared-with-me`; any other value is ignored                   |
| item_type      | string  | `all`   | `all`, `prompt` or `skill`                                     |
| partial        | boolean | false   | Partial search                                                 |
| case_sensitive | boolean | false   | Case-sensitive mode                                            |
| ranked         | boolean | true    | `false` orders by update time; ignored where there is no relevance |
| page           | integer | 1       | 1-based page number                                            |
| limit          | integer | 50      | Page size, maximum 100                                         |

### 7.3 Output Schema

```json
{
  "prompts": {
    "42": {
      "id": 42,
      "title": "string",
      "match_context": "… follows the [[MATCH]]python[[/MATCH]] style guide …"
    }
  },
  "page": 1,
  "limit": 50,
  "total_pages": 1,
  "total_count": 1,
  "has_next": false,
  "has_previous": false
}
```

Each entry is the Item summary defined in `SPEC_APP.md`, plus the optional `match_context`.
`total_pages` is 0 when nothing matches. `prompts` is an object keyed by Item identifier. The server
writes its members in result order, but many JSON readers reorder numeric keys, so the member order
is not a reliable carrier of the ranking (KD-002).

### 7.4 Error Model

| Status | Condition                                                                        |
| ------ | -------------------------------------------------------------------------------- |
| 200    | Every accepted request, including no match and Fallback                          |
| 401    | Invalid or expired credential; favorites without sign-in (authentication enabled) |
| 422    | Parameter of the wrong type or value                                             |

### 7.5 Client behavior

- Typing searches after a short pause (300 ms) with no minimum length.
- The library offers one Category and one Tag selection, and two toggles: partial and case-sensitive.
- A result row shows the Snippet, when present, below the Item, with matches highlighted.
- An empty result names the cause and offers a way to clear it.
- A newer request supersedes an older one still in flight.
- Changing any criterion reloads from page 1; further pages are loaded on demand.
- When a search request fails, the library view reverts to the unfiltered list and says so; the
  Favorites, Shared with me and Skills views show a load error instead.

---

## 8. Acceptance Criteria (AC-\*\*\*)

| ID         | Criterion (given / when / then)                                                                                          | Requirement IDs          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| AC-SRC-001 | Given a word in one title and another body, when searched, both are returned and the title match is first.                | REQ-001, REQ-010         |
| AC-SRC-002 | Given Items holding one or both of two words in comparable text, both are returned, the one with both first.              | REQ-003, REQ-011         |
| AC-SRC-003 | A quoted phrase returns only Items holding the words contiguously and in order.                                           | REQ-004                  |
| AC-SRC-004 | Operator-only Queries return normally. `code-review` finds `code review`. Engine failures return Fallback rows and total. | REQ-005, REQ-006, ERR-001 |
| AC-SRC-005 | A word fragment matches only in partial search; `%` and `_` are literal there.                                            | REQ-002, REQ-008         |
| AC-SRC-006 | Case-sensitive mode excludes other capitalisations, with consistent pages and total.                                      | REQ-009, REQ-021, REQ-022 |
| AC-SRC-007 | Turning relevance off keeps the same set, orders by update time and omits Snippets.                                       | REQ-012                  |
| AC-SRC-008 | A body match yields a marked Snippet; a title-only match yields none.                                                     | REQ-014, REQ-015         |
| AC-SRC-009 | Markup inside matched text is shown as text, with only the match highlighted.                                             | REQ-016, SEC-004         |
| AC-SRC-010 | Category, Tag, favorite, shared-with-me and type filters narrow rows and total together, without duplicates.              | REQ-017 to REQ-020       |
| AC-SRC-011 | Consecutive pages are disjoint and complete; the total is the same on every page, including beyond the end.               | REQ-021, REQ-022         |
| AC-SRC-012 | A user sees own, shared and Legacy-public Items only; an Unauthenticated request sees none.                               | SEC-001, SEC-003         |
| AC-SRC-013 | A trashed Item is absent from every mode and total, and stays absent after a Backup restore.                              | SEC-002, REQ-023         |
| AC-SRC-014 | Existing Items are searchable after the upgrade; a replaced body is found by its new text only.                           | REQ-023, REQ-024         |
| AC-SRC-015 | A Skill is found by its title or `SKILL.md` text and not by the text of its other files.                                  | REQ-001, REQ-019         |
| AC-SRC-016 | The user sees results in relevance order.                                                                                 | REQ-013                  |
| AC-SRC-017 | On 5,000 Items, whole-word search meets the latency and index-benefit targets.                                            | NFR-001, NFR-002         |

---

## 9. Test Requirements (TEST-REQ-\*\*\*)

- **TEST-REQ-001**: Matching, ordering, Snippet, Fallback and index requirements **MUST** be tested on
  both storage engines.
- **TEST-REQ-002**: Visibility and Trash exclusion **MUST** be tested for rows and totals.
- **TEST-REQ-003**: Client display **MUST** be tested with hostile content.
- **TEST-REQ-004**: Result order **MUST** be tested as the user sees it.

### 9.1 Existing tests

The engine-parametrized tests run on PostgreSQL only when a PostgreSQL test database is configured.

| Ref  | Test                                                                                                   | Covers                                                  |
| ---- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| T-01 | `tests/test_fts_search.py::TestRankingCorrectness`                                                     | AC-SRC-001, AC-SRC-002                                  |
| T-02 | `tests/test_fts_search.py::TestFallbackSanitizationAndPhrases`                                         | AC-SRC-003, AC-SRC-004, AC-SRC-006                      |
| T-03 | `tests/test_fts_search.py::TestSearchPageConsistency`                                                  | AC-SRC-004, AC-SRC-006, AC-SRC-011                      |
| T-04 | `tests/test_fts_search.py::TestPartialSearch`                                                          | AC-SRC-005, AC-SRC-006                                  |
| T-05 | `tests/test_fts_search.py::TestSortPrecedenceAndPagination`                                            | AC-SRC-007 (set and no Snippet), AC-SRC-011             |
| T-06 | `tests/test_fts_snippet.py::TestMatchContextSnippets`                                                  | AC-SRC-008                                              |
| T-07 | `src/web/static/ts/app/__tests__/list-row.test.ts` (snippet and hostile-value cases)                   | AC-SRC-009                                              |
| T-08 | `src/web/static/ts/app/__tests__/prompt-filters.test.ts`                                               | Client request parameters (section 7.2)                 |
| T-09 | `tests/test_db_repositories.py` (search, filter and count tests)                                       | AC-SRC-010 (Category, Tag any-match, favorite)          |
| T-10 | `tests/test_sharing_repository.py::TestPromptVisibilityScoping`                                        | AC-SRC-010, AC-SRC-012                                  |
| T-11 | `tests/test_sharing_api.py::TestVisibilityScoping::test_search_endpoint_visibility_scoping`            | AC-SRC-012                                              |
| T-12 | `tests/test_prompts_router.py::test_prompt_reads_resume_after_access_token_expires`                    | SEC-003 (expired credential)                            |
| T-13 | `tests/test_api_endpoints.py::TestPaginationSearchPrompts`                                             | AC-SRC-011, REQ-021, SEC-003 (favorites)                |
| T-14 | `tests/test_api_endpoints.py::TestSearchAndFilterEndpoints`                                            | AC-SRC-010, ERR-002                                     |
| T-15 | `tests/test_auth_optional.py` (`test_favorites_filter_without_credentials`)                            | SEC-003 (Anonymous mode)                                |
| T-16 | `tests/integration/test_trash_visibility.py::test_trashed_items_are_filtered_before_search_and_counts` | AC-SRC-013                                              |
| T-17 | `tests/integration/test_trash_backup_roundtrip.py::test_backup_excludes_trashed_graph_and_preserves_binary_files` | AC-SRC-013 (Backup)                          |
| T-18 | `tests/test_fts_migration.py`                                                                          | AC-SRC-014 (backfill)                                   |
| T-19 | `tests/integration/test_skill_search.py::TestSkillSearch`                                              | AC-SRC-010 (type), AC-SRC-014, AC-SRC-015               |
| T-20 | `tests/benchmarks/test_fts_benchmark.py` (embedded engine only)                                        | AC-SRC-017                                              |
| T-21 | `tests/journeys/search-organisation.spec.ts`, `tests/e2e/library-views.spec.ts`                        | Search, filters and empty result in the browser         |
| T-22 | `src/web/static/ts/app/__tests__/prompt-list.load-error.test.ts` (failed filtered search)              | ERR-003                                                 |

### 9.2 Coverage gaps

No existing test was found for: body ranked above note (REQ-010); update-time ordering itself
(REQ-012); an edited or reverted Prompt body in the index (REQ-023); text search finding an Item
again after a Trash restore; a
note-only match; a whitespace-only Query (REQ-007);
favorites combined with shared-with-me, or shared-with-me for an Admin (REQ-019); an unknown item
type (ERR-002); result order as displayed (AC-SRC-016).

---

## 10. Dependencies (Conceptual Only)

- **EXT-001**: A relational storage engine with a native full-text index.
- **EXT-002**: Authentication and authorization (caller identity, role, Share grants).
- **EXT-003**: The Trash lifecycle.

---

## 11. Examples & Edge Cases

NOTE: Examples are illustrative only.

- `code review` returns Items holding either word.
- `"code review"` does not return "review the code".
- `chid` finds "orchidée" only in partial search.
- `*** ()` has nothing usable and is matched literally (Fallback).
- `%` or `...` is accepted by the engine but holds no word: the result is empty, without Fallback.
- `foo_bar` matches the words "foo bar" in sequence.
- Stored text that itself contains `[[MATCH]]` may be highlighted where nothing matched; it is still
  shown as text.
- An Item edited between two page requests may move from one page to another.

---

## 12. Versioning & Change Policy

- **VPOL-001**: The specification follows semantic versioning.
- **VPOL-002**: Breaking changes require a major version increment.
- **VPOL-003**: Backward-compatible changes require a minor version increment.
- **VPOL-004**: Patch updates apply to clarifications and non-functional corrections only.

### Revision history

- **1.0.1** (2026-12-13): Record the fix and regression coverage for KD-001 (#242).
- **1.0.0** (2026-12-10): Initial specification, promoted from `specs/008-full-text-search`.

---

## 13. Traceability Matrix

| Requirement ID | AC IDs                  | Tests (9.1)             |
| -------------- | ----------------------- | ----------------------- |
| REQ-001        | AC-SRC-001, AC-SRC-015  | T-04, T-19              |
| REQ-002        | AC-SRC-005              | T-04                    |
| REQ-003        | AC-SRC-002              | T-01                    |
| REQ-004        | AC-SRC-003              | T-02, T-04              |
| REQ-005        | AC-SRC-004              | T-02                    |
| REQ-006        | AC-SRC-004              | T-02, T-03              |
| REQ-007        | none                    | gap                     |
| REQ-008        | AC-SRC-005              | T-04                    |
| REQ-009        | AC-SRC-006              | T-02, T-03, T-04        |
| REQ-010        | AC-SRC-001              | T-01 (title over body)  |
| REQ-011        | AC-SRC-002              | T-01                    |
| REQ-012        | AC-SRC-007              | T-05 (not the ordering) |
| REQ-013        | AC-SRC-016              | gap                     |
| REQ-014        | AC-SRC-008              | T-06, T-19              |
| REQ-015        | AC-SRC-008              | T-06                    |
| REQ-016        | AC-SRC-009              | T-07                    |
| REQ-017        | AC-SRC-010              | T-09, T-14              |
| REQ-018        | AC-SRC-010              | T-09, T-14              |
| REQ-019        | AC-SRC-010, AC-SRC-015  | T-09, T-10, T-19        |
| REQ-020        | AC-SRC-010              | T-09, T-10              |
| REQ-021        | AC-SRC-011              | T-03, T-05, T-13        |
| REQ-022        | AC-SRC-011              | T-03, T-13              |
| REQ-023        | AC-SRC-013, AC-SRC-014  | T-16, T-17, T-19        |
| REQ-024        | AC-SRC-014              | T-18                    |
| REQ-025        | all                     | engine-parametrized     |
| SEC-001        | AC-SRC-012              | T-10, T-11              |
| SEC-002        | AC-SRC-013              | T-16, T-17              |
| SEC-003        | AC-SRC-012              | T-12, T-13, T-15        |
| SEC-004        | AC-SRC-009              | T-04, T-07              |
| NFR-001, NFR-002 | AC-SRC-017            | T-20                    |
| ERR-001        | AC-SRC-004              | T-02                    |
| ERR-002        | AC-SRC-010              | T-14 (booleans only)    |
| ERR-003        | none                    | T-22                    |

---

## 14. Related Specifications / References

- [`SPEC_APP.md`](SPEC_APP.md): interface overview and Item summary.
- [`SPEC_DATABASE.md`](SPEC_DATABASE.md): REQ-SRCH-001 to REQ-SRCH-012.
- [`SPEC_AUTHORIZATION.md`](SPEC_AUTHORIZATION.md): roles, Share grants and visibility.
- [`SPEC_TRASH.md`](SPEC_TRASH.md): Trash and deletion lifecycle.
- [`SPEC_DATA_MODEL_ADDENDUM.md`](SPEC_DATA_MODEL_ADDENDUM.md): data model additions.
- [008 full-text search](../../specs/008-full-text-search/spec.md), the source of this
  specification, and its [interface contract](../../specs/008-full-text-search/contracts/search-api.md).
- [005 pagination](../../specs/005-pagination-lazy-loading/spec.md),
  [007 prompt sharing](../../specs/007-prompt-sharing/spec.md),
  [011 skill packages](../../specs/011-skill-packages/spec.md),
  [013 trash](../../specs/013-prompt-skill-trash/spec.md).

---

## 15. Implementation Constraints

These describe the shipped engines. They bind an implementation that keeps these engines.

| Aspect       | SQLite                                                        | PostgreSQL                                                             |
| ------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Index        | FTS5 external-content table `prompts_fts` (title, prompt, note) over `prompts` | Stored generated column `prompts.search_vector` with a GIN index |
| Upkeep       | Insert, update and delete triggers that skip trashed rows     | Automatic with the generated column; trashed rows are filtered at query time |
| Tokenizing   | Default `unicode61`: no stemming, **ignores diacritics**      | `simple` configuration: no stemming, **keeps diacritics**              |
| Ranking      | `bm25` with weights title 10, prompt 4, note 1                | `ts_rank` with labels A, B, C and default weights (1.0, 0.4, 0.2)      |
| Snippet      | `snippet` on the body column, 32 tokens, `...`                | `ts_headline` on the body, one fragment of 15 to 35 words              |
| Phrase       | FTS5 string                                                   | Words joined with the followed-by operator                             |

- The upgrade is the schema migration `c3d4e5f6a7b8`; the Trash migration `a61d21ec890f` replaces the
  SQLite triggers. A schema change that rebuilds the `prompts` table on SQLite drops the triggers and
  must recreate them.
- Backups made from SQLite remove trashed rows and then rebuild the index.
- Sanitising treats runs of `" * ^ : ( ) - + ~ | & ! < > @` inside a Term as word boundaries.
  Operators at either end are dropped (`C++` becomes `C`). The words of a split Term must be
  adjacent and in order: `code-review` matches `code review`, not `codereview` or `review code`.
  Separately typed Terms still combine with OR. Quoted Phrases are not cleaned.
- Consequences of the tokenizer difference: on SQLite `orchidee` finds "orchidée", on PostgreSQL it
  does not. In case-sensitive mode accents must match exactly on both. PostgreSQL can index
  `user@example.com` as a single token, so a sequence of its words may not match the address.
- A failed PostgreSQL search statement runs inside a savepoint so that Fallback can still query.
- All index hits are read and ordered in the application before the page is cut, so cost grows with
  the number of matches, including matches the caller cannot see.

---

## 16. Known Deviations

Differences between this specification (or specification 008) and the shipped application, as of
2026-12-10.

| ID     | Deviation                                                                                                                                                                                                                      |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| KD-002 | The browser client reads `prompts` as an object keyed by numeric identifier and so lists results in ascending identifier order, losing relevance and update-time ordering, within and across pages.                              |
| KD-003 | Snippets are taken from the body only. Specification 008 (FR-005), `SPEC_DATABASE` REQ-SRCH-012 and `SPEC_APP` also name the note. Specification 008 also says the title is highlighted for title-only matches; the client does not highlight titles. |
| KD-004 | A whitespace-only Query sent to the interface is matched literally (Items containing those spaces) instead of being ignored. The client treats it as empty unless another criterion is active.                                   |
| KD-005 | Specification 008 FR-003 says all-word matches always rank above partial ones. With field weighting this is not guaranteed.                                                                                                     |
| KD-006 | The favorites filter overrides shared-with-me, and for Admins and Anonymous mode shared-with-me has no effect (every Item is returned).                                                                                        |
| KD-007 | `SPEC_DATABASE` REQ-SRCH-003 now matches this spec: one Tag. The data layer accepts several and matches any of them, but no interface exposes that, and no all-Tags matching exists.                                                |
| KD-009 | Update-time ordering has no unique final tie-break, so Items with identical timestamps are not guaranteed a stable order across pages (REQ-021).                                                                                |
| KD-010 | On PostgreSQL, operator characters inside a Phrase are not removed and can make the engine fail, which leads to Fallback on the raw Query, quotes included. Also, the combined search vector lets a Phrase match across the end of one field and the start of the next (REQ-004). Both come from reading the code and engine behavior, not from a reproduction. |
| KD-011 | No sort option exists, so the "explicit sort wins over relevance" rule of 008 FR-004 does not apply.                                                                                                                            |
