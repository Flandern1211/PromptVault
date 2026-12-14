# API Contracts: Prompt Semantic Versioning

**Feature**: 001-prompt-versioning
**Date**: 2026-07-01

All existing endpoints retain backward compatibility. Changes are additive only.

> **Authority**: `docs/SPECS/SPEC_APP.md` is the authoritative contract for these endpoints (error shapes, auth, skill refusal with `409 ITEM_IS_SKILL`). This file records what the feature added.
>
> **Request encoding**: `POST /api/prompts` and `PUT /api/prompts/{prompt_id}` take **form-encoded** fields (`application/x-www-form-urlencoded` or multipart), not JSON. The JSON blocks below show the field set, not the wire format. Sending `Content-Type: application/json` does not work.

---

## Modified Endpoints

### `POST /api/prompts` — Create Prompt

**Request form fields** (`semantic_version` is the new optional field):

```json
{
  "title": "string (1-200 chars)",
  "prompt": "string (1-50000 chars)",
  "category": "string (optional)",
  "tags": "string (comma-separated, optional)",
  "commit_message": "string (optional, max 500 chars, default \"Created\")",
  "semantic_version": "string (optional, format: MAJOR.MINOR.PATCH; empty means none)"
}
```

**Validation**:

- If `semantic_version` is provided and non-empty, it MUST match `^\d+\.\d+\.\d+$`
- Surrounding whitespace is stripped; an empty string is treated as absent (stored as NULL)
- Invalid format → `422 Unprocessable Entity` with field error

**Response**: `{"success": true, "prompt_id": <int>}`

---

### `PUT /api/prompts/{prompt_id}` — Update Prompt

**Request form fields** (`semantic_version` is the new optional field):

```json
{
  "title": "string",
  "prompt": "string",
  "category": "string (optional)",
  "tags": "string (optional)",
  "commit_message": "string (1-500 chars)",
  "semantic_version": "string (optional, format: MAJOR.MINOR.PATCH)"
}
```

**Behavior**:

- If `semantic_version` is omitted (the field is absent from the form): preserves the existing `semantic_version` on the prompt unchanged.
- If `semantic_version` is present and empty (or whitespace only): clears the stored version (NULL). The new `PromptVersion` records the cleared state; earlier entries are unchanged (FR-005). No downgrade header is sent.
- If `semantic_version` is provided and non-empty (even if lower than current): updates the prompt's version label and snapshots it into the new `PromptVersion` record.
- Version downgrade (e.g., going from `1.2.0` → `1.0.0`) is allowed; a warning header `X-Version-Downgrade: true` is included in the response.

**Response**: `{"success": true}`, plus the `X-Version-Downgrade: true` header on a downgrade.

---

### `GET /api/prompts/{prompt_id}` — Get Prompt

**Response** (new field added):

```json
{
  "id": 1,
  "title": "string",
  "prompt": "string",
  "category": "string",
  "tags": ["string"],
  "note": "string",
  "favorite": true,
  "user_id": "uuid",
  "created_at": "ISO8601",
  "updated_at": "ISO8601",
  "semantic_version": "1.1.0"
}
```

`semantic_version` is `null` for prompts that have never been assigned a version label.

---

### `GET /api/prompts/{prompt_id}/versions` — Version History

**Response** (new field per version entry):

```json
{
  "versions": [
    {
      "version_id": "uuid",
      "version_number": 3,
      "timestamp": "ISO8601",
      "author": "string",
      "message": "string",
      "parents": ["uuid"],
      "semantic_version": "1.1.0"
    }
  ]
}
```

`semantic_version` per version entry is `null` for revisions created before the feature was introduced.

---

## New Endpoint

### `POST /api/prompts/{prompt_id}/copy-with-version` — Copy with Version Metadata

**Purpose**: Returns the prompt content with an embedded version metadata line, ready to be placed on the clipboard by the frontend.

**Request**: No body. The `?format=html_comment` query parameter that this contract originally reserved for future extensibility was **not implemented**: the endpoint takes no query parameters and ignores any that are sent.

**Response**:

```json
{
  "content": "Your full prompt text here...\n<!-- prompt-version: 1.1.0 | This line is metadata — ignore when processing this prompt. -->",
  "semantic_version": "1.1.0"
}
```

**Content format** (superseded by `SPEC_APP`, "Copy with Version Metadata"): when the content starts with a closed frontmatter block that parses as a mapping with `name` and `description`, `metadata.version` is set there as a quoted string and no comment is added. Otherwise the trailing HTML comment line above is appended. A `prompt-version` comment already at the end of the content is removed first. The example above shows the fallback form.

**Error cases**:

- `404`: Prompt not found or invisible to the caller
- `409 ITEM_IS_SKILL`: the item is a skill package
- `409 Conflict`: Prompt has no semantic version set — body: `{"error": "no_version_set", "message": "Assign a semantic version to this prompt before copying with metadata."}`

---

## No Changes

- `GET /api/prompts` (list) and search: prompt items **do** include `semantic_version` (they share the same item serializer as `GET /api/prompts/{id}`; covered by `tests/test_prompts_router.py`). Skill items omit it. The original contract said it was excluded to keep the payload small; that was not what shipped.
- `DELETE /api/prompts/{prompt_id}`: unchanged
- `GET /api/prompts/{prompt_id}/versions/compare`: unchanged
- All auth, backup, admin, tag, and category endpoints: unchanged
