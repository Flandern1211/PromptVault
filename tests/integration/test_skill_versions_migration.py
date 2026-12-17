# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Migration a4c1e7d2b9f0 (skill versions): upgrade, constraints, downgrade.

Runs on SQLite always and on PostgreSQL when ``TEST_DATABASE_URL`` (or
``DATABASE_URL``) points at one. The schema before the revision is built from
a copy of the ORM metadata without the version tables (the chain cannot be
replayed on SQLite because an older migration uses PostgreSQL-only DDL).
"""

import os
import tempfile
import uuid

import pytest
import sqlalchemy as sa
from alembic.config import Config
from fixtures.skills.schema_helpers import (
    SKILL_VERSION_TABLES,
    pre_feature_metadata,
)
from sqlalchemy.exc import IntegrityError

from alembic import command

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PG_URL = os.environ.get("TEST_DATABASE_URL") or os.environ.get("DATABASE_URL", "")
PG_AVAILABLE = PG_URL.startswith("postgresql")
REV_PRE_SKILLS = "d80fb5792dda"
REV_VERSIONS = "a4c1e7d2b9f0"
REV_BEFORE_VERSIONS = "57a329b71e60"


def _alembic_config(db_url: str) -> Config:
    cfg = Config(os.path.join(REPO_ROOT, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(REPO_ROOT, "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    return cfg


def _columns(engine, table: str) -> set[str]:
    return {c["name"] for c in sa.inspect(engine).get_columns(table)}


def _insert_skill(engine) -> int:
    with engine.begin() as conn:
        user_id = str(uuid.uuid4())
        conn.execute(
            sa.text(
                "INSERT INTO users (id, username, email, password_hash, role) "
                "VALUES (:id, :username, :email, 'x', 'user')"
            ),
            {
                "id": user_id,
                "username": f"user_{user_id[:8]}",
                "email": f"{user_id[:8]}@example.com",
            },
        )
        conn.execute(
            sa.text(
                "INSERT INTO prompts (title, prompt, favorite, user_id, "
                "legacy_public, item_type) "
                "VALUES ('a-skill', 'skill body', false, :user_id, false, 'skill')"
            ),
            {"user_id": user_id},
        )
        return conn.execute(
            sa.text("SELECT id FROM prompts WHERE title = 'a-skill'")
        ).scalar_one()


def _insert_version(conn, skill_id: int, number: int, version_uuid: str) -> int:
    conn.execute(
        sa.text(
            "INSERT INTO skill_versions (prompt_id, version_number, version_id, "
            "parent_version_number, semantic_version, title, description, "
            "skill_identifier, category_id, note, tags, favorite, file_count, "
            "total_bytes, format_warnings, source_archive_name, files_updated_at, "
            "prompt, author, message, created_at) VALUES "
            "(:p, :n, :vid, NULL, '1.0.0', 'title', NULL, 'a-skill', NULL, '', "
            "'[]', false, 1, 3, '[]', 'a.zip', '2026-12-17 00:00:00', "
            "'skill body', 'user', 'Import', '2026-12-17 00:00:00')"
        ),
        {"p": skill_id, "n": number, "vid": version_uuid},
    )
    return conn.execute(
        sa.text(
            "SELECT id FROM skill_versions WHERE prompt_id = :p AND version_number = :n"
        ),
        {"p": skill_id, "n": number},
    ).scalar_one()


def _run(db_url: str) -> None:
    # alembic/env.py overrides the Config URL with the db_settings singleton.
    from src.db.config import db_settings

    cfg = _alembic_config(db_url)
    original = db_settings.DATABASE_URL
    db_settings.DATABASE_URL = db_url
    try:
        _run_body(cfg, db_url)
    finally:
        db_settings.DATABASE_URL = original


def _run_body(cfg: Config, db_url: str) -> None:
    engine = sa.create_engine(db_url)
    pre_feature_metadata().create_all(bind=engine)
    engine.dispose()
    command.stamp(cfg, REV_PRE_SKILLS)
    command.upgrade(cfg, REV_BEFORE_VERSIONS)

    engine = sa.create_engine(db_url)
    assert not SKILL_VERSION_TABLES & set(sa.inspect(engine).get_table_names())
    skill_id = _insert_skill(engine)
    engine.dispose()

    # ---- upgrade -------------------------------------------------------
    command.upgrade(cfg, REV_VERSIONS)
    engine = sa.create_engine(db_url)
    inspector = sa.inspect(engine)
    assert SKILL_VERSION_TABLES <= set(inspector.get_table_names())
    assert _columns(engine, "skill_versions") == {
        "id",
        "prompt_id",
        "version_number",
        "version_id",
        "parent_version_number",
        "semantic_version",
        "title",
        "description",
        "skill_identifier",
        "category_id",
        "note",
        "tags",
        "favorite",
        "file_count",
        "total_bytes",
        "format_warnings",
        "source_archive_name",
        "files_updated_at",
        "prompt",
        "author",
        "message",
        "created_at",
    }
    assert _columns(engine, "skill_version_files") == {
        "id",
        "version_id",
        "path",
        "path_folded",
        "size",
        "sha256",
        "is_text",
        "content",
    }
    assert any(
        uc["name"] == "uq_skill_versions_prompt_number"
        and set(uc["column_names"]) == {"prompt_id", "version_number"}
        for uc in inspector.get_unique_constraints("skill_versions")
    )
    assert any(
        uc["name"] == "uq_skill_versions_version_id"
        and set(uc["column_names"]) == {"version_id"}
        for uc in inspector.get_unique_constraints("skill_versions")
    )
    assert any(
        uc["name"] == "uq_skill_version_files_version_path"
        and set(uc["column_names"]) == {"version_id", "path_folded"}
        for uc in inspector.get_unique_constraints("skill_version_files")
    )

    # Existing skills are not backfilled by the migration (lazy backfill).
    assert conn_scalar(engine, "SELECT COUNT(*) FROM skill_versions") == 0

    # Version numbers are unique per skill; file paths are unique per version.
    with engine.begin() as conn:
        version_pk = _insert_version(conn, skill_id, 1, str(uuid.uuid4()))
        conn.execute(
            sa.text(
                "INSERT INTO skill_version_files (version_id, path, path_folded, "
                "size, sha256, is_text, content) "
                "VALUES (:v, 'SKILL.md', 'skill.md', 1, :h, true, :c)"
            ),
            {"v": version_pk, "h": "0" * 64, "c": b"x"},
        )
    with pytest.raises(IntegrityError), engine.begin() as conn:
        _insert_version(conn, skill_id, 1, str(uuid.uuid4()))
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO skill_version_files (version_id, path, path_folded, "
                "size, sha256, is_text, content) "
                "VALUES (:v, 'skill.md', 'skill.md', 1, :h, true, :c)"
            ),
            {"v": version_pk, "h": "0" * 64, "c": b"y"},
        )
    engine.dispose()

    # ---- downgrade ------------------------------------------------------
    command.downgrade(cfg, REV_BEFORE_VERSIONS)
    engine = sa.create_engine(db_url)
    assert not SKILL_VERSION_TABLES & set(sa.inspect(engine).get_table_names())
    # The skill itself and the rest of the skill schema are untouched.
    assert {"skill_packages", "skill_files"} <= set(
        sa.inspect(engine).get_table_names()
    )
    assert conn_scalar(engine, "SELECT COUNT(*) FROM prompts") == 1
    engine.dispose()

    # ---- upgrade again is clean ----------------------------------------
    command.upgrade(cfg, REV_VERSIONS)
    engine = sa.create_engine(db_url)
    assert SKILL_VERSION_TABLES <= set(sa.inspect(engine).get_table_names())
    engine.dispose()


def conn_scalar(engine, sql: str):
    with engine.connect() as conn:
        return conn.execute(sa.text(sql)).scalar_one()


def test_skill_versions_migration_sqlite():
    """Upgrade, constraints and downgrade on SQLite."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        _run(f"sqlite:///{os.path.join(tmp_dir, 'skill_versions_migration.db')}")


@pytest.mark.skipif(not PG_AVAILABLE, reason="no PostgreSQL URL configured")
def test_skill_versions_migration_postgres():
    """Same checks against a throwaway PostgreSQL database."""
    from src.db.base import Base

    try:
        _run(PG_URL)
    finally:
        engine = sa.create_engine(PG_URL)
        try:
            Base.metadata.drop_all(bind=engine)
            with engine.begin() as conn:
                conn.execute(sa.text("DROP TABLE IF EXISTS alembic_version"))
        finally:
            engine.dispose()


def test_revision_chain_has_one_head_and_it_is_the_versions_revision():
    """The new revision extends the previous head, so upgrades pick it up."""
    from alembic.script import ScriptDirectory

    cfg = _alembic_config("sqlite://")
    heads = ScriptDirectory.from_config(cfg).get_heads()
    assert heads == [REV_VERSIONS]
