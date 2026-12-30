# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Widen ``skill_versions.message`` to 2000 characters.

Version messages can now be supplied by the user on import, archive
replacement and restore, and edited through
``PATCH /api/skills/{id}/versions/{n}``, with a limit of 2000 characters.
The column was created at 500 characters by a4c1e7d2b9f0; this migration
widens it to 2000. Existing rows keep their messages and nothing is deleted.

Dialects:

- PostgreSQL: ``ALTER COLUMN ... TYPE VARCHAR(2000)``, a metadata-only change
  that keeps every row.
- SQLite: ``batch_alter_table`` rebuilds the table. SQLite's rebuild drops
  the old table, and with foreign keys enabled that implicit delete cascades
  into ``skill_version_files`` and would lose the stored file snapshots. The
  rebuild therefore runs inside an Alembic autocommit block with
  ``pragma foreign_keys`` switched off, and the pragma is switched back on
  afterwards. The child table keeps pointing at ``skill_versions``.

Downgrade narrows the column back to 500 characters and refuses to run while
a longer message exists, because SQLite would keep the text and PostgreSQL
would have to cut it: neither may silently drop a change description.

Revision ID: 8d2e4f6a1c3b
Revises: f2a3b4c5d6e7
Create Date: 2026-12-30

"""

from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "8d2e4f6a1c3b"
down_revision: Union[str, Sequence[str], None] = "f2a3b4c5d6e7"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_TABLE = "skill_versions"
_COLUMN = "message"
_OLD_LENGTH = 500
_NEW_LENGTH = 2000


def _column_length(bind: sa.Connection) -> int | None:
    """Return the declared length of ``skill_versions.message`` if known."""
    inspector = sa.inspect(bind)
    if not inspector.has_table(_TABLE):
        return None
    for column in inspector.get_columns(_TABLE):
        if column["name"] != _COLUMN:
            continue
        length = getattr(column["type"], "length", None)
        return int(length) if length is not None else None
    return None


def _longest_message(bind: sa.Connection) -> int:
    """Return the length of the longest stored message (0 when there is none)."""
    longest = bind.execute(
        sa.text(f"SELECT MAX(LENGTH({_COLUMN})) FROM {_TABLE}")
    ).scalar()
    return int(longest) if longest is not None else 0


def _alter_sqlite(from_length: int, to_length: int) -> None:
    """Rebuild ``skill_versions`` with the new width without losing files."""
    with op.get_context().autocommit_block():
        foreign_keys_were_on = bool(
            op.get_bind().exec_driver_sql("PRAGMA foreign_keys").scalar()
        )
        if foreign_keys_were_on:
            op.execute("PRAGMA foreign_keys=OFF")
        try:
            with op.batch_alter_table(_TABLE) as batch_op:
                batch_op.alter_column(
                    _COLUMN,
                    existing_type=sa.String(length=from_length),
                    type_=sa.String(length=to_length),
                    existing_nullable=True,
                )
        finally:
            if foreign_keys_were_on:
                op.execute("PRAGMA foreign_keys=ON")


def upgrade() -> None:
    """Widen ``skill_versions.message`` from 500 to 2000 characters."""
    bind = op.get_bind()
    current = _column_length(bind)
    if current is None:
        return  # the table does not exist yet; nothing to widen
    if current >= _NEW_LENGTH:
        return  # already widened; nothing to do
    if bind.dialect.name == "sqlite":
        _alter_sqlite(current, _NEW_LENGTH)
    else:
        op.alter_column(
            _TABLE,
            _COLUMN,
            existing_type=sa.String(length=current),
            type_=sa.String(length=_NEW_LENGTH),
            existing_nullable=True,
        )


def downgrade() -> None:
    """Narrow ``skill_versions.message`` back to 500 characters.

    Raises:
        RuntimeError: A stored message is longer than 500 characters and
            would be cut.
    """
    bind = op.get_bind()
    current = _column_length(bind)
    if current is None:
        return
    if current <= _OLD_LENGTH:
        return  # already at the old width; nothing to do
    longest = _longest_message(bind)
    if longest > _OLD_LENGTH:
        raise RuntimeError(
            f"Cannot downgrade: a stored version message is {longest} characters "
            f"long and would be cut to {_OLD_LENGTH}. Shorten it first."
        )
    if bind.dialect.name == "sqlite":
        _alter_sqlite(current, _OLD_LENGTH)
    else:
        op.alter_column(
            _TABLE,
            _COLUMN,
            existing_type=sa.String(length=current),
            type_=sa.String(length=_OLD_LENGTH),
            existing_nullable=True,
        )
