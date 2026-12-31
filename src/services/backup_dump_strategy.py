# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Database-specific dump/restore mechanics for BackupService.

Each DumpStrategy knows how to physically create a backup file for its
database engine and how to physically restore the live database from one.
Everything else (metadata, encryption, compression, audit logging) is
handled by the callers in backup_creation_service.py / backup_restore_service.py
so it stays identical across engines.
"""

import os
import re
import shutil
import sqlite3
import subprocess
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import BinaryIO, Protocol
from uuid import uuid4

import psycopg
import sqlalchemy as sa
from psycopg import sql
from psycopg.conninfo import make_conninfo

from src.db.config import db_settings
from src.services.exceptions import BackupError
from src.services.logging_service import logging_service

logger = logging_service.get_logger(__name__)

_PROMPT_CHILD_TABLES = (
    "prompt_branches",
    "prompt_versions",
    "prompt_shares",
    "prompt_tags",
    "skill_files",
    "skill_version_files",
    "skill_versions",
    "skill_packages",
)
# Child tables not keyed by ``prompt_id``: they are filtered through a parent
# table that is (the parent must be listed before the child here).
_TRANSITIVE_PROMPT_CHILD_TABLES = {
    "skill_version_files": "skill_versions",
}
_TRANSACTION_TIMEOUT = b"SET transaction_timeout = 0;\n"
_CREATE_TABLE = re.compile(rb'^CREATE TABLE (?:(?:"[^"]+"|[\w]+)\.)?"?([\w]+)"? \($')


class DumpStrategy(Protocol):
    """Creates and restores a single database engine's backup files."""

    def dump(self, backup_path: str) -> int:
        """Write a filtered backup and return its item count."""
        ...

    def restore(self, backup_id: str, backup_path: str) -> bool:
        """Overwrite the live database with the contents of backup_path."""
        ...


def _resolve_sqlite_db_path() -> str:
    db_url = db_settings.DATABASE_URL
    if not db_url.startswith("sqlite:///"):
        raise BackupError(
            "Invalid SQLite DATABASE_URL format",
            context={"database_url": db_url},
        )
    db_path = db_url.replace("sqlite:///", "")
    if not os.path.isabs(db_path):
        script_dir = os.path.dirname(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        )
        db_path = os.path.join(script_dir, db_path)
    return db_path


def _upgrade_legacy_snapshot(url: str) -> bool:
    """Upgrade a restored application schema to head.

    Returns False, leaving the schema as it is, if Alembic does not manage it.
    """
    from alembic.config import Config

    from alembic import command

    engine = sa.create_engine(url)
    try:
        with engine.begin() as connection:
            if not sa.inspect(connection).has_table("alembic_version"):
                return False
            config = Config(str(Path(__file__).resolve().parents[2] / "alembic.ini"))
            config.set_main_option(
                "script_location", str(Path(__file__).resolve().parents[2] / "alembic")
            )
            config.attributes["connection"] = connection
            command.upgrade(config, "head")
        return True
    finally:
        engine.dispose()


