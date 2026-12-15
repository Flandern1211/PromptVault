# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Allow-list for the address a user returns to after signing in.

Only a library view or an item address on this site is accepted, so the
``next`` parameter can never send a user to another host, a protocol-relative
path or a page outside the library
(specs/014-library-reading-pane/contracts/routes-and-api.md §2). The same rules
live in ``static/ts/utils/return-path.ts`` and both are tested against
``tests/fixtures/return_paths.json``.

Values are matched as received: the query parser has already URL-decoded them
once and they are never decoded a second time.
"""

import re

# ``[0-9]`` rather than ``\d`` so only ASCII digits match, and ``fullmatch``
# rather than ``$`` so a trailing newline is rejected.
_ALLOWED_PATHS = (
    re.compile(r"/(favorites|shared|skills)?"),
    re.compile(r"/skills/[1-9][0-9]{0,17}"),
    re.compile(r"/((favorites|shared)/)?prompts/(new|[1-9][0-9]{0,17}(/edit)?)"),
    re.compile(
        r"/((favorites|shared)/)?prompts/[1-9][0-9]{0,17}"
        r"\?tab=history(&version=[A-Za-z0-9_-]{1,36})?"
    ),
)


def is_safe_return_path(raw: str) -> bool:
    """Return True when ``raw`` is a same-site library path.

    Args:
        raw: Candidate path, already URL-decoded once.

    Returns:
        bool: True only for a full match of an allowed library or prompt path.
    """
    return any(pattern.fullmatch(raw) for pattern in _ALLOWED_PATHS)


def return_path_or_root(raw: str | None) -> str:
    """Return ``raw`` when it is allowed, else the library root.

    Args:
        raw: Candidate path from the ``next`` parameter, or None.

    Returns:
        str: ``raw`` or ``"/"``.
    """
    if raw is not None and is_safe_return_path(raw):
        return raw
    return "/"
