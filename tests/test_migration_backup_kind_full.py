# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Migration test for ``c7d8e9f0a1b2``: scheduled backups become ``full``.

Scheduled backups used to store the schedule frequency in
``backups.backup_kind``. The migration rewrites those rows to ``full`` and
leaves every other row alone. Runs on SQLite always, and on PostgreSQL only
when DATABASE_URL points at Postgres.
"""

import os
import tempfile

import pytest
import sqlalchemy as sa
from alembic.config import Config

from alembic import command

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

PG_DATABASE_URL = os.environ.get("DATABASE_URL", "")
PG_AVAILABLE = PG_DATABASE_URL.startswith("postgresql")

PRE_MIGRATION_REVISION = "c9d0e1f2a3b4"  # add_user_deletion_requested_at (just before)
TARGET_REVISION = "c7d8e9f0a1b2"  # backup_kind_full


def _alembic_config(db_url: str) -> Config:
    cfg = Config(os.path.join(REPO_ROOT, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(REPO_ROOT, "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    return cfg


def _kinds(engine) -> dict[str, str]:
    with engine.connect() as conn:
        rows = conn.execute(sa.text("SELECT id, backup_kind FROM backups"))
        return {row[0]: row[1] for row in rows}


def _run(db_url: str) -> None:
    # alembic/env.py reads the db_settings singleton, not the Config URL.
    from src.db.config import db_settings

    cfg = _alembic_config(db_url)
    original_url = db_settings.DATABASE_URL
    db_settings.DATABASE_URL = db_url
    try:
        _run_body(cfg, db_url)
    finally:
        db_settings.DATABASE_URL = original_url


def _run_body(cfg: Config, db_url: str) -> None:
    import src.db.models  # noqa: F401 -- populate Base.metadata
    from src.db.base import Base

    # Build the schema through ORM metadata and stamp, as the sibling
    # migration tests do: an older migration uses Postgres-only DDL.
    engine = sa.create_engine(db_url)
    Base.metadata.create_all(bind=engine)
    command.stamp(cfg, PRE_MIGRATION_REVISION)

    seeded = {
        "b-daily": "daily",
        "b-weekly": "weekly",
        "b-monthly": "monthly",
        "b-full": "full",
        "b-incremental": "incremental",
    }
    with engine.begin() as conn:
        for backup_id, kind in seeded.items():
            conn.execute(
                sa.text(
                    "INSERT INTO backups (id, backup_type, filename, storage_path, "
                    "backup_kind, is_encrypted) VALUES "
                    "(:id, 'sqlite_copy', :id, :id, :kind, :encrypted)"
                ),
                {"id": backup_id, "kind": kind, "encrypted": False},
            )

    command.upgrade(cfg, TARGET_REVISION)
    assert _kinds(engine) == {
        "b-daily": "full",
        "b-weekly": "full",
        "b-monthly": "full",
        "b-full": "full",
        "b-incremental": "incremental",
    }

    # The downgrade cannot recover the frequency; it leaves the rows alone.
    command.downgrade(cfg, PRE_MIGRATION_REVISION)
    assert _kinds(engine)["b-daily"] == "full"
    command.upgrade(cfg, TARGET_REVISION)
    engine.dispose()


def test_backup_kind_full_migration_sqlite():
    with tempfile.TemporaryDirectory() as tmp_dir:
        _run(f"sqlite:///{os.path.join(tmp_dir, 'migration_test.db')}")


@pytest.mark.skipif(not PG_AVAILABLE, reason="DATABASE_URL is not a PostgreSQL URL")
def test_backup_kind_full_migration_postgres():
    _run(PG_DATABASE_URL)
