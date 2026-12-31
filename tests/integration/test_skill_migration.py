# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Migration d4e5f6a7b8c9 (skill packages): upgrade, constraints, downgrade guard.

Runs on SQLite always and on PostgreSQL when ``TEST_DATABASE_URL`` (or
``DATABASE_URL``) points at one. The SQLite leg also proves the FTS5 sync
triggers survive both directions (why the migration avoids batch mode).
"""

import os
import tempfile
import uuid

import pytest
import sqlalchemy as sa
from alembic.config import Config
from fixtures.skills.schema_helpers import (
    FEATURE_TABLES,
    SKILL_VERSION_TABLES,
    pre_feature_metadata,
)
from sqlalchemy.exc import IntegrityError

from alembic import command

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

PG_URL = os.environ.get("TEST_DATABASE_URL") or os.environ.get("DATABASE_URL", "")
PG_AVAILABLE = PG_URL.startswith("postgresql")

REV_PRE_FTS = "b2c3d4e5f6a7"
REV_FTS = "c3d4e5f6a7b8"
REV_PRE_SKILLS = "d80fb5792dda"
REV_SKILLS = "d4e5f6a7b8c9"
REV_SKILL_VERSIONS = "a4c1e7d2b9f0"


def _alembic_config(db_url: str) -> Config:
    cfg = Config(os.path.join(REPO_ROOT, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(REPO_ROOT, "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    return cfg


def _insert_user(conn) -> str:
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
    return user_id


def _insert_prompt(engine, title: str, body: str, item_type: str | None = None) -> int:
    with engine.begin() as conn:
        user_id = _insert_user(conn)
        columns = "title, prompt, favorite, user_id, legacy_public"
        values = ":title, :body, false, :user_id, false"
        params = {"title": title, "body": body, "user_id": user_id}
        if item_type is not None:
            columns += ", item_type"
            values += ", :item_type"
            params["item_type"] = item_type
        conn.execute(
            sa.text(f"INSERT INTO prompts ({columns}) VALUES ({values})"), params
        )
        return conn.execute(
            sa.text("SELECT id FROM prompts WHERE title = :title"), {"title": title}
        ).scalar_one()


def _columns(engine, table: str) -> set[str]:
    return {c["name"] for c in sa.inspect(engine).get_columns(table)}


def _sqlite_triggers(engine) -> set[str]:
    with engine.connect() as conn:
        rows = conn.execute(
            sa.text("SELECT name FROM sqlite_master WHERE type = 'trigger'")
        )
        return {row[0] for row in rows}


def _fts_hits(engine, token: str) -> int:
    with engine.connect() as conn:
        return len(
            conn.execute(
                sa.text("SELECT rowid FROM prompts_fts WHERE prompts_fts MATCH :t"),
                {"t": token},
            ).fetchall()
        )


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
    is_sqlite = db_url.startswith("sqlite")
    engine = sa.create_engine(db_url)
    pre_feature_metadata().create_all(bind=engine)
    engine.dispose()

    # Bring the search layer to its real state (FTS5 triggers on SQLite).
    command.stamp(cfg, REV_PRE_FTS)
    command.upgrade(cfg, REV_FTS)
    command.stamp(cfg, REV_PRE_SKILLS)

    engine = sa.create_engine(db_url)
    assert "item_type" not in _columns(engine, "prompts")
    assert not FEATURE_TABLES & set(sa.inspect(engine).get_table_names())
    legacy_id = _insert_prompt(engine, "legacy-prompt", "pre-existing legacy_token")
    engine.dispose()

    # ---- upgrade -------------------------------------------------------
    command.upgrade(cfg, REV_SKILLS)
    engine = sa.create_engine(db_url)
    inspector = sa.inspect(engine)
    assert "item_type" in _columns(engine, "prompts")
    assert FEATURE_TABLES <= set(inspector.get_table_names())
    assert not SKILL_VERSION_TABLES & set(inspector.get_table_names())
    assert any(
        ix["name"] == "idx_prompts_item_type" for ix in inspector.get_indexes("prompts")
    )
    assert _columns(engine, "skill_packages") == {
        "prompt_id",
        "skill_identifier",
        "description",
        "total_bytes",
        "file_count",
        "format_warnings",
        "source_archive_name",
        "files_updated_at",
    }
    assert _columns(engine, "skill_files") == {
        "id",
        "prompt_id",
        "path",
        "path_folded",
        "size",
        "sha256",
        "is_text",
        "content",
    }
    assert any(
        uc["name"] == "uq_skill_files_prompt_path"
        and set(uc["column_names"]) == {"prompt_id", "path_folded"}
        for uc in inspector.get_unique_constraints("skill_files")
    )

    with engine.connect() as conn:
        item_type = conn.execute(
            sa.text("SELECT item_type FROM prompts WHERE id = :i"), {"i": legacy_id}
        ).scalar_one()
    assert item_type == "prompt"  # SC-005: existing rows become prompts

    with pytest.raises(IntegrityError):
        _insert_prompt(engine, "bad-type", "x", item_type="foo")

    if is_sqlite:
        assert {"prompts_fts_ai", "prompts_fts_ad", "prompts_fts_au"} <= (
            _sqlite_triggers(engine)
        )
        _insert_prompt(engine, "after-upgrade", "fresh_upgrade_token")
        assert _fts_hits(engine, "fresh_upgrade_token") == 1  # triggers still sync
        assert _fts_hits(engine, "legacy_token") == 1

    # Skill rows: file uniqueness is case-insensitive via path_folded.
    skill_id = _insert_prompt(engine, "a-skill", "skill body", item_type="skill")
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO skill_files (prompt_id, path, path_folded, size, sha256, "
                "is_text, content) VALUES (:p, 'A.md', 'a.md', 1, :h, true, :c)"
            ),
            {"p": skill_id, "h": "0" * 64, "c": b"x"},
        )
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO skill_files (prompt_id, path, path_folded, size, sha256, "
                "is_text, content) VALUES (:p, 'a.md', 'a.md', 1, :h, true, :c)"
            ),
            {"p": skill_id, "h": "0" * 64, "c": b"y"},
        )
    engine.dispose()

    # ---- downgrade is refused while a skill exists ----------------------
    with pytest.raises(RuntimeError, match="skill"):
        command.downgrade(cfg, REV_PRE_SKILLS)
    engine = sa.create_engine(db_url)
    assert "item_type" in _columns(engine, "prompts")  # nothing was changed
    assert FEATURE_TABLES <= set(sa.inspect(engine).get_table_names())

    with engine.begin() as conn:  # raw connection: no FK cascade PRAGMA on SQLite
        conn.execute(
            sa.text("DELETE FROM skill_files WHERE prompt_id = :i"), {"i": skill_id}
        )
        conn.execute(sa.text("DELETE FROM prompts WHERE id = :i"), {"i": skill_id})
    engine.dispose()

    # ---- downgrade without skills ---------------------------------------
    command.downgrade(cfg, REV_PRE_SKILLS)
    engine = sa.create_engine(db_url)
    assert "item_type" not in _columns(engine, "prompts")
    assert not FEATURE_TABLES & set(sa.inspect(engine).get_table_names())
    assert conn_scalar(engine, "SELECT COUNT(*) FROM prompts") >= 1
    if is_sqlite:
        assert {"prompts_fts_ai", "prompts_fts_ad", "prompts_fts_au"} <= (
            _sqlite_triggers(engine)
        )
        _insert_prompt(engine, "after-downgrade", "fresh_downgrade_token")
        assert _fts_hits(engine, "fresh_downgrade_token") == 1
    engine.dispose()

    # ---- upgrade again is clean ----------------------------------------
    command.upgrade(cfg, "head")
    engine = sa.create_engine(db_url)
    assert "item_type" in _columns(engine, "prompts")
    assert FEATURE_TABLES | SKILL_VERSION_TABLES <= set(
        sa.inspect(engine).get_table_names()
    )
    engine.dispose()


def conn_scalar(engine, sql: str):
    with engine.connect() as conn:
        return conn.execute(sa.text(sql)).scalar_one()


def test_skill_migration_sqlite():
    """Upgrade, constraints, downgrade guard and FTS triggers on SQLite."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        _run(f"sqlite:///{os.path.join(tmp_dir, 'skill_migration.db')}")


