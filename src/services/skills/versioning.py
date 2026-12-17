# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Skill version helpers: semantic version parsing, snapshot rows, limits.

Kept free of the service class so the rules can be unit-tested on their own:

- ``semantic_version`` comes from ``SKILL.md`` frontmatter
  ``metadata.version`` when it is a valid ``MAJOR.MINOR.PATCH`` value,
  otherwise the previous value carries forward (None stays None).
- A snapshot captures the skill's state after a content change.
"""

import re
from datetime import datetime
from typing import Any

_SEMANTIC_VERSION = re.compile(r"^\d+\.\d+\.\d+$")
MAX_SEMANTIC_VERSION_LENGTH = 20
MAX_MESSAGE_LENGTH = 500
ANONYMOUS_AUTHOR = "anonymous"

DEFAULT_MESSAGES = {
    "import": "Import",
    "replace": "Replace files",
    "restore": "Restore version {version_number}",
}


def parse_semantic_version(value: Any) -> str | None:
    """Return ``value`` when it is a valid ``MAJOR.MINOR.PATCH`` string."""
    if not isinstance(value, str):
        return None
    candidate = value.strip()
    if len(candidate) > MAX_SEMANTIC_VERSION_LENGTH:
        return None
    if not _SEMANTIC_VERSION.match(candidate):
        return None
    return candidate


def resolve_semantic_version(metadata_version: Any, previous: str | None) -> str | None:
    """Pick the semantic version for a new snapshot.

    Args:
        metadata_version: The ``metadata.version`` value from the new
            ``SKILL.md`` frontmatter, if any.
        previous: The semantic version of the previous snapshot, if any.

    Returns:
        The valid metadata version, otherwise ``previous`` (never invented).
    """
    parsed = parse_semantic_version(metadata_version)
    return parsed if parsed is not None else previous


def build_message(action: str, custom: str | None = None, **context: Any) -> str:
    """Return the custom message or the default one for ``action``."""
    if custom is not None:
        trimmed = custom.strip()
        if trimmed:
            return trimmed[:MAX_MESSAGE_LENGTH]
    template = DEFAULT_MESSAGES.get(action, action)
    return template.format(**context)[:MAX_MESSAGE_LENGTH]


def author_name(user: Any | None) -> str:
    """Return the username recorded as a snapshot author."""
    username = getattr(user, "username", None) if user is not None else None
    return username or ANONYMOUS_AUTHOR


def snapshot_fields(
    prompt: Any,
    package: Any,
    *,
    files: list[Any],
    semantic_version: str | None,
    author: str,
    message: str,
    created_at: datetime,
) -> dict[str, Any]:
    """Build the ``create_version`` fields for the current skill state.

    Args:
        prompt: The ``prompts`` row (``item_type='skill'``).
        package: Its ``skill_packages`` row.
        files: The files to record; the count and byte total come from them.
        semantic_version: Semantic version to record.
        author: Username recorded on the version.
        message: Change description.
        created_at: Version timestamp.
    """
    tags = [tag.name for tag in (prompt.tags or [])]
    return {
        "title": prompt.title,
        "description": package.description if package else None,
        "skill_identifier": package.skill_identifier if package else "skill",
        "category_id": prompt.category_id,
        "note": prompt.note or "",
        "tags": tags,
        "favorite": bool(prompt.favorite),
        "file_count": len(files),
        "total_bytes": sum(int(f.size) for f in files),
        "format_warnings": list(package.format_warnings) if package else [],
        "source_archive_name": (
            package.source_archive_name if package else "skill.zip"
        ),
        "files_updated_at": (
            package.files_updated_at
            if package is not None and package.files_updated_at is not None
            else created_at
        ),
        "prompt_text": prompt.prompt or "",
        "semantic_version": semantic_version,
        "author": author,
        "message": message,
        "created_at": created_at,
    }
