# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Restore safety rules, against one real SQLite file.

`db_backup_service` keeps backup metadata in a separate test engine, so it
cannot show what a restore does to the `backups` table. Here metadata, audit
log and prompts all live in the file that a restore overwrites.

Covers #197 (a full restore must keep its own backup records and audit entry)
and #248 (verify the checksum and require the pre-restore backup before
changing anything).
"""

import hashlib
import os
from contextlib import contextmanager

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from src.db.base import Base
from src.db.models import Backup, Prompt
from src.db.models.backup_audit_log import AuditLogEntry
from src.services.backup_service_db import BackupService
from src.services.exceptions import BackupError

PASSPHRASE = "correct horse battery"


@pytest.fixture
def real_db(temp_data_dir, monkeypatch):
    """A BackupService whose every database access hits one on-disk SQLite file."""
    from src.db import config as config_module

    db_url = f"sqlite:///{os.path.join(temp_data_dir, 'real.db')}"
    monkeypatch.setattr(config_module.db_settings, "DATABASE_URL", db_url)

    def new_engine():
        engine = create_engine(db_url)

        @event.listens_for(engine, "connect")
        def _foreign_keys(dbapi_conn, _record):
            dbapi_conn.execute("PRAGMA foreign_keys=ON")

        return engine

    setup_engine = new_engine()
    Base.metadata.create_all(setup_engine)
    setup_engine.dispose()

    @contextmanager
    def session_scope():
        engine = new_engine()
        session = sessionmaker(bind=engine)()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()
            engine.dispose()

    for module in (
        "src.db.session",
        "src.services.backup_service_db",
        "src.services.backup_audit_service",
        "src.services.backup_metadata_store",
        "src.services.backup_restore_service",
        "src.services.backup_diff_service",
    ):
        monkeypatch.setattr(f"{module}.get_db_session", session_scope)

    service = BackupService(temp_data_dir)
    service.session = session_scope  # type: ignore[attr-defined]
    return service


def _seed(service):
    with service.session() as session:
        session.add(Prompt(id=1, title="Alpha", prompt="Alpha body"))
        session.add(Prompt(id=2, title="Beta", prompt="Beta body"))


def _mutate(service):
    with service.session() as session:
        session.query(Prompt).filter_by(id=1).update({"title": "Mutated"})
        session.add(Prompt(id=3, title="Gamma", prompt="Gamma body"))


def _titles(service):
    with service.session() as session:
        return {p.id: p.title for p in session.query(Prompt).all()}


def _audit(service, operation):
    with service.session() as session:
        return [
            (row.outcome, row.backup_id, row.detail)
            for row in session.query(AuditLogEntry).filter_by(operation=operation)
        ]


def _backup_ids(service):
    with service.session() as session:
        return {row.id for row in session.query(Backup)}


def _tamper(path):
    with open(path, "r+b") as handle:
        handle.seek(-1, os.SEEK_END)
        last = handle.read(1)
        handle.seek(-1, os.SEEK_END)
        handle.write(bytes([last[0] ^ 0xFF]))


def _pre_restore_ids(service):
    return {b for b in _backup_ids(service) if "pre_" in b and "restore" in b}


class TestFullRestoreKeepsItsRecords:
    """#197"""

    def test_backup_rows_and_audit_entry_survive_a_full_restore(self, real_db):
        _seed(real_db)
        backup_id = real_db.create_backup("source", created_by="alice")
        _mutate(real_db)

        assert real_db.restore_backup(backup_id, created_by="alice") is True

        pre_restore = _pre_restore_ids(real_db)
        assert len(pre_restore) == 1
        assert _backup_ids(real_db) == {backup_id} | pre_restore
        assert _audit(real_db, "backup.restore") == [("success", backup_id, None)]
        assert {b["backup_id"] for b in real_db.list_backups()} == {
            backup_id,
            *pre_restore,
        }

    def test_stored_checksum_and_tags_survive(self, real_db):
        _seed(real_db)
        backup_id = real_db.create_backup("source")
        with real_db.session() as session:
            session.get(Backup, backup_id).tags = ["keep"]
        _mutate(real_db)

        real_db.restore_backup(backup_id)

        with real_db.session() as session:
            row = session.get(Backup, backup_id)
            assert row.tags == ["keep"]
            assert (
                row.checksum
                == hashlib.sha256(open(row.storage_path, "rb").read()).hexdigest()
            )

    def test_rows_already_in_the_snapshot_are_left_as_restored(self, real_db):
        _seed(real_db)
        older = real_db.create_backup("older")
        newer = real_db.create_backup("newer")
        with real_db.session() as session:
            session.get(Backup, older).tags = ["changed-after-snapshot"]

        real_db.restore_backup(newer)

        with real_db.session() as session:
            assert session.get(Backup, older).tags == []
        assert {older, newer} <= _backup_ids(real_db)

    def test_failed_reregistration_does_not_fail_the_restore(
        self, real_db, monkeypatch
    ):
        _seed(real_db)
        backup_id = real_db.create_backup("source")
        _mutate(real_db)

        def boom(rows):
            raise RuntimeError("boom")

        monkeypatch.setattr(real_db._metadata_store, "reregister_backup_rows", boom)

        assert real_db.restore_backup(backup_id) is True
        assert _titles(real_db) == {1: "Alpha", 2: "Beta"}
        # The restored database has no row for it, so the ID goes in the detail.
        assert _audit(real_db, "backup.restore") == [
            ("success", None, {"backup_id": backup_id})
        ]


