# Contract: Page routes

**Feature**: 012-app-shell-navigation

These are HTML routes, not JSON APIs. No `/api` endpoint is added or changed: the views reuse `GET /api/prompts` with the filters the client already sends (`favorites=true`, `filter=shared-with-me`, `item_type=skill`).

## New routes

All three are `GET`, return `text/html`, and use the same handler as `GET /` with a different `library_view`.

| Route | `library_view` | Fallback document title (English, localised on load) | Notes |
|---|---|---|---|
| `GET /favorites` | `favorites` | `PromptVault - Favorites` | |
| `GET /shared` | `shared` | `PromptVault - Shared with me` | Anonymous mode (`AUTH_ENABLED=false`): `302` to `/`. |
| `GET /skills` | `skills` | `PromptVault - Skills` | |

Existing `GET /` becomes `library_view = library`, title `PromptVault - Library` (was `PromptVault - Home`).

### Behaviour (identical to `GET /` today)

| Condition | Response |
|---|---|
| `AUTH_ENABLED=false` | `200`, renders the page. |
| Auth enabled, valid access-token cookie | `200`, renders the page. The client-side `/api/auth/me` check still runs. |
| Auth enabled, no or invalid cookie | `302` to `/auth/login` (with `?next=<path>` for an allowed return path other than `/`, added by 014), `Cache-Control: no-store, no-cache, must-revalidate, max-age=0`, `Pragma: no-cache`, `Expires: 0`, and the stale `access_token` cookie is deleted. |

No prompt, category or tag data is rendered for a request that is redirected.

### Template context added

`library_view` plus the keys from `shell_context()` (`view`, `section`, `item`, `is_admin_page`, `auth_enabled`), and `selected_ref` (014), in addition to the existing `prompts`, `categories`, `tags`.

## Unchanged routes that now render the shell

| Route | `shell_section` | `shell_item` |
|---|---|---|
| `/organize` | `settings` | `organize` |
| `/import-export` | `settings` | `import-export` |
| `/backup-management` | `settings` | `backups` |
| `/auth/profile` | `settings` | `profile` |
| `/admin/users` | `admin` | `admin-users` |
| `/admin/sessions` | `admin` | `admin-sessions` |

`/profile` is an alias of `/auth/profile` with the same shell context.

Access rules do not change (profile requires a signed-in user; admin pages require the admin role).

## Routes that do not render the shell

`/auth/login`, `/auth/register`, `/auth/forgot-password`, `/auth/reset-password` keep their minimal frame (spec clarification, FR-001). Their "Back to login" style links are not "Back to main menu" links and stay. Their mobile drawer still renders a "Back to Main" button (`nav.backToMain`, going to `/`), which looks like a leftover (spec.md Known deviations).

## Contract tests (`tests/integration/`)

1. Each of `/`, `/favorites`, `/shared`, `/skills`, authenticated: `200`, exactly one `aria-current="page"` on the matching primary link, `data-library-view` equals the expected value.
2. Signed-out, auth enabled: each view returns `302` to `/auth/login` with the no-store headers and no prompt data in the body.
3. Anonymous mode: `/favorites` and `/skills` return `200`; `/shared` returns `302` to `/`; no Shared with me, Profile or Log out item is rendered.
4. Every signed-in page in the table above: one `header[role=banner]`, the labelled `nav` landmarks, no `nav.backToMain`.
