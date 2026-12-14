<!-- SPDX-License-Identifier: MPL-2.0 -->

# Trash HTTP and UI Contract

These routes are under the existing API prefix. Use the application's error envelope and authentication conventions. "Operation ID" means the one operation ID defined in the [data model](../data-model.md); the Undo action, the Trash list and permanent-delete confirmation all use it.

| Operation | Request | Success | Failure |
| --- | --- | --- | --- |
| Trash a prompt or skill | Existing item DELETE route | Preserve successful status and existing response fields where present. Return the operation ID in the `X-Undo-Operation-Id` response header. `DELETE /api/prompts/{id}` returns 200 `{"success": true}`. The skill DELETE keeps its 204 no-content response, so the header is the only carrier there. | Existing 404 and authorisation responses. |
| Trash a selection | Existing `DELETE /api/prompts/bulk` request and role rules. The selection may mix prompts and skills. | 200 with the existing `BulkDeleteResponse` fields: `success: true`, `deleted_count` equal to the selection size, `failed_count: 0`, `failed_ids: []`, plus `operation_id`. There is no `backup_id`: the move takes no backup (see spec.md Known deviations). The partial-success shape is no longer produced. | 422 with the application error envelope and `invalid_ids` listing the requested IDs that are missing, already in Trash or not deletable by the caller. Nothing changes. |
| List Trash | `GET /api/trash` with bounded pagination | Entries sorted by deletion time and stable ID. The response is `{ items, total, offset, limit }`, with `limit` defaulting to 50 (maximum 100). Each item has `id`, `item_type`, `title`, `trashed_at` (UTC deletion time), `days_remaining`, `version_count` and `operation_id`. Scope to owner, or all items for admins and anonymous-mode callers. | |
| Undo a deletion | `POST /api/trash/undo` with JSON `{"operation_id": "<uuid>"}` | Restore the entire original target set for the initiating actor or, in anonymous mode, the initiating browser session and return `{"restored_ids": [...]}`. | 404 for an unknown or foreign operation. 409 when the batch was invalidated. |
| Restore one item | `POST /api/trash/{id}/restore` | Restore the original item and return its ID and type. | 404 when the entry is no longer in Trash or not visible to the caller. No name-conflict response: titles are not unique. |
| Delete one item permanently | `DELETE /api/trash/{id}` with a JSON body `{"operation_id": "<uuid>"}` | Return 204 after deletion. | 409 for a visible entry that has since been trashed again. |

Require authentication and current authorisation where enabled. In anonymous mode (`AUTH_ENABLED=false`), the only safeguard is network exposure (Principle III). Every `/api/trash` route uses `get_user_or_bypass`, and every caller has administrator-equivalent Trash rights: it lists every entry and may restore or permanently delete any of them. Bind anonymous Undo to an opaque, server-issued same-origin browser-session cookie (HttpOnly, SameSite=Lax, Secure on HTTPS). The operation ID alone grants no access. Return 404 for absent or inaccessible resources, including active routes targeting trashed items. Use a conflict response when the caller can see the resource but its current state prevents the action, such as a permanent-delete confirmation from an earlier deletion cycle. Treat an invalidated batch as one failed Undo.

## Frontend

After a successful delete, refresh active views and show one localised Undo action. Single deletes read the operation ID from the `X-Undo-Operation-Id` header through a header-returning DELETE helper in `src/web/static/ts/utils/api.ts`, since `apiDelete` returns only the parsed body. `src/web/static/ts/app/bulk-actions.ts` and `BulkDeleteResponse` in `src/web/static/ts/types/api/responses.ts` drop the partial-failure branch, read `operation_id`, and show a localised error for a 422 that leaves the selection unchanged.

Trash exposes Restore and Delete permanently with keyboard-operable controls and an accessible confirmation dialog. Show the version count and irreversibility before invoking permanent deletion. Refresh stale rows on conflicts and require a new confirmation after a deletion-cycle mismatch and show a useful message when a concurrent action removed the entry.