class TestChecksumRecordedAtCreation:
    def test_new_backup_stores_the_sha256_of_its_file(self, real_db):
        _seed(real_db)
        backup_id = real_db.create_backup("source")
        with real_db.session() as session:
            row = session.get(Backup, backup_id)
            digest = hashlib.sha256(open(row.storage_path, "rb").read()).hexdigest()
            assert row.checksum == digest

    def test_encrypted_backup_checksum_covers_the_encrypted_file(self, real_db):
        _seed(real_db)
        backup_id = real_db.create_backup("enc", encrypt=True, passphrase=PASSPHRASE)
        with real_db.session() as session:
            row = session.get(Backup, backup_id)
            digest = hashlib.sha256(open(row.storage_path, "rb").read()).hexdigest()
            assert row.checksum == digest

    def test_compress_keeps_the_checksum_valid(self, real_db):
        _seed(real_db)
        backup_id = real_db.create_backup("source")
        _mutate(real_db)

        assert real_db.compress_old_backups(days_threshold=0) >= 1

        with real_db.session() as session:
            row = session.get(Backup, backup_id)
            assert row.storage_path.endswith(".gz")
            assert (
                row.checksum
                == hashlib.sha256(open(row.storage_path, "rb").read()).hexdigest()
            )
        assert real_db.restore_backup(backup_id) is True
        assert _titles(real_db) == {1: "Alpha", 2: "Beta"}

    def test_compress_skips_a_backup_that_fails_its_checksum(self, real_db):
        _seed(real_db)
        backup_id = real_db.create_backup("source")
        with real_db.session() as session:
            path = session.get(Backup, backup_id).storage_path
        _tamper(path)

        assert real_db.compress_old_backups(days_threshold=0) == 0
        assert os.path.exists(path)


class TestFullRestoreVerifiesChecksum:
    """#248"""

    @pytest.mark.parametrize("encrypted", [False, True])
    def test_altered_backup_is_refused_and_data_is_untouched(self, real_db, encrypted):
        _seed(real_db)
        kwargs = {"encrypt": True, "passphrase": PASSPHRASE} if encrypted else {}
        backup_id = real_db.create_backup("source", **kwargs)
        with real_db.session() as session:
            _tamper(session.get(Backup, backup_id).storage_path)
        _mutate(real_db)
        mutated = _titles(real_db)

        with pytest.raises(BackupError, match="checksum mismatch") as raised:
            real_db.restore_backup(backup_id, passphrase=PASSPHRASE)

        assert raised.value.http_status == 409
        assert _titles(real_db) == mutated
        assert _pre_restore_ids(real_db) == set()
        failures = _audit(real_db, "backup.restore")
        assert len(failures) == 1
        outcome, audited_id, detail = failures[0]
        assert (outcome, audited_id) == ("failure", backup_id)
        assert "checksum mismatch" in detail["error"]

    @pytest.mark.parametrize("encrypted", [False, True])
    def test_valid_backup_still_restores(self, real_db, encrypted):
        _seed(real_db)
        kwargs = {"encrypt": True, "passphrase": PASSPHRASE} if encrypted else {}
        backup_id = real_db.create_backup("source", **kwargs)
        _mutate(real_db)

        assert real_db.restore_backup(backup_id, passphrase=PASSPHRASE) is True
        assert _titles(real_db) == {1: "Alpha", 2: "Beta"}

    def test_backup_without_a_stored_checksum_restores_with_a_warning(self, real_db):
        _seed(real_db)
        backup_id = real_db.create_backup("legacy")
        with real_db.session() as session:
            session.get(Backup, backup_id).checksum = None
        _mutate(real_db)

        assert real_db.restore_backup(backup_id) is True
        assert _titles(real_db) == {1: "Alpha", 2: "Beta"}

    def test_checksum_stored_by_verify_is_enforced(self, real_db):
        """A backup that predates checksums gains one when it is first verified."""
        _seed(real_db)
        backup_id = real_db.create_backup("legacy")
        with real_db.session() as session:
            row = session.get(Backup, backup_id)
            row.checksum = hashlib.sha256(b"something else").hexdigest()
        _mutate(real_db)

        with pytest.raises(BackupError, match="checksum mismatch"):
            real_db.restore_backup(backup_id)


