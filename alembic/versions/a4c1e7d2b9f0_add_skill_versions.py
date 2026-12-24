# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""add_skill_versions

Adds skill version history:

- ``skill_versions``: one immutable snapshot per skill version (metadata and
  the ``SKILL.md`` text), unique per (prompt_id, version_number) and
  (version_id).
- ``skill_version_files``: one row per stored file of a version, content as
  BLOB/BYTEA, unique per (version_id, case-folded path).

Existing skills are not backfilled here: their first content change writes
the current state as version 1 before applying the change (lazy backfill).

The downgrade drops both tables. No existing table is touched.

Revision ID: a4c1e7d2b9f0
Revises: c9d0e1f2a3b4
Create Date: 2026-12-17

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = "a4c1e7d2b9f0"
down_revision: Union[str, Sequence[str], None] = "c9d0e1f2a3b4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _table_exists(conn, table: str) -> bool:
    """Check if a table exists."""
    return table in sa.inspect(conn).get_table_names()


def upgrade() -> None:
    """Upgrade schema."""
    conn = op.get_bind()

    if not _table_exists(conn, "skill_versions"):
        op.create_table(
            "skill_versions",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("prompt_id", sa.Integer(), nullable=False),
            sa.Column("version_number", sa.Integer(), nullable=False),
            sa.Column("version_id", sa.String(36), nullable=False),
            sa.Column("parent_version_number", sa.Integer(), nullable=True),
            sa.Column("semantic_version", sa.String(20), nullable=True),
            sa.Column("title", sa.String(200), nullable=False),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("skill_identifier", sa.String(64), nullable=False),
            sa.Column("category_id", sa.Integer(), nullable=True),
            sa.Column("note", sa.Text(), nullable=True),
            sa.Column(
                "tags",
                sa.JSON(),
                nullable=False,
                server_default=sa.text("'[]'"),
            ),
            sa.Column(
                "favorite", sa.Boolean(), nullable=False, server_default=sa.false()
            ),
            sa.Column("file_count", sa.Integer(), nullable=False),
            sa.Column("total_bytes", sa.BigInteger(), nullable=False),
            sa.Column(
                "format_warnings",
                sa.JSON(),
                nullable=False,
                server_default=sa.text("'[]'"),
            ),
            sa.Column("source_archive_name", sa.String(255), nullable=False),
            sa.Column("files_updated_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("prompt", sa.Text(), nullable=False),
            sa.Column("author", sa.String(100), nullable=False),
            sa.Column("message", sa.String(500), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(
                ["prompt_id"],
                ["prompts.id"],
                name="fk_skill_versions_prompt_id_prompts",
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["category_id"],
                ["categories.id"],
                name="fk_skill_versions_category_id_categories",
                ondelete="SET NULL",
            ),
            sa.UniqueConstraint(
                "prompt_id", "version_number", name="uq_skill_versions_prompt_number"
            ),
            sa.UniqueConstraint("version_id", name="uq_skill_versions_version_id"),
        )
        op.create_index("idx_skill_versions_prompt", "skill_versions", ["prompt_id"])
        op.create_index("idx_skill_versions_created", "skill_versions", ["created_at"])

    if not _table_exists(conn, "skill_version_files"):
        op.create_table(
            "skill_version_files",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
            sa.Column("version_id", sa.Integer(), nullable=False),
            sa.Column("path", sa.String(1024), nullable=False),
            sa.Column("path_folded", sa.String(1024), nullable=False),
            sa.Column("size", sa.BigInteger(), nullable=False),
            sa.Column("sha256", sa.String(64), nullable=False),
            sa.Column(
                "is_text", sa.Boolean(), nullable=False, server_default=sa.false()
            ),
            sa.Column("content", sa.LargeBinary(), nullable=False),
            sa.ForeignKeyConstraint(
                ["version_id"],
                ["skill_versions.id"],
                name="fk_skill_version_files_version_id_skill_versions",
                ondelete="CASCADE",
            ),
            sa.UniqueConstraint(
                "version_id",
                "path_folded",
                name="uq_skill_version_files_version_path",
            ),
        )
        op.create_index(
            "idx_skill_version_files_version", "skill_version_files", ["version_id"]
        )


def downgrade() -> None:
    """Downgrade schema."""
    conn = op.get_bind()

    if _table_exists(conn, "skill_version_files"):
        op.drop_table("skill_version_files")
    if _table_exists(conn, "skill_versions"):
        op.drop_table("skill_versions")