@pytest.mark.skipif(not PG_AVAILABLE, reason="no PostgreSQL URL configured")
def test_skill_migration_postgres():
    """Same checks against a throwaway PostgreSQL database.

    The migration leaves tables behind, so they are dropped afterwards to keep
    the other PostgreSQL-backed fixtures (which expect an empty database) valid.
    """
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


# --------------------------------------------------------------------------
# Migration 8d2e4f6a1c3b: widen skill_versions.message to 2000 characters
# --------------------------------------------------------------------------

REV_SKILL_VERSIONS_BACKFILL = "f2a3b4c5d6e7"
REV_SKILL_VERSION_MESSAGE = "8d2e4f6a1c3b"


def _old_message_metadata() -> sa.MetaData:
    """The schema before the widening, with ``message`` still VARCHAR(500)."""
    import src.db.models  # noqa: F401 -- populate Base.metadata
    from src.db.base import Base

    copy = sa.MetaData()
    for table in Base.metadata.sorted_tables:
        table.to_metadata(copy)
    copy.tables["skill_versions"].c.message.type = sa.String(length=500)
    return copy


def _seed_version(engine) -> None:
    """Insert one skill with a version row and a stored version file."""
    user_id = str(uuid.uuid4())
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO users (id, username, email, password_hash, role) "
                "VALUES (:id, :u, :e, 'x', 'user')"
            ),
            {"id": user_id, "u": f"u_{user_id[:8]}", "e": f"{user_id[:8]}@e.com"},
        )
        conn.execute(
            sa.text(
                "INSERT INTO prompts (title, prompt, favorite, user_id, "
                "legacy_public, item_type) "
                "VALUES ('a-skill', 'body', false, :u, false, 'skill')"
            ),
            {"u": user_id},
        )
        conn.execute(
            sa.text(
                "INSERT INTO skill_versions (prompt_id, version_number, "
                "version_id, title, skill_identifier, tags, favorite, "
                "file_count, total_bytes, format_warnings, "
                "source_archive_name, files_updated_at, prompt, author, "
                "message, created_at) VALUES (1, 1, :vid, 'a-skill', "
                "'a-skill', '[]', false, 1, 3, '[]', 'a.zip', "
                "'2026-01-01 00:00:00', 'body', 'writer', 'Import', "
                "'2026-01-01 00:00:00')"
            ),
            {"vid": str(uuid.uuid4())},
        )
        conn.execute(
            sa.text(
                "INSERT INTO skill_version_files (version_id, path, "
                "path_folded, size, sha256, is_text, content) VALUES "
                "(1, 'SKILL.md', 'skill.md', 1, :h, true, :c)"
            ),
            {"h": "0" * 64, "c": b"x"},
        )


