# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Backfill version 1 for existing skills that predate version history.

Version history shipped on 2026-12-25, after many skills had already been
imported. Those skills have no rows in ``skill_versions`` / ``skill_versions``
files, so the UI shows them as unversioned. This data migration writes their
current state as version 1, matching what ``SkillService._record_snapshot``
would have recorded at import time.

Rules:

- Only ``prompts`` rows with ``item_type = 'skill'`` and *no* existing
  ``skill_versions`` row are touched, so the migration is idempotent and never
  rewrites a skill that already has history.
- Package metadata (description, identifier, warnings, archive name) comes from
  ``skill_packages`` when present; a skill missing its package is still
  backfilled with safe defaults rather than skipped.
- ``semantic_version`` is taken from ``SKILL.md`` frontmatter
  ``metadata.version`` when it is a valid ``MAJOR.MINOR.PATCH`` value.
- ``author`` is the owning user's username, or ``system`` when it has none.
- One malformed skill must not abort the whole upgrade: each skill is written
  inside a savepoint and a failure is logged and skipped.
- Dialect-agnostic: uses reflected SQLAlchemy tables and Python ``uuid4``; no
  PostgreSQL-only syntax. Downgrade is a no-op (the rows are legitimate data).

Revision ID: f2a3b4c5d6e7
Revises: b5e6f7a8c9d0
Create Date: 2026-12-28

"""

import logging
import re
import uuid
from datetime import UTC, datetime
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

try:  # PyYAML is a runtime dependency; guard so a missing import is not fatal.
    import yaml
except Exception:  # pragma: no cover - defensive
    yaml = None  # type: ignore[assignment]

logger = logging.getLogger("alembic.backfill_skill_versions")

# revision identifiers, used by Alembic.
revision: str = "f2a3b4c5d6e7"
down_revision: Union[str, Sequence[str], None] = "b5e6f7a8c9d0"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_SEMANTIC_VERSION = re.compile(r"^\d+\.\d+\.\d+$")
_MAX_SEMANTIC_VERSION_LENGTH = 20
_SKILL_MD = "SKILL.md"
_BACKFILL_MESSAGE = "Initial version (backfill)"
_SYSTEM_AUTHOR = "system"


def _as_list(value: object) -> list:
    """Return ``value`` as a list, whether it came from JSON already or not."""
    if value is None:
        return []
    if isinstance(value, list):
        return value
    if isinstance(value, str):
        import json

        try:
            parsed = json.loads(value)
        except ValueError:
            return []
        return parsed if isinstance(parsed, list) else []
    return []


def _extract_semantic_version(skill_md_text: str) -> str | None:
    """Return ``metadata.version`` from ``SKILL.md`` if it is MAJOR.MINOR.PATCH."""
    if yaml is None:
        return None
    text = skill_md_text.lstrip("\ufeff")
    if not text.startswith("---"):
        return None
    parts = text.split("---", 2)
    if len(parts) < 3:
        return None
    try:
        parsed = yaml.safe_load(parts[1])
    except Exception:
        return None
    if not isinstance(parsed, dict):
        return None
    metadata = parsed.get("metadata")
    if not isinstance(metadata, dict):
        return None
    version = metadata.get("version")
    if not isinstance(version, str):
        return None
    candidate = version.strip()
    if len(candidate) > _MAX_SEMANTIC_VERSION_LENGTH:
        return None
    return candidate if _SEMANTIC_VERSION.match(candidate) else None


def _tag_names(conn: sa.Connection, prompt_id: int) -> list[str]:
    """Return the skill's tag names, tolerating a missing tag junction table."""
    inspector = sa.inspect(conn)
    table_names = set(inspector.get_table_names())
    if not {"prompt_tags", "tags"} <= table_names:
        return []
    tags = sa.table("tags", sa.column("id"), sa.column("name"))
    prompt_tags = sa.table("prompt_tags", sa.column("prompt_id"), sa.column("tag_id"))
    rows = conn.execute(
        sa.select(tags.c.name)
        .select_from(prompt_tags.join(tags, tags.c.id == prompt_tags.c.tag_id))
        .where(prompt_tags.c.prompt_id == prompt_id)
    ).all()
    return [row[0] for row in rows if row[0] is not None]


