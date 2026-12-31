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
REV_BEFORE_VERSIONS = "c9d0e1f2a3b4"
REV_MAIN_USERNAME_UNIQUENESS = "a839e7bb46ac"
REV_MERGED_HEAD = "b5e6f7a8c9d0"
REV_SKILL_VERSIONS_BACKFILL = "f2a3b4c5d6e7"
REV_SKILL_VERSION_MESSAGE = "8d2e4f6a1c3b"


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


def test_revision_chain_has_one_merged_head() -> None:
    """Production and main migrations join at one deployable head."""
    from alembic.script import ScriptDirectory

    cfg = _alembic_config("sqlite://")
    scripts = ScriptDirectory.from_config(cfg)
    assert scripts.get_heads() == [REV_SKILL_VERSION_MESSAGE]

    merge = scripts.get_revision(REV_MERGED_HEAD)
    assert set(merge.down_revision) == {REV_VERSIONS, REV_MAIN_USERNAME_UNIQUENESS}


def test_production_revision_has_upgrade_path_to_merged_head() -> None:
    """The live production revision can reach the single head without a fork."""
    from alembic.script import ScriptDirectory

    cfg = _alembic_config("sqlite://")
    scripts = ScriptDirectory.from_config(cfg)
    pending = [REV_SKILL_VERSION_MESSAGE]
    revision_ids: set[str] = set()
    while pending:
        revision_id = pending.pop()
        if revision_id in revision_ids:
            continue
        revision_ids.add(revision_id)
        down_revision = scripts.get_revision(revision_id).down_revision
        if isinstance(down_revision, str):
            pending.append(down_revision)
        elif down_revision:
            pending.extend(down_revision)

    assert REV_VERSIONS in revision_ids
    assert REV_MAIN_USERNAME_UNIQUENESS in revision_ids
    assert REV_MERGED_HEAD in revision_ids
    assert REV_SKILL_VERSIONS_BACKFILL in revision_ids
    assert REV_SKILL_VERSION_MESSAGE in revision_ids


def test_production_revision_upgrades_to_merged_head_sqlite(tmp_path) -> None:
    """Replay the main-side migrations from a production-shaped SQLite schema."""
    from src.db.base import Base
    from src.db.config import db_settings

    db_url = f"sqlite:///{tmp_path / 'production_upgrade.db'}"
    original_url = db_settings.DATABASE_URL
    db_settings.DATABASE_URL = db_url
    cfg = _alembic_config(db_url)
    engine = sa.create_engine(db_url)
    try:
        Base.metadata.create_all(bind=engine)
        with engine.begin() as connection:
            for table in (
                "endpoint_collection",
                "endpoint_histograms",
                "endpoint_minutes",
            ):
                connection.exec_driver_sql(f"DROP TABLE IF EXISTS {table}")
            connection.exec_driver_sql("DROP INDEX IF EXISTS uq_users_username_lower")
            connection.exec_driver_sql(
                "ALTER TABLE users DROP COLUMN must_change_password"
            )
            connection.exec_driver_sql("ALTER TABLE users DROP COLUMN totp_reset_at")

        command.stamp(cfg, REV_VERSIONS)
        command.upgrade(cfg, "head")

        with engine.connect() as connection:
            assert (
                connection.exec_driver_sql(
                    "SELECT version_num FROM alembic_version"
                ).scalar_one()
                == REV_SKILL_VERSION_MESSAGE
            )
        inspector = sa.inspect(engine)
        assert {"must_change_password", "totp_reset_at"} <= {
            column["name"] for column in inspector.get_columns("users")
        }
        assert {
            "endpoint_collection",
            "endpoint_histograms",
            "endpoint_minutes",
        } <= set(inspector.get_table_names())
        with engine.connect() as connection:
            index_names = {
                row[1]
                for row in connection.exec_driver_sql("PRAGMA index_list('users')")
            }
            index_sql = connection.exec_driver_sql(
                "SELECT sql FROM sqlite_master "
                "WHERE type = 'index' AND name = 'uq_users_username_lower'"
            ).scalar_one()
        assert "uq_users_username_lower" in index_names
        assert "lower(username)" in index_sql.lower()
    finally:
        engine.dispose()
        db_settings.DATABASE_URL = original_url