def _message_length(engine) -> int | None:
    for column in sa.inspect(engine).get_columns("skill_versions"):
        if column["name"] == "message":
            length = getattr(column["type"], "length", None)
            return int(length) if length is not None else None
    return None


def _run_message_widening(db_url: str, foreign_keys: bool = False) -> None:
    from src.db.config import db_settings

    is_sqlite = db_url.startswith("sqlite")
    cfg = _alembic_config(db_url)
    original = db_settings.DATABASE_URL
    db_settings.DATABASE_URL = db_url
    try:
        engine = sa.create_engine(db_url)
        if foreign_keys:
            _enable_sqlite_foreign_keys(engine)
        _old_message_metadata().create_all(bind=engine)
        _seed_version(engine)
        assert _message_length(engine) == 500  # the pre-revision width
        engine.dispose()

        command.stamp(cfg, REV_SKILL_VERSIONS_BACKFILL)
        command.upgrade(cfg, REV_SKILL_VERSION_MESSAGE)

        engine = sa.create_engine(db_url)
        if foreign_keys:
            _enable_sqlite_foreign_keys(engine)
        try:
            # SQLite does not enforce VARCHAR lengths, so the migration leaves
            # its declared width alone; PostgreSQL gets the wider column.
            assert _message_length(engine) == (500 if is_sqlite else 2000)
            with engine.connect() as conn:
                assert (
                    conn.execute(
                        sa.text("SELECT version_num FROM alembic_version")
                    ).scalar_one()
                    == REV_SKILL_VERSION_MESSAGE
                )
                # The stored snapshot is untouched.
                assert (
                    conn.execute(
                        sa.text("SELECT COUNT(*) FROM skill_version_files")
                    ).scalar_one()
                    == 1
                )
                assert (
                    conn.execute(
                        sa.text("SELECT message FROM skill_versions")
                    ).scalar_one()
                    == "Import"
                )
                conn.execute(
                    sa.text("UPDATE skill_versions SET message = :m"),
                    {"m": "x" * 2000},
                )
                conn.commit()
                assert (
                    conn.execute(
                        sa.text("SELECT LENGTH(message) FROM skill_versions")
                    ).scalar_one()
                    == 2000
                )
        finally:
            engine.dispose()
    finally:
        db_settings.DATABASE_URL = original


