/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Allow-list for the address a user returns to after signing in
 * (specs/014-library-reading-pane/contracts/routes-and-api.md §2). The same
 * rules live in `src/web/return_path.py`; both are tested against
 * `tests/fixtures/return_paths.json`.
 *
 * Values are matched as received: `URLSearchParams` has already decoded them
 * once and they are never decoded a second time.
 */

const ALLOWED_PATHS = [
  /^\/(favorites|shared|skills)?$/,
  /^\/skills\/[1-9][0-9]{0,17}$/,
  /^\/((favorites|shared)\/)?prompts\/(new|[1-9][0-9]{0,17}(\/edit)?)$/,
];

const HISTORY_ADDRESS =
  /^\/((favorites|shared)\/)?prompts\/[1-9][0-9]{0,17}\?tab=history(&version=[A-Za-z0-9_-]{1,36})?$/;

const LOGIN_PATH = '/auth/login';

export function isSafeReturnPath(raw: string): boolean {
  return ALLOWED_PATHS.some((pattern) => pattern.test(raw)) || HISTORY_ADDRESS.test(raw);
}

/** `raw` when it is a same-site library path, else the library root. */
export function safeReturnPath(raw: string | null): string {
  return raw !== null && isSafeReturnPath(raw) ? raw : '/';
}

/** The `next` value of a query string, passed through the allow-list. */
export function returnPathFromSearch(search: string): string {
  return safeReturnPath(new URLSearchParams(search).get('next'));
}

/**
 * The sign-in address, carrying the current page as `next` when it is a library
 * path worth returning to. `/` needs no parameter: it is the default.
 */
export function loginUrl(pathname?: string): string {
  const { pathname: localPath, search } = window.location;
  const localAddress = localPath + search;
  const target = pathname ?? (isSafeReturnPath(localAddress) ? localAddress : localPath);
  return target !== '/' && isSafeReturnPath(target)
    ? `${LOGIN_PATH}?next=${encodeURIComponent(target)}`
    : LOGIN_PATH;
}