def _backfill_one(conn: sa.Connection, tables: dict, prompt_row) -> bool:
    """Write version 1 for one skill row. Returns True when a version was added."""
    skill_packages = tables["skill_packages"]
    skill_files = tables["skill_files"]
    skill_versions = tables["skill_versions"]
    skill_version_files = tables["skill_version_files"]
    users = tables["users"]

    prompt_id = prompt_row.id

    package = conn.execute(
        sa.select(
            skill_packages.c.description,
            skill_packages.c.skill_identifier,
            skill_packages.c.format_warnings,
            skill_packages.c.source_archive_name,
            skill_packages.c.files_updated_at,
        ).where(skill_packages.c.prompt_id == prompt_id)
    ).first()

    files = conn.execute(
        sa.select(
            skill_files.c.path,
            skill_files.c.size,
            skill_files.c.sha256,
            skill_files.c.is_text,
            skill_files.c.content,
        ).where(skill_files.c.prompt_id == prompt_id)
    ).all()

    author = _SYSTEM_AUTHOR
    if prompt_row.user_id is not None:
        username = conn.execute(
            sa.select(users.c.username).where(users.c.id == prompt_row.user_id)
        ).scalar()
        if username:
            author = username

    now = datetime.now(UTC)
    files_updated_at = None
    if package is not None and package.files_updated_at is not None:
        files_updated_at = package.files_updated_at
    if files_updated_at is None:
        files_updated_at = (
            getattr(prompt_row, "updated_at", None)
            or getattr(prompt_row, "created_at", None)
            or now
        )

    semantic_version = None
    skill_md = next((f for f in files if f.path == _SKILL_MD), None)
    if skill_md is not None and skill_md.content is not None:
        try:
            skill_md_text = bytes(skill_md.content).decode("utf-8")
        except UnicodeDecodeError:
            skill_md_text = ""
        semantic_version = _extract_semantic_version(skill_md_text)

    total_bytes = sum(int(f.size) for f in files)

    insert_version = skill_versions.insert().values(
        prompt_id=prompt_id,
        version_number=1,
        version_id=str(uuid.uuid4()),
        parent_version_number=None,
        semantic_version=semantic_version,
        title=prompt_row.title,
        description=package.description if package is not None else None,
        skill_identifier=(package.skill_identifier if package is not None else "skill"),
        category_id=prompt_row.category_id,
        note=prompt_row.note or "",
        tags=_tag_names(conn, prompt_id),
        favorite=bool(prompt_row.favorite),
        file_count=len(files),
        total_bytes=total_bytes,
        format_warnings=(
            _as_list(package.format_warnings) if package is not None else []
        ),
        source_archive_name=(
            package.source_archive_name if package is not None else "skill.zip"
        ),
        files_updated_at=files_updated_at,
        prompt=prompt_row.prompt or "",
        author=author,
        message=_BACKFILL_MESSAGE,
        created_at=now,
    )
    version_pk = conn.execute(insert_version).inserted_primary_key[0]

    if files:
        conn.execute(
            skill_version_files.insert(),
            [
                {
                    "version_id": version_pk,
                    "path": f.path,
                    "path_folded": f.path.casefold(),
                    "size": int(f.size),
                    "sha256": f.sha256,
                    "is_text": bool(f.is_text),
                    "content": bytes(f.content) if f.content is not None else b"",
                }
                for f in files
            ],
        )
    return True


def upgrade() -> None:
    """Backfill version 1 for every skill that has no version history yet."""
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    table_names = set(inspector.get_table_names())
    required = {
        "prompts",
        "users",
        "skill_packages",
        "skill_files",
        "skill_versions",
        "skill_version_files",
    }
    missing = required - table_names
    if missing:
        logger.warning(
            "Skipping skill version backfill: missing tables %s", sorted(missing)
        )
        return

    metadata = sa.MetaData()
    metadata.reflect(bind=conn, only=list(required))
    tables = {name: metadata.tables[name] for name in required}

    # Reflection reports SQLite JSON columns as TEXT, which cannot bind a Python
    # list. Force the JSON type there; on PostgreSQL the reflected JSON/JSONB type
    # is kept so the driver serialises lists natively.
    if conn.dialect.name == "sqlite":
        for json_column in ("tags", "format_warnings"):
            if json_column in tables["skill_versions"].c:
                tables["skill_versions"].c[json_column].type = sa.JSON()

    prompts = tables["prompts"]
    skill_versions = tables["skill_versions"]
    prompt_columns = {c.name for c in prompts.columns}
    if "item_type" not in prompt_columns:
        logger.warning("Skipping skill version backfill: prompts.item_type is absent")
        return

    has_version = sa.exists(
        sa.select(1).where(skill_versions.c.prompt_id == prompts.c.id)
    )
    select_columns = [
        prompts.c.id,
        prompts.c.title,
        prompts.c.prompt,
        prompts.c.category_id,
        prompts.c.note,
        prompts.c.favorite,
        prompts.c.user_id,
    ]
    for optional in ("created_at", "updated_at"):
        if optional in prompt_columns:
            select_columns.append(prompts.c[optional])

    skill_rows = conn.execute(
        sa.select(*select_columns).where(prompts.c.item_type == "skill", ~has_version)
    ).all()

    backfilled = 0
    for prompt_row in skill_rows:
        savepoint = conn.begin_nested()
        try:
            if _backfill_one(conn, tables, prompt_row):
                backfilled += 1
            savepoint.commit()
        except Exception:  # noqa: BLE001 - one bad row must not abort upgrade
            savepoint.rollback()
            logger.warning(
                "Skipping skill %s: could not backfill version 1",
                getattr(prompt_row, "id", "<unknown>"),
                exc_info=True,
            )

    if backfilled:
        logger.info("Backfilled version 1 for %s skill(s)", backfilled)


def downgrade() -> None:
    """No-op: the backfilled snapshots are real data and are kept on downgrade."""
