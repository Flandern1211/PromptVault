# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Backup creation: builds a new backup file via the appropriate
DumpStrategy, then records its metadata (and optionally encrypts it)."""

import os
from datetime import UTC, datetime
from tempfile import TemporaryDirectory
from typing import Any

from src.db.config import db_settings
from src.services.backup_dump_strategy import DumpStrategy, get_dump_strategy
from src.services.backup_metadata_store import (
    BackupMetadataStore,
    compute_file_checksum,
)
from src.services.exceptions import BackupError
from src.services.logging_service import logging_service

logger = logging_service.get_logger(__name__)


class BackupCreationService:
    def __init__(self, backups_dir: str, metadata_store: BackupMetadataStore):
        self.backups_dir = backups_dir
        self.metadata_store = metadata_store

    def create_backup(
        self,
        custom_name: str | None,
        created_by: str | None,
        get_current_user,
        encrypt: bool = False,
        passphrase: str | None = None,
        backup_kind: str = "full",
    ) -> str | None:
        from src.services.backup_audit_service import BackupAuditService

        if backup_kind != "full":
            raise ValueError(
                f"Unsupported backup kind {backup_kind!r}: only 'full' backups "
                "are created."
            )

        audit_service = BackupAuditService()
        backup_path = None
        artifact_installed = False
        artifact_published = False

        try:
            backup_id = self._generate_backup_id(custom_name)
            backup_type, strategy = get_dump_strategy()

            extension = ".db" if backup_type == "sqlite_copy" else ".sql"
            backup_filename = f"{backup_id}{extension}"
            backup_path = os.path.join(self.backups_dir, backup_filename)

            with TemporaryDirectory(
                prefix=".creating-", dir=self.backups_dir
            ) as scratch:
                staged_path = os.path.join(scratch, backup_filename)
                prompt_count = self._dump_snapshot(
                    strategy, staged_path, backup_type, backup_id
                )
                encryption_salt, encryption_nonce = self._encrypt_snapshot(
                    staged_path, encrypt, passphrase, backup_id
                )
                backup_size = os.path.getsize(staged_path)
                checksum = compute_file_checksum(staged_path)
                self._install_artifact(staged_path, backup_path)
                artifact_installed = True

            created_by_name = created_by or get_current_user()
            timestamp = datetime.now(UTC).isoformat()

            metadata: dict[str, Any] = {
                "backup_id": backup_id,
                "backup_type": backup_type,
                "backup_kind": backup_kind,
                "filename": backup_filename,
                "storage_path": backup_path,
                "size_bytes": backup_size,
                "prompt_count": prompt_count,
                "database_type": (
                    "sqlite" if backup_type == "sqlite_copy" else "postgresql"
                ),
                "created_by": created_by_name,
                "compressed": False,
                "timestamp": timestamp,
                "is_encrypted": encrypt,
                "encryption_salt": encryption_salt,
                "encryption_nonce": encryption_nonce,
            }

            self.metadata_store.save_metadata_to_db(
                backup_id,
                metadata,
                is_encrypted=encrypt,
                encryption_salt=encryption_salt,
                encryption_nonce=encryption_nonce,
                backup_kind=backup_kind,
                checksum=checksum,
            )
            self.metadata_store.write_metadata_file(metadata)
            artifact_published = True

            logger.info(
                f"{metadata['database_type'].capitalize()} backup created successfully",
                extra={
                    "event": "backup.create.success",
                    "resource_id": backup_id,
                    "backup_type": backup_type,
                },
            )
            logging_service.log_audit_event(
                action="backup.create",
                resource_type="backup",
                resource_id=backup_id,
                backup_type=backup_type,
                size_bytes=backup_size,
            )

            audit_service.log(
                operation="backup.create",
                outcome="success",
                backup_id=backup_id,
                performed_by=created_by_name,
            )
            return backup_id

        except BackupError as exc:
            audit_service.log(
                operation="backup.create",
                outcome="failure",
                performed_by=created_by or get_current_user(),
                detail={"error": str(exc)},
            )
            raise
        except Exception as exc:
            logger.error(
                "Failed to create backup",
                extra={"event": "backup.create.failure"},
                exc_info=exc,
            )
            audit_service.log(
                operation="backup.create",
                outcome="failure",
                performed_by=created_by or get_current_user(),
                detail={"error": str(exc)},
            )
            raise BackupError("Failed to create backup.", context={}) from exc
        finally:
            if (
                backup_path is not None
                and artifact_installed
                and not artifact_published
            ):
                # The staged snapshot is already cleaned by TemporaryDirectory.
                # Remove a completed file if metadata publication failed.
                if os.path.isfile(backup_path):
                    os.unlink(backup_path)

    @staticmethod
    def _install_artifact(staged_path: str, backup_path: str) -> None:
        """Move a finished snapshot into place without replacing a file."""
        try:
            os.link(staged_path, backup_path)
        except FileExistsError:
            raise
        except OSError:
            # SMB/CIFS, exFAT and some bind mounts have no hard links.
            if os.path.exists(backup_path):
                raise FileExistsError(backup_path) from None
            os.replace(staged_path, backup_path)

    def _generate_backup_id(self, custom_name: str | None) -> str:
        now = datetime.now(UTC)
        timestamp = now.strftime("%Y%m%d_%H%M%S_%f")[:21]
        if custom_name:
            safe_suffix = self._sanitize_backup_name(custom_name)
            if db_settings.is_postgresql:
                # PostgreSQL stores backup IDs in varchar(36).
                safe_suffix = safe_suffix[:13].rstrip("_")
                timestamp = now.strftime("%y%m%d%H%M%S%f")[:15]
            if safe_suffix:
                return f"backup_{safe_suffix}_{timestamp}"
        return f"backup_{timestamp}"

    @staticmethod
    def _sanitize_backup_name(name: str) -> str:
        """Sanitize custom backup names for safe filenames."""
        import re

        if not name:
            return ""
        cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", name.strip())
        return cleaned[:64]

    @staticmethod
    def _dump_snapshot(
        strategy: DumpStrategy, path: str, backup_type: str, backup_id: str
    ) -> int:
        try:
            return strategy.dump(path)
        except BackupError:
            raise
        except Exception as exc:
            logger.exception(
                "Failed to create backup",
                extra={"event": "backup.create.failure", "backup_id": backup_id},
            )
            raise BackupError(
                f"Failed to create {backup_type} backup.",
                context={"backup_id": backup_id},
            ) from exc

    @staticmethod
    def _encrypt_snapshot(
        path: str, encrypt: bool, passphrase: str | None, backup_id: str
    ) -> tuple[str | None, str | None]:
        if not encrypt:
            return None, None
        if not passphrase:
            raise BackupError(
                "passphrase required when encrypt=True",
                context={"backup_id": backup_id},
            )
        from src.services.backup_encryption_service import BackupEncryptionService

        return BackupEncryptionService().encrypt_file(path, passphrase)
