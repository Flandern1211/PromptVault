# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Verify that the username upgrade preserves accounts and enforces uniqueness."""

import os

import pytest
import sqlalchemy as sa
from alembic.config import Config

from alembic import command
from src.db.config import db_settings


@pytest.mark.parametrize("backend", ["sqlite", "postgresql"])
def test_username_upgrade_reports_conflicts_and_can_be_retried(
    tmp_path, monkeypatch, backend
):
    if backend == "postgresql":
        url = os.environ.get("USERNAME_MIGRATION_TEST_DATABASE_URL")
        if not url:
            pytest.skip(
                "Set USERNAME_MIGRATION_TEST_DATABASE_URL to an empty PostgreSQL database"
            )
    else:
        url = f"sqlite:///{tmp_path / 'users.db'}"
    monkeypatch.setattr(db_settings, "DATABASE_URL", url)
    config = Config("alembic.ini")
    engine = sa.create_engine(url)
    try:
        with engine.begin() as connection:
            connection.exec_driver_sql(
                "CREATE TABLE users (username VARCHAR(100) NOT NULL UNIQUE)"
            )
            connection.exec_driver_sql(
                "INSERT INTO users VALUES ('Alice'), ('ALICE'), ('Bob'), ('BOB')"
            )

        command.stamp(config, "57a329b71e60")
        with pytest.raises(
            RuntimeError, match="Case-insensitive username conflicts"
        ) as error:
            command.upgrade(config, "a839e7bb46ac")
        for username in ("Alice", "ALICE", "Bob", "BOB"):
            assert repr(username) in str(error.value)

        with engine.begin() as connection:
            assert (
                connection.exec_driver_sql("SELECT count(*) FROM users").scalar() == 4
            )
            connection.exec_driver_sql(
                "UPDATE users SET username = 'Carol' WHERE username = 'ALICE'"
            )
            connection.exec_driver_sql("DELETE FROM users WHERE username = 'BOB'")

        command.upgrade(config, "a839e7bb46ac")
        with engine.begin() as connection:
            with pytest.raises(sa.exc.IntegrityError):
                connection.exec_driver_sql("INSERT INTO users VALUES ('alice')")

        command.downgrade(config, "57a329b71e60")
        with engine.begin() as connection:
            connection.exec_driver_sql("INSERT INTO users VALUES ('alice')")
    finally:
        engine.dispose()