def _enable_sqlite_foreign_keys(engine) -> None:
    """Enforce foreign keys on every connection of a SQLite engine."""
    from sqlalchemy import event

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_connection, _record):  # pragma: no cover - helper
        dbapi_connection.execute("PRAGMA foreign_keys=ON")


def test_skill_version_message_widening_sqlite():
    """The SQLite upgrade is a no-op that keeps the snapshot and fits 2000 chars."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        _run_message_widening(f"sqlite:///{os.path.join(tmp_dir, 'message_width.db')}")


def test_skill_version_message_widening_sqlite_with_foreign_keys():
    """With foreign keys enforced the upgrade keeps the version files."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        _run_message_widening(
            f"sqlite:///{os.path.join(tmp_dir, 'message_width_fk.db')}",
            foreign_keys=True,
        )


def test_skill_version_message_widening_sqlite_external_transaction():
    """The upgrade works on a caller-supplied connection inside a transaction.

    The SQLite backup-restore path hands Alembic a connection that is already
    in a transaction (``config.attributes["connection"]``); the migration must
    not need an autocommit block there.
    """
    from src.db.config import db_settings

    with tempfile.TemporaryDirectory() as tmp_dir:
        db_url = f"sqlite:///{os.path.join(tmp_dir, 'message_width_tx.db')}"
        cfg = _alembic_config(db_url)
        original = db_settings.DATABASE_URL
        db_settings.DATABASE_URL = db_url
        try:
            engine = sa.create_engine(db_url)
            _old_message_metadata().create_all(bind=engine)
            _seed_version(engine)
            engine.dispose()
            command.stamp(cfg, REV_SKILL_VERSIONS_BACKFILL)

            engine = sa.create_engine(db_url)
            try:
                with engine.begin() as connection:
                    cfg.attributes["connection"] = connection
                    try:
                        command.upgrade(cfg, REV_SKILL_VERSION_MESSAGE)
                    finally:
                        cfg.attributes.pop("connection", None)
                with engine.connect() as conn:
                    assert (
                        conn.execute(
                            sa.text("SELECT version_num FROM alembic_version")
                        ).scalar_one()
                        == REV_SKILL_VERSION_MESSAGE
                    )
                    assert (
                        conn.execute(
                            sa.text("SELECT COUNT(*) FROM skill_version_files")
                        ).scalar_one()
                        == 1
                    )
            finally:
                engine.dispose()
        finally:
            db_settings.DATABASE_URL = original


@pytest.mark.skipif(not PG_AVAILABLE, reason="no PostgreSQL URL configured")
def test_skill_version_message_widening_postgres():
    """The PostgreSQL column widens to 2000 and keeps data."""
    from src.db.base import Base

    try:
        _run_message_widening(PG_URL)
    finally:
        engine = sa.create_engine(PG_URL)
        try:
            Base.metadata.drop_all(bind=engine)
            with engine.begin() as conn:
                conn.execute(sa.text("DROP TABLE IF EXISTS alembic_version"))
        finally:
            engine.dispose()