class SqliteDumpStrategy:
    """SQLite backup via VACUUM INTO, restore via the online backup API."""

    def dump(self, backup_path: str) -> int:
        db_path = _resolve_sqlite_db_path()
        if not os.path.exists(db_path):
            raise BackupError(
                "Database file does not exist",
                context={"db_path": db_path},
                http_status=404,
            )

        with TemporaryDirectory(prefix="promptvault-backup-") as directory:
            with (
                closing(sqlite3.connect(db_path)) as source,
                closing(sqlite3.connect(Path(directory) / "snapshot.db")) as scratch,
            ):
                source.backup(scratch)
                self._filter_snapshot(scratch)
                count = scratch.execute("SELECT COUNT(*) FROM prompts").fetchone()[0]
                scratch.execute("VACUUM INTO ?", (backup_path,))
        return count

    @staticmethod
    def _filter_snapshot(scratch: sqlite3.Connection) -> None:
        columns = {row[1] for row in scratch.execute("PRAGMA table_info(prompts)")}
        if "trashed_at" not in columns:
            return
        tables = {
            row[0]
            for row in scratch.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            )
        }
        scratch.execute("PRAGMA foreign_keys=ON")
        with scratch:
            for table in _PROMPT_CHILD_TABLES:
                if table not in tables:
                    continue
                parent = _TRANSITIVE_PROMPT_CHILD_TABLES.get(table)
                if parent is None:
                    scratch.execute(
                        f"DELETE FROM {table} WHERE prompt_id IN "
                        "(SELECT id FROM prompts WHERE trashed_at IS NOT NULL)"
                    )
                else:
                    scratch.execute(
                        f"DELETE FROM {table} WHERE version_id IN "
                        f"(SELECT id FROM {parent} WHERE prompt_id IN "
                        "(SELECT id FROM prompts WHERE trashed_at IS NOT NULL))"
                    )
            scratch.execute("DELETE FROM prompts WHERE trashed_at IS NOT NULL")
            scratch.execute("DELETE FROM trash_operations")
            if "prompts_fts" in tables:
                scratch.execute(
                    "INSERT INTO prompts_fts(prompts_fts) VALUES ('rebuild')"
                )

    def restore(self, backup_id: str, backup_path: str) -> bool:
        try:
            from src.db.session import engine

            db_path = _resolve_sqlite_db_path()

            # Use SQLite's online backup API to safely replace the live
            # database. This avoids the corruption risk of a raw file copy
            # while connections are open and properly handles WAL/SHM state.
            engine.dispose()

            with closing(sqlite3.connect(backup_path)) as source:
                columns = {
                    row[1] for row in source.execute("PRAGMA table_info(prompts)")
                }
                if columns and "trashed_at" not in columns:
                    with TemporaryDirectory(prefix="promptvault-restore-") as directory:
                        legacy = Path(directory) / "legacy.db"
                        with closing(sqlite3.connect(legacy)) as scratch:
                            source.backup(scratch)
                            _upgrade_legacy_snapshot(f"sqlite:///{legacy}")
                            with closing(sqlite3.connect(db_path)) as destination:
                                scratch.backup(destination)
                else:
                    with closing(sqlite3.connect(db_path)) as destination:
                        source.backup(destination)

            logger.info(
                "SQLite database restored from backup",
                extra={"event": "backup.restore.success", "backup_id": backup_id},
            )
            return True

        except Exception as exc:
            logger.error(
                "Failed to restore SQLite backup",
                extra={"event": "backup.restore.failure", "backup_id": backup_id},
                exc_info=exc,
            )
            raise BackupError(
                "Failed to restore SQLite backup.", context={"backup_id": backup_id}
            ) from exc