class TestFullRestoreRequiresPreRestoreBackup:
    """#248"""

    @pytest.mark.parametrize("failure", ["falsy", "raises"])
    def test_failed_pre_restore_backup_aborts_the_restore(
        self, real_db, monkeypatch, failure
    ):
        _seed(real_db)
        backup_id = real_db.create_backup("source")
        _mutate(real_db)
        mutated = _titles(real_db)

        def create(*args, **kwargs):
            if failure == "raises":
                raise BackupError("disk full")
            return None

        monkeypatch.setattr(real_db._restore_service, "_create_backup_fn", create)

        with pytest.raises(BackupError):
            real_db.restore_backup(backup_id)

        assert _titles(real_db) == mutated
        failures = _audit(real_db, "backup.restore")
        assert [(o, b) for o, b, _ in failures] == [("failure", backup_id)]

    def test_aborted_restore_cleans_up_temporary_files(self, real_db, monkeypatch):
        _seed(real_db)
        backup_id = real_db.create_backup("enc", encrypt=True, passphrase=PASSPHRASE)
        monkeypatch.setattr(
            real_db._restore_service, "_create_backup_fn", lambda *a, **k: None
        )

        with pytest.raises(BackupError, match="pre-restore backup"):
            real_db.restore_backup(backup_id, passphrase=PASSPHRASE)

        leftovers = [
            name
            for name in os.listdir(real_db.backups_dir)
            if name.endswith((".decrypted", ".decompressed"))
        ]
        assert leftovers == []


class TestSelectiveRestoreFollowsTheSameRules:
    """#248"""

    @pytest.mark.parametrize("encrypted", [False, True])
    def test_valid_backup_restores_the_selected_prompts(self, real_db, encrypted):
        _seed(real_db)
        kwargs = {"encrypt": True, "passphrase": PASSPHRASE} if encrypted else {}
        backup_id = real_db.create_backup("source", **kwargs)
        _mutate(real_db)

        result = real_db.selective_restore(backup_id, [1], passphrase=PASSPHRASE)

        assert result["restored"] is True
        assert result["count"] == 1
        assert _titles(real_db) == {1: "Alpha", 2: "Beta", 3: "Gamma"}
        assert _audit(real_db, "backup.selective_restore")[0][:2] == (
            "success",
            backup_id,
        )

    @pytest.mark.parametrize("encrypted", [False, True])
    def test_altered_backup_is_refused_and_data_is_untouched(self, real_db, encrypted):
        _seed(real_db)
        kwargs = {"encrypt": True, "passphrase": PASSPHRASE} if encrypted else {}
        backup_id = real_db.create_backup("source", **kwargs)
        with real_db.session() as session:
            _tamper(session.get(Backup, backup_id).storage_path)
        _mutate(real_db)
        mutated = _titles(real_db)

        with pytest.raises(BackupError, match="checksum mismatch") as raised:
            real_db.selective_restore(backup_id, [1], passphrase=PASSPHRASE)

        assert raised.value.http_status == 409
        assert _titles(real_db) == mutated
        assert _pre_restore_ids(real_db) == set()
        assert _audit(real_db, "backup.selective_restore")[0][:2] == (
            "failure",
            backup_id,
        )

    def test_failed_pre_restore_backup_aborts_the_restore(self, real_db, monkeypatch):
        _seed(real_db)
        backup_id = real_db.create_backup("source")
        _mutate(real_db)
        mutated = _titles(real_db)
        monkeypatch.setattr(
            real_db._restore_service, "_create_backup_fn", lambda *a, **k: None
        )

        with pytest.raises(BackupError, match="pre-restore backup"):
            real_db.selective_restore(backup_id, [1])

        assert _titles(real_db) == mutated
        assert _audit(real_db, "backup.selective_restore")[0][0] == "failure"
