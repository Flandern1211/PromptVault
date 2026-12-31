# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""PromptVault database models.

This module exports all SQLAlchemy ORM models for the PromptVault application.
Import models from this module for use throughout the application.

Usage:
    from src.db.models import Prompt, PromptVersion, User, UserSession, Category, Tag

Models exported:
    - User: User accounts
    - UserSession: JWT refresh token sessions
    - PasswordResetToken: Password reset tokens
    - Category: Prompt categories
    - Tag: Flexible tags for prompts
    - Prompt: Main prompt entity with current state
    - PromptShare: Per-prompt sharing grant (read/edit) between users
    - SkillPackage: Metadata of a skill (a prompts row with item_type='skill')
    - SkillFile: One stored file of a skill package
    - SkillVersion: Version history snapshot of a skill
    - SkillVersionFile: One stored file of a skill version snapshot
    - PromptVersion: Version history (Git-like immutable snapshots)
    - PromptBranch: Branch pointers for version control
    - Backup: Backup metadata
    - UndoOperation: Undo operation history for tags and categories
    - TotpCredential: Encrypted TOTP 2FA secret per user
    - TotpRecoveryCode: 2FA recovery codes
    - TotpLoginChallenge: Short-lived login-challenge records for 2FA
    - TotpRolePolicy: Admin-configured per-role 2FA enforcement
    - prompt_tags: Association table for many-to-many prompt-tag relationship
"""

from src.db.models.associations import prompt_tags
from src.db.models.backup import Backup
from src.db.models.backup_audit_log import AuditLogEntry
from src.db.models.backup_schedule import BackupSchedule
from src.db.models.backup_storage_provider import BackupStorageProvider
from src.db.models.category import Category
from src.db.models.encryption_key_config import EncryptionKeyConfig
from src.db.models.endpoint_metrics import (
    EndpointCollection,
    EndpointHistogram,
    EndpointMinute,
)
from src.db.models.password_reset_token import PasswordResetToken
from src.db.models.prompt import Prompt
from src.db.models.prompt_branch import PromptBranch
from src.db.models.prompt_share import PromptShare
from src.db.models.prompt_version import PromptVersion
from src.db.models.skill_file import SkillFile
from src.db.models.skill_package import SkillPackage
from src.db.models.skill_version import SkillVersion
from src.db.models.skill_version_file import SkillVersionFile
from src.db.models.tag import Tag
from src.db.models.totp_credential import TotpCredential
from src.db.models.totp_login_challenge import TotpLoginChallenge
from src.db.models.totp_recovery_code import TotpRecoveryCode
from src.db.models.totp_role_policy import TotpRolePolicy
from src.db.models.trash_audit_event import TrashAuditEvent
from src.db.models.trash_operation import TrashOperation
from src.db.models.undo_operation import UndoOperation
from src.db.models.user import User
from src.db.models.user_session import UserSession

__all__ = [
    "User",
    "UserSession",
    "PasswordResetToken",
    "Category",
    "Tag",
    "Prompt",
    "PromptShare",
    "PromptVersion",
    "PromptBranch",
    "SkillPackage",
    "SkillFile",
    "SkillVersion",
    "SkillVersionFile",
    "Backup",
    "BackupSchedule",
    "BackupStorageProvider",
    "AuditLogEntry",
    "EncryptionKeyConfig",
    "EndpointCollection",
    "EndpointHistogram",
    "EndpointMinute",
    "UndoOperation",
    "TrashOperation",
    "TrashAuditEvent",
    "TotpCredential",
    "TotpRecoveryCode",
    "TotpLoginChallenge",
    "TotpRolePolicy",
    "prompt_tags",
]