class PostgresDumpStrategy:
    """PostgreSQL backup/restore via the pg_dump/psql CLI tools."""

    def dump(self, backup_path: str) -> int:
        db_url = db_settings.libpq_url
        try:
            with (
                psycopg.connect(db_url, client_encoding="UTF8") as connection,
                connection.cursor() as cursor,
                TemporaryDirectory(prefix="promptvault-backup-") as directory,
            ):
                cursor.execute(
                    "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"
                )
                row = cursor.execute(
                    "SELECT pg_export_snapshot(), current_schema()"
                ).fetchone()
                assert row is not None
                snapshot, schema = row
                columns = self._snapshot_columns(cursor, schema)
                filtered = "trashed_at" in columns["prompts"]
                omitted = set()
                if filtered:
                    omitted = {"prompts", "trash_operations", *_PROMPT_CHILD_TABLES}
                    missing = omitted - columns.keys()
                    if missing:
                        raise BackupError(
                            f"Missing prompt graph tables: {', '.join(sorted(missing))}"
                        )
                    self._validate_prompt_graph(cursor, schema, omitted)

                dump = Path(directory) / "native.sql"
                base_command = [
                    "pg_dump",
                    "--format=plain",
                    "--encoding=UTF8",
                    f"--snapshot={snapshot}",
                ]
                excludes = [
                    "--exclude-table-data="
                    + sql.Identifier(schema, table).as_string(connection)
                    for table in sorted(omitted)
                ]
                subprocess.run(
                    [
                        *base_command,
                        "--file",
                        str(dump),
                        "--clean",
                        "--if-exists",
                        *excludes,
                        db_url,
                    ],
                    check=True,
                    capture_output=True,
                    text=True,
                )
                prompts = sql.Identifier(schema, "prompts")
                count_query = sql.SQL("SELECT COUNT(*) FROM {}").format(prompts)
                if filtered:
                    count_query += sql.SQL(" WHERE trashed_at IS NULL")
                count = cursor.execute(count_query).fetchone()
                assert count is not None
                if not filtered:
                    with dump.open("rb") as source, open(backup_path, "xb") as target:
                        self._copy_prelude(
                            source, target, connection.info.server_version
                        )
                        shutil.copyfileobj(source, target)
                    return count[0]

                post_data = Path(directory) / "post-data.sql"
                subprocess.run(
                    [
                        *base_command,
                        "--file",
                        str(post_data),
                        "--section=post-data",
                        db_url,
                    ],
                    check=True,
                    capture_output=True,
                    text=True,
                )
                with post_data.open("rb") as source:
                    marker = next(
                        (line for line in source if line.startswith(b"-- Name: ")), None
                    )
                if marker is None:
                    raise BackupError(
                        "Could not locate the PostgreSQL post-data section."
                    )
                with dump.open("rb") as source, open(backup_path, "xb") as target:
                    self._write_filtered_dump(
                        cursor,
                        source,
                        target,
                        marker,
                        schema,
                        columns,
                        connection.info.server_version,
                    )
                return count[0]
        except subprocess.CalledProcessError as exc:
            error_msg = exc.stderr if exc.stderr else str(exc)
            logger.error(
                "pg_dump failed",
                extra={"event": "backup.create.failure", "error": error_msg},
                exc_info=exc,
            )
            raise BackupError(f"pg_dump failed: {error_msg}") from exc

    @staticmethod
    def _snapshot_columns(cursor: psycopg.Cursor, schema: str) -> dict[str, list[str]]:
        cursor.execute(
            "SELECT table_name, column_name FROM information_schema.columns "
            "WHERE table_schema = %s AND is_generated = 'NEVER' ORDER BY ordinal_position",
            (schema,),
        )
        columns: dict[str, list[str]] = {}
        for table, column in cursor:
            columns.setdefault(table, []).append(column)
        return columns

    @staticmethod
    def _validate_prompt_graph(
        cursor: psycopg.Cursor, schema: str, omitted: set[str]
    ) -> None:
        cursor.execute(
            """
            SELECT child_ns.nspname, child.relname
            FROM pg_constraint fk
            JOIN pg_class child ON child.oid = fk.conrelid
            JOIN pg_namespace child_ns ON child_ns.oid = child.relnamespace
            JOIN pg_class parent ON parent.oid = fk.confrelid
            JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
            WHERE fk.contype = 'f' AND parent_ns.nspname = %s AND parent.relname = ANY(%s)
            """,
            (schema, sorted(omitted)),
        )
        if any(
            namespace != schema or table not in omitted for namespace, table in cursor
        ):
            raise BackupError(
                "The PostgreSQL schema has an unsupported Trash dependency."
            )

    @staticmethod
    def _write_filtered_dump(
        cursor: psycopg.Cursor,
        source: BinaryIO,
        target: BinaryIO,
        marker: bytes,
        schema: str,
        columns: dict[str, list[str]],
        server_version: int,
    ) -> None:
        # Find the native post-data boundary without interpreting any COPY data.
        boundary = None
        inside_copy = False
        while line := source.readline():
            if inside_copy:
                inside_copy = line.strip() != b"\\."
            elif line.startswith(b"COPY ") and line.rstrip().endswith(b" FROM stdin;"):
                inside_copy = True
            elif line == marker:
                boundary = source.tell() - len(line)
        if boundary is None:
            raise BackupError("Could not assemble the filtered PostgreSQL dump.")
        source.seek(0)
        PostgresDumpStrategy._copy_prelude(source, target, server_version, boundary)
        remaining = boundary - source.tell()
        while remaining:
            chunk = source.read(min(remaining, 1024 * 1024))
            target.write(chunk)
            remaining -= len(chunk)

        prompts = sql.Identifier(schema, "prompts")
        for table in ("prompts", *_PROMPT_CHILD_TABLES):
            qualified = sql.Identifier(schema, table)
            fields = sql.SQL(", ").join(map(sql.Identifier, columns[table]))
            condition: sql.Composable
            if table == "prompts":
                condition = sql.SQL("trashed_at IS NULL")
            elif table in _TRANSITIVE_PROMPT_CHILD_TABLES:
                parent = sql.Identifier(schema, _TRANSITIVE_PROMPT_CHILD_TABLES[table])
                condition = sql.SQL(
                    "version_id IN (SELECT id FROM {} WHERE prompt_id IN "
                    "(SELECT id FROM {} WHERE trashed_at IS NULL))"
                ).format(parent, prompts)
            else:
                condition = sql.SQL(
                    "prompt_id IN (SELECT id FROM {} WHERE trashed_at IS NULL)"
                ).format(prompts)
            header = sql.SQL("COPY {} ({}) FROM stdin;\n").format(qualified, fields)
            target.write(header.as_string(cursor).encode("utf-8"))
            statement = sql.SQL("COPY (SELECT {} FROM {} WHERE {}) TO STDOUT").format(
                fields, qualified, condition
            )
            with cursor.copy(statement) as copy:
                for data in copy:
                    target.write(data)
            target.write(b"\\.\n\n")
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            target.write(chunk)

    @staticmethod
    def _copy_prelude(
        source: BinaryIO,
        target: BinaryIO,
        server_version: int,
        boundary: int | None = None,
    ) -> None:
        # Newer pg_dump writes this setting even for sources before PostgreSQL 17.
        for _ in range(32):
            if boundary is not None and source.tell() >= boundary:
                break
            line = source.readline()
            if not line:
                break
            if line != _TRANSACTION_TIMEOUT or server_version >= 170000:
                target.write(line)

    @staticmethod
    @contextmanager
    def _restore_input(backup_path: str, db_url: str) -> Iterator[str]:
        with open(backup_path, "rb") as source:
            has_timeout = any(
                source.readline() == _TRANSACTION_TIMEOUT for _ in range(32)
            )
            if not has_timeout:
                yield backup_path
                return
            with psycopg.connect(db_url) as connection:
                server_version = connection.info.server_version
            if server_version >= 170000:
                yield backup_path
                return
            with TemporaryDirectory(prefix="promptvault-restore-") as directory:
                compatible = Path(directory) / "restore.sql"
                source.seek(0)
                with compatible.open("wb") as target:
                    PostgresDumpStrategy._copy_prelude(source, target, server_version)
                    shutil.copyfileobj(source, target)
                yield str(compatible)

    @staticmethod
    def _predates_trash(backup_path: str) -> bool:
        tables = set()
        with open(backup_path, "rb") as source:
            for line in source:
                if line.startswith(b"-- Data for Name:") or line.startswith(b"COPY "):
                    break
                match = _CREATE_TABLE.fullmatch(line.rstrip())
                if match is not None:
                    tables.add(match[1])
        return b"prompts" in tables and b"trash_operations" not in tables

    @classmethod
    def _apply(cls, backup_path: str, db_url: str) -> None:
        with cls._restore_input(backup_path, db_url) as compatible:
            cmd = [
                "psql",
                "--set",
                "ON_ERROR_STOP=1",
                "--single-transaction",
                "--file",
                compatible,
                db_url,
            ]
            subprocess.run(cmd, check=True, capture_output=True, text=True)

    @classmethod
    @contextmanager
    def _upgraded_dump(cls, backup_path: str, db_url: str) -> Iterator[str]:
        """Yield a pre-Trash dump migrated to head in a scratch database.

        The live database is not touched here, so a failed upgrade leaves it
        as it was.
        """
        name = f"promptvault_restore_{uuid4().hex}"
        scratch_url = make_conninfo(db_url, dbname=name)
        try:
            with psycopg.connect(db_url, autocommit=True) as admin:
                admin.execute(
                    sql.SQL("CREATE DATABASE {} TEMPLATE template0").format(
                        sql.Identifier(name)
                    )
                )
        except psycopg.errors.InsufficientPrivilege as exc:
            raise BackupError(
                "Restoring a backup made before Trash needs a PostgreSQL role "
                "with the CREATEDB privilege."
            ) from exc
        try:
            cls._apply(backup_path, scratch_url)
            engine_url = sa.make_url(db_settings.sqlalchemy_url).set(database=name)
            if not _upgrade_legacy_snapshot(
                engine_url.render_as_string(hide_password=False)
            ):
                raise BackupError(
                    "This backup has no Alembic revision and cannot be upgraded."
                )
            with TemporaryDirectory(prefix="promptvault-restore-") as directory:
                upgraded = str(Path(directory) / "upgraded.sql")
                subprocess.run(
                    [
                        "pg_dump",
                        "--format=plain",
                        "--encoding=UTF8",
                        "--clean",
                        "--if-exists",
                        "--file",
                        upgraded,
                        scratch_url,
                    ],
                    check=True,
                    capture_output=True,
                    text=True,
                )
                yield upgraded
        finally:
            cls._drop_scratch_database(name, db_url)

    @staticmethod
    def _drop_scratch_database(name: str, db_url: str) -> None:
        try:
            with psycopg.connect(db_url, autocommit=True) as admin:
                admin.execute(
                    sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(
                        sql.Identifier(name)
                    )
                )
        except psycopg.Error:
            # Never hide the restore outcome behind a cleanup failure.
            logger.warning(
                "Could not drop the scratch restore database",
                extra={"event": "backup.restore.scratch_cleanup", "database": name},
                exc_info=True,
            )

    def restore(self, backup_id: str, backup_path: str) -> bool:
        try:
            db_url = db_settings.libpq_url
            if self._predates_trash(backup_path):
                with self._upgraded_dump(backup_path, db_url) as upgraded:
                    self._apply(upgraded, db_url)
            else:
                self._apply(backup_path, db_url)

            logger.info(
                "PostgreSQL database restored from backup",
                extra={"event": "backup.restore.success", "backup_id": backup_id},
            )
            return True

        except subprocess.CalledProcessError as exc:
            error_msg = exc.stderr if exc.stderr else str(exc)
            logger.error(
                "psql restore failed",
                extra={
                    "event": "backup.restore.failure",
                    "backup_id": backup_id,
                    "error": error_msg,
                },
                exc_info=exc,
            )
            raise BackupError(
                f"psql restore failed: {error_msg}", context={"backup_id": backup_id}
            ) from exc
        except BackupError:
            raise
        except Exception as exc:
            logger.error(
                "Failed to restore PostgreSQL backup",
                extra={"event": "backup.restore.failure", "backup_id": backup_id},
                exc_info=exc,
            )
            raise BackupError(
                "Failed to restore PostgreSQL backup.", context={"backup_id": backup_id}
            ) from exc


def get_dump_strategy() -> tuple[str, DumpStrategy]:
    """Return (backup_type, strategy) for the currently configured database."""
    if db_settings.is_sqlite:
        return "sqlite_copy", SqliteDumpStrategy()
    if db_settings.is_postgresql:
        return "pg_dump", PostgresDumpStrategy()
    raise BackupError(
        "Unsupported database type",
        context={"database_url": db_settings.DATABASE_URL},
    )
