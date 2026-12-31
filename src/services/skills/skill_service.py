# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Skill service: import, read, export, edit, replace and delete skills.

A skill is a ``prompts`` row with ``item_type='skill'`` plus a ``skill_packages``
row and ``skill_files`` rows (data-model.md). This service owns every skill
operation and its audit events; routers stay thin and call it.

Archive bytes never touch the filesystem here: the reader works in memory and
file contents go straight into the database inside one transaction.
"""

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import IO, Any

from src.config import auth_config
from src.config.skill_config import SkillSettings, get_skill_settings
from src.db.models import Prompt, SkillVersion, User
from src.db.repositories.category_repository import CategoryRepository
from src.db.repositories.prompt_repository import PromptRepository
from src.db.repositories.skill_repository import SkillRepository
from src.db.repositories.skill_version_repository import SkillVersionRepository
from src.db.repositories.tag_repository import TagRepository
from src.db.session import get_db_session
from src.services.exceptions import ItemIsPromptError
from src.services.logging_service import logging_service
from src.services.skills import errors as err
from src.services.skills.archive_reader import SKILL_MD, ReadArchive, SkillArchiveReader
from src.services.skills.archive_writer import write_skill_archive
from src.services.skills.errors import SkillArchiveError, SkillIdentifierConflictError
from src.services.skills.frontmatter import SkillMetadata, parse_skill_md
from src.services.skills.markdown_renderer import render_instructions
from src.services.skills.serializers import (
    skill_file_entry,
    skill_summary_dict,
    skill_version_detail,
    skill_version_summary,
)
from src.services.skills.versioning import (
    author_name,
    build_message,
    normalize_message,
    resolve_semantic_version,
    snapshot_fields,
)
from src.services.trash_service import TrashService, publish_trash_audits
from src.web.validators import (
    MAX_CATEGORY_LENGTH,
    MAX_NOTE_LENGTH,
    MAX_TAG_COUNT,
    MAX_TAG_LENGTH,
    MAX_TITLE_LENGTH,
    sanitize_tags,
    sanitize_text_field,
)

logger = logging_service.get_logger(__name__)

_TAG_SPLIT = re.compile(r",")


class SkillLookupError(Exception):
    """A skill, one of its files or one of its versions is not found.

    Attributes:
        code: ``SKILL_NOT_FOUND``, ``FILE_NOT_FOUND`` or
            ``VERSION_NOT_FOUND`` (API contract codes).
    """

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


class SkillVersionLimitError(Exception):
    """A new version cannot be stored because the skill is at the limit.

    Attributes:
        code: ``VERSION_LIMIT_REACHED`` (API contract code).
        message: Developer-facing English description.
        limit: Configured ``SKILL_MAX_VERSIONS`` value.
        current: Number of versions the skill has now.
    """

    def __init__(self, code: str, message: str, limit: int, current: int) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.limit = limit
        self.current = current

    @property
    def http_status(self) -> int:
        """HTTP status for this rejection."""
        return 409

    def to_detail(self) -> dict[str, Any]:
        """Return the API's standard error ``detail`` object."""
        return {
            "code": self.code,
            "message": self.message,
            "offending_entry": None,
            "limit": self.limit,
            "current": self.current,
        }


@dataclass(frozen=True)
class _StoredFile:
    """A version file ready to be inserted into ``skill_files``."""

    path: str
    content: bytes
    size: int
    sha256: str
    is_text: bool


@dataclass(frozen=True)
class RawFile:
    """A stored file ready to be sent as a download."""

    path: str
    content: bytes


@dataclass(frozen=True)
class SkillExport:
    """A freshly built export archive.

    Attributes:
        identifier: Skill identifier; names the archive and its top folder.
        archive: Spooled temporary file positioned at the start; the caller
            must close it.
        size: Length of the archive in bytes.
    """

    identifier: str
    archive: IO[bytes]
    size: int


def _auth_enabled() -> bool:
    return bool(auth_config.auth_settings.auth_enabled)


def _is_admin(user: User | None) -> bool:
    return user is not None and user.role == "admin"


def split_tags(tags: str | list[str] | None) -> list[str]:
    """Normalise tags given as a comma-separated string or a list."""
    if not tags:
        return []
    raw = _TAG_SPLIT.split(tags) if isinstance(tags, str) else tags
    return sanitize_tags(
        [t.strip() for t in raw if isinstance(t, str) and t.strip()],
        max_count=MAX_TAG_COUNT,
        max_length_per_tag=MAX_TAG_LENGTH,
    )


def skill_deletion_audit_fields(
    prompt: Prompt, lifecycle_action: str
) -> dict[str, Any]:
    """Capture existing skill.delete metadata without file names or contents."""
    package = prompt.skill_package
    return {
        "lifecycle_action": lifecycle_action,
        "skill_identifier": package.skill_identifier if package else None,
        "file_count": package.file_count if package else None,
        "total_bytes": package.total_bytes if package else None,
    }


class SkillService:
    """Business logic for skills."""

    def __init__(
        self,
        settings: SkillSettings | None = None,
        reader: SkillArchiveReader | None = None,
    ) -> None:
        self._settings = settings or get_skill_settings()
        self._reader = reader or SkillArchiveReader(self._settings)

    # ------------------------------------------------------------------ access

    def _load_skill(
        self, session: Any, skill_id: int, user: User | None, access: str
    ) -> Prompt:
        """Load a skill row the caller may use.

        Args:
            session: Open database session.
            skill_id: Item id.
            user: Acting user (None in anonymous mode).
            access: ``read`` (owner or admin), ``write`` (owner only, even for
                admins) or ``delete`` (owner or admin).

        Raises:
            SkillLookupError: Unknown id, or the caller may not use the skill
                (existence is hidden).
            ItemIsPromptError: The id is a prompt the caller can see.
        """
        prompt = PromptRepository(session).get_by_id(skill_id)
        not_found = SkillLookupError(err.SKILL_NOT_FOUND, "Skill not found")
        if prompt is None:
            raise not_found

        if _auth_enabled():
            owns = user is not None and prompt.user_id == user.id
            allowed = owns if access == "write" else owns or _is_admin(user)
            if prompt.item_type != "skill":
                visible = user is not None and (
                    owns or _is_admin(user) or bool(prompt.legacy_public)
                )
                if visible:
                    raise ItemIsPromptError(context={"prompt_id": skill_id})
                raise not_found
            if not allowed:
                raise not_found
        elif prompt.item_type != "skill":
            raise ItemIsPromptError(context={"prompt_id": skill_id})
        return prompt

    # ------------------------------------------------------------- serialising

    def _detail(self, session: Any, prompt: Prompt) -> dict[str, Any]:
        """Build the ``SkillDetail`` dict for a loaded skill."""
        repo = SkillRepository(session)
        latest = SkillVersionRepository(session).get_latest(prompt.id)
        detail = skill_summary_dict(prompt, repo.get_package(prompt.id), latest=latest)
        detail["note"] = prompt.note or ""
        detail["instructions_html"] = render_instructions(prompt.prompt)
        detail["files"] = [skill_file_entry(f) for f in repo.list_files(prompt.id)]
        return detail

    # ----------------------------------------------------------------- versions

    def _check_version_limit(self, session: Any, prompt: Prompt) -> int | None:
        """Return the highest version number allowed, or None when under limit.

        Raises:
            SkillVersionLimitError: The skill already has
                ``SKILL_MAX_VERSIONS`` versions.
        """
        versions = SkillVersionRepository(session)
        limit = self._settings.max_versions
        count = versions.count_versions(prompt.id)
        if count >= limit:
            logger.info(
                "Skill version limit reached",
                extra={
                    "event": "skill.version.limit_reached",
                    "skill_id": prompt.id,
                    "limit": limit,
                    "current": count,
                },
            )
            raise SkillVersionLimitError(
                err.VERSION_LIMIT_REACHED,
                f"Skill has reached the limit of {limit} versions",
                limit=limit,
                current=count,
            )
        return None

    def _record_snapshot(
        self,
        session: Any,
        prompt: Prompt,
        *,
        action: str,
        semantic_version: str | None,
        user: User | None,
        message: str | None = None,
        version_context: dict[str, Any] | None = None,
    ) -> SkillVersion:
        """Append a snapshot of ``prompt``'s current state as a new version.

        The current files are copied into ``skill_version_files`` inside the
        caller's transaction. The caller must have already flushed the state
        being snapshotted.
        """
        repo = SkillRepository(session)
        versions = SkillVersionRepository(session)
        package = repo.get_package(prompt.id)
        files = repo.list_files(prompt.id)
        created_at = datetime.now(UTC)
        fields = snapshot_fields(
            prompt,
            package,
            files=files,
            semantic_version=semantic_version,
            author=author_name(user),
            message=build_message(action, message, **(version_context or {})),
            created_at=created_at,
        )
        version = versions.create_version(prompt.id, **fields)
        repo.copy_files_to(version.id, prompt.id)
        return version

    def _backfill_initial_version(
        self, session: Any, prompt: Prompt, user: User | None
    ) -> SkillVersion | None:
        """Write the current state of a never-versioned skill as version 1.

        Existing skills created before versioning have no rows; the first
        content change snapshots their pre-change state as v1 so there is a
        version to restore. Returns None when a version already exists.
        """
        versions = SkillVersionRepository(session)
        if versions.get_latest(prompt.id) is not None:
            return None
        return self._record_snapshot(
            session,
            prompt,
            action="import",
            semantic_version=None,
            user=user,
        )

    # ------------------------------------------------------------------- audit

    def _audit_rejected(
        self,
        action: str,
        archive_name: str,
        exc: SkillArchiveError,
        user: User | None,
        skill_id: int | None = None,
    ) -> None:
        logging_service.log_audit_event(
            action=action,
            resource_type="skill",
            resource_id=str(skill_id) if skill_id is not None else "none",
            status="failure",
            actor=user.username if user else None,
            archive_name=archive_name,
            reason_code=exc.code,
            offending_entry=exc.offending_entry,
        )

    # ------------------------------------------------------------------ import

    def _read_and_parse(
        self, upload_bytes: bytes, archive_name: str
    ) -> tuple[ReadArchive, SkillMetadata, bytes]:
        """Read the archive and parse ``SKILL.md``; raises ``SkillArchiveError``."""
        archive = self._reader.read(upload_bytes, archive_name)
        skill_md = next((f for f in archive.files if f.path == SKILL_MD), None)
        if skill_md is None:  # the reader guarantees this; defence in depth
            raise SkillArchiveError(err.SKILL_MD_MISSING, "SKILL.md not found")
        meta = parse_skill_md(
            skill_md.content, archive.wrapped_folder_name, archive_name
        )
        return archive, meta, skill_md.content

    @staticmethod
    def _find_identifier_conflict(
        session: Any,
        identifier: str,
        owner_id: str | None,
        *,
        exclude_prompt_id: int | None = None,
    ) -> SkillIdentifierConflictError | None:
        """Return the conflict if another skill of the owner holds ``identifier``.

        Callers must have taken ``SkillRepository.lock_identifier_scope`` first
        so the check and the write that follows are atomic. The error is
        returned, not raised, so the caller can leave its transaction cleanly
        instead of logging an expected rejection as a database failure.

        Returns:
            The conflict (identifier taken by a live skill or one in Trash), or
            None when the identifier is free.
        """
        holder = SkillRepository(session).find_identifier_holder(
            identifier, owner_id, exclude_prompt_id=exclude_prompt_id
        )
        if holder is None:
            return None
        prompt, in_trash = holder
        if in_trash:
            message = (
                f'The identifier "{identifier}" is held by the skill "{prompt.title}" '
                f"(id {prompt.id}), which is in Trash. Restore it from Trash, "
                "replace its archive after restoring it, or permanently delete it "
                "to free the identifier."
            )
        else:
            message = (
                f'The identifier "{identifier}" is already used by the skill '
                f'"{prompt.title}" (id {prompt.id}). Replace that skill\'s archive, '
                "or delete it and permanently delete it from Trash to free the identifier."
            )
        return SkillIdentifierConflictError(message, prompt.id, in_trash)

    def _store_archive(
        self,
        session: Any,
        prompt: Prompt,
        archive: ReadArchive,
        meta: SkillMetadata,
        archive_name: str,
        replace: bool,
    ) -> None:
        """Write files and the package row for ``prompt`` (inside the caller's transaction)."""
        repo = SkillRepository(session)
        if replace:
            repo.delete_files(prompt.id)
            session.expire(prompt, ["skill_files"])
        repo.insert_files(prompt.id, archive.files)
        repo.upsert_package(
            prompt.id,
            skill_identifier=meta.identifier,
            description=meta.description,
            total_bytes=sum(f.size for f in archive.files),
            file_count=len(archive.files),
            format_warnings=meta.warnings,
            source_archive_name=archive_name[:255],
            files_updated_at=datetime.now(UTC),
        )
        prompt.prompt = meta.text

    def import_skill(
        self,
        upload_bytes: bytes,
        archive_name: str,
        user: User | None,
        category: str | None = None,
        tags: str | list[str] | None = None,
        message: str | None = None,
    ) -> dict[str, Any]:
        """Import a skill from a zip archive (FR-004 to FR-011).

        Everything is stored in one transaction: if anything fails, nothing is.

        Args:
            upload_bytes: Raw bytes of the uploaded archive.
            archive_name: Original file name of the upload.
            user: The importing user (owner of the new skill).
            category: Optional category name.
            tags: Optional tags, comma-separated or a list.
            message: Optional change description for version 1; blank or
                omitted uses the default ``Import`` message.

        Returns:
            dict: The new skill as ``SkillDetail``.

        Raises:
            SkillArchiveError: The archive was rejected (nothing was stored).
            MessageTooLongError: The cleaned message exceeds 2000 characters
                (nothing was stored).
        """
        normalize_message(message)
        try:
            archive, meta, _ = self._read_and_parse(upload_bytes, archive_name)
        except SkillArchiveError as exc:
            self._audit_rejected("skill.import.rejected", archive_name, exc, user)
            raise

        owner_id = user.id if user else None
        with get_db_session() as session:
            SkillRepository(session).lock_identifier_scope(owner_id)
            conflict = self._find_identifier_conflict(
                session, meta.identifier, owner_id
            )
            if conflict is None:
                category_name = (
                    sanitize_text_field(
                        category, max_length=MAX_CATEGORY_LENGTH, allow_newlines=False
                    )
                    if category
                    else ""
                )
                category_obj = (
                    CategoryRepository(session).get_or_create(category_name)
                    if category_name
                    else None
                )
                tag_objects = (
                    TagRepository(session).get_or_create_many(split_tags(tags))
                    if tags
                    else []
                )
                prompt = PromptRepository(session).create_with_tags(
                    tag_objects,
                    title=meta.title,
                    prompt=meta.text,
                    category_id=category_obj.id if category_obj else None,
                    note="",
                    favorite=False,
                    legacy_public=False,
                    item_type="skill",
                    user_id=owner_id,
                    created_at=datetime.now(UTC),
                )
                self._store_archive(
                    session, prompt, archive, meta, archive_name, replace=False
                )
                session.flush()
                self._record_snapshot(
                    session,
                    prompt,
                    action="import",
                    semantic_version=resolve_semantic_version(
                        meta.metadata_version, None
                    ),
                    user=user,
                    message=message,
                )
                detail = self._detail(session, prompt)
                skill_id = prompt.id
        if conflict is not None:
            self._audit_rejected("skill.import.rejected", archive_name, conflict, user)
            raise conflict

        # Audit only once the transaction has committed (FR-025a).
        logging_service.log_audit_event(
            action="skill.import",
            resource_type="skill",
            resource_id=str(skill_id),
            actor=user.username if user else None,
            skill_identifier=meta.identifier,
            file_count=len(archive.files),
            total_bytes=detail["total_bytes"],
        )
        return detail

    # -------------------------------------------------------------------- read

    # ----------------------------------------------------------- version reads

    def _load_version(
        self, session: Any, prompt: Prompt, version_number: int
    ) -> SkillVersion:
        """Return one version of a loaded skill or raise ``VERSION_NOT_FOUND``."""
        version = SkillVersionRepository(session).get_version(prompt.id, version_number)
        if version is None:
            raise SkillLookupError(err.VERSION_NOT_FOUND, "Version not found")
        return version

    def _can_restore(self, prompt: Prompt, user: User | None) -> bool:
        """Whether the caller may restore this skill (owner-only, like write)."""
        if not _auth_enabled():
            return True
        return user is not None and prompt.user_id == user.id

    def list_versions(self, skill_id: int, user: User | None) -> list[dict[str, Any]]:
        """Return a skill's versions, newest first (read access)."""
        with get_db_session() as session:
            prompt = self._load_skill(session, skill_id, user, "read")
            versions = SkillVersionRepository(session).list_versions(prompt.id)
            return [skill_version_summary(v) for v in versions]

    def get_version_detail(
        self, skill_id: int, version_number: int, user: User | None
    ) -> dict[str, Any]:
        """Return one version with its metadata, ``SKILL.md`` and file list."""
        with get_db_session() as session:
            prompt = self._load_skill(session, skill_id, user, "read")
            repo = SkillVersionRepository(session)
            version = self._load_version(session, prompt, version_number)
            latest = repo.get_latest(prompt.id)
            return skill_version_detail(
                version,
                repo.list_files(version.id),
                is_current=latest is not None and latest.id == version.id,
                can_restore=self._can_restore(prompt, user),
            )

    def update_version_message(
        self,
        skill_id: int,
        version_number: int,
        message: str | None,
        user: User | None,
    ) -> dict[str, Any]:
        """Change the change description (``message``) of one version.

        Only ``skill_versions.message`` is written. The version number, the
        file snapshot, ``SKILL.md`` and every other metadata field are left
        untouched; the snapshot stays otherwise immutable.

        Args:
            skill_id: Skill id.
            version_number: Version whose message is edited.
            message: New message; cleaned with ``normalize_message`` and
                stored as ``None`` when blank.
            user: Acting user (owner only, like ``write`` access).

        Returns:
            dict: The updated version as ``SkillVersionDetail``.

        Raises:
            SkillLookupError: Unknown skill or version, or not allowed
                (``write`` access: owner only, even for administrators).
            ItemIsPromptError: The id is a prompt the caller can see.
            MessageTooLongError: The cleaned message exceeds 2000 characters.
        """
        with get_db_session() as session:
            prompt = self._load_skill(session, skill_id, user, "write")
            repo = SkillVersionRepository(session)
            version = self._load_version(session, prompt, version_number)
            # Clean the message only after the access checks, so a caller who
            # may not write learns nothing about the skill.
            version.message = normalize_message(message)
            session.flush()
            latest = repo.get_latest(prompt.id)
            detail = skill_version_detail(
                version,
                repo.list_files(version.id),
                is_current=latest is not None and latest.id == version.id,
                can_restore=self._can_restore(prompt, user),
            )

        # Audit only once the transaction has committed (FR-025a).
        logging_service.log_audit_event(
            action="skill.version.message.update",
            resource_type="skill",
            resource_id=str(skill_id),
            actor=user.username if user else None,
            skill_id=skill_id,
            version_number=version_number,
        )
        return detail

    def get_version_file_preview(
        self, skill_id: int, version_number: int, path: str, user: User | None
    ) -> dict[str, Any]:
        """Return a text preview of one file **as it was at a version**.

        Follows the same truncation rule as ``get_file_preview``; binary
        files return ``text=None`` and ``truncated=False``.
        """
        with get_db_session() as session:
            prompt = self._load_skill(session, skill_id, user, "read")
            version = self._load_version(session, prompt, version_number)
            file = SkillVersionRepository(session).get_file(version.id, path)
            if file is None:
                raise SkillLookupError(err.FILE_NOT_FOUND, "File not found")
            if not file.is_text:
                return {
                    "path": file.path,
                    "size": file.size,
                    "is_text": False,
                    "truncated": False,
                    "text": None,
                }
            limit = self._settings.text_preview_bytes
            content = bytes(file.content)
            text = content[:limit].decode("utf-8", errors="ignore")
            return {
                "path": file.path,
                "size": file.size,
                "is_text": True,
                "truncated": len(content) > limit,
                "text": text,
            }

    def export_version(
        self, skill_id: int, version_number: int, user: User | None
    ) -> SkillExport:
        """Build the standard-layout zip of one version (timestamp = its own)."""
        with get_db_session() as session:
            prompt = self._load_skill(session, skill_id, user, "read")
            version = self._load_version(session, prompt, version_number)
            repo = SkillVersionRepository(session)
            identifier = version.skill_identifier or "skill"
            stamp = version.files_updated_at or version.created_at
            archive = write_skill_archive(
                identifier, repo.iter_file_contents(version.id), stamp
            )
        size = archive.seek(0, 2)
        archive.seek(0)
        return SkillExport(identifier=identifier, archive=archive, size=size)

    def restore_version(
        self,
        skill_id: int,
        version_number: int,
        user: User | None,
        message: str | None = None,
    ) -> dict[str, Any]:
        """Restore a skill to a previous version's content (append-style).

        The target version's metadata and files are copied back into the
        current tables and a new version recording that state is appended.
        History is never rewritten, so the restored state gets its own version
        number. A skill in Trash is not visible here and cannot be restored
        until it is restored from Trash.

        Args:
            skill_id: Skill id.
            version_number: Version to copy back.
            user: Acting user (owner only).
            message: Optional change description for the new version; blank or
                omitted uses the default ``Restore version {n}`` message.

        Raises:
            SkillLookupError: Unknown skill or version, or not allowed
                (``write`` access: owner only, even for administrators).
            ItemIsPromptError: The id is a prompt the caller can see.
            SkillVersionLimitError: The skill already has ``SKILL_MAX_VERSIONS``
                versions.
            MessageTooLongError: The cleaned message exceeds 2000 characters.
        """
        with get_db_session() as session:
            prompt = self._load_skill(session, skill_id, user, "write")
            target = self._load_version(session, prompt, version_number)
            self._check_version_limit(session, prompt)
            # Refuse an over-long message before anything is changed; the
            # session rolls back, so the skill keeps its current files.
            normalize_message(message)
            source = SkillVersionRepository(session)
            live = SkillRepository(session)

            if live.get_package(prompt.id) is None:
                raise SkillLookupError(err.SKILL_NOT_FOUND, "Skill not found")
            live.delete_files(prompt.id)
            session.expire(prompt, ["skill_files"])

            for file in source.list_files(target.id):
                live.insert_files(
                    prompt.id,
                    [
                        _StoredFile(
                            path=file.path,
                            content=bytes(file.content),
                            size=file.size,
                            sha256=file.sha256,
                            is_text=bool(file.is_text),
                        )
                    ],
                )
            live.upsert_package(
                prompt.id,
                skill_identifier=target.skill_identifier,
                description=target.description,
                total_bytes=target.total_bytes,
                file_count=target.file_count,
                format_warnings=list(target.format_warnings or []),
                source_archive_name=target.source_archive_name,
                files_updated_at=target.files_updated_at,
            )
            prompt.title = target.title
            prompt.category_id = target.category_id
            prompt.note = target.note or ""
            prompt.favorite = bool(target.favorite)
            prompt.prompt = target.prompt or ""
            prompt.tags = TagRepository(session).get_or_create_many(
                list(target.tags or [])
            )
            prompt.updated_at = datetime.now(UTC)
            session.flush()
            session.refresh(prompt)
            self._record_snapshot(
                session,
                prompt,
                action="restore",
                semantic_version=target.semantic_version,
                user=user,
                message=message,
                version_context={"version_number": version_number},
            )
            detail = self._detail(session, prompt)

        # Audit only once the transaction has committed (FR-025a).
        logging_service.log_audit_event(
            action="skill.version.restore",
            resource_type="skill",
            resource_id=str(skill_id),
            actor=user.username if user else None,
            source_version=version_number,
            new_version=detail.get("current_version_number"),
            skill_identifier=detail.get("skill_identifier"),
            file_count=detail.get("file_count"),
            total_bytes=detail.get("total_bytes"),
        )
        return detail

    def get_skill_detail(self, skill_id: int, user: User | None) -> dict[str, Any]:
        """Return a skill's metadata, sanitised instructions and file list."""
        with get_db_session() as session:
            prompt = self._load_skill(session, skill_id, user, "read")
            return self._detail(session, prompt)

    def get_file_preview(
        self, skill_id: int, path: str, user: User | None
    ) -> dict[str, Any]:
        """Return a text preview of one file (FR-016).

        Text is cut to ``SKILL_TEXT_PREVIEW_BYTES`` at a character boundary.
        Binary files return ``text=None`` and ``truncated=False``.
        """
        with get_db_session() as session:
            self._load_skill(session, skill_id, user, "read")
            file = SkillRepository(session).get_file(skill_id, path)
            if file is None:
                raise SkillLookupError(err.FILE_NOT_FOUND, "File not found")
            if not file.is_text:
                return {
                    "path": file.path,
                    "size": file.size,
                    "is_text": False,
                    "truncated": False,
                    "text": None,
                }
            limit = self._settings.text_preview_bytes
            content = bytes(file.content)
            text = content[:limit].decode("utf-8", errors="ignore")
            return {
                "path": file.path,
                "size": file.size,
                "is_text": True,
                "truncated": len(content) > limit,
                "text": text,
            }

    def get_file_raw(self, skill_id: int, path: str, user: User | None) -> RawFile:
        """Return the exact bytes of one stored file (FR-018)."""
        with get_db_session() as session:
            self._load_skill(session, skill_id, user, "read")
            file = SkillRepository(session).get_file(skill_id, path)
            if file is None:
                raise SkillLookupError(err.FILE_NOT_FOUND, "File not found")
            return RawFile(path=file.path, content=bytes(file.content))

    def export_skill(self, skill_id: int, user: User | None) -> SkillExport:
        """Build the standard-layout ``<identifier>.zip`` for a skill (FR-019).

        The archive is built per request from the stored bytes and never
        stored. Files are read one at a time and written straight into a
        spooled temporary file.
        """
        with get_db_session() as session:
            prompt = self._load_skill(session, skill_id, user, "read")
            repo = SkillRepository(session)
            package = repo.get_package(prompt.id)
            identifier = package.skill_identifier if package else "skill"
            stamp = package.files_updated_at if package else datetime.now(UTC)
            archive = write_skill_archive(
                identifier, repo.iter_file_contents(prompt.id), stamp
            )
        size = archive.seek(0, 2)
        archive.seek(0)
        return SkillExport(identifier=identifier, archive=archive, size=size)

    # ------------------------------------------------------------------ manage

    def update_skill_metadata(
        self, skill_id: int, request: Any, user: User | None
    ) -> dict[str, Any]:
        """Edit title, category, tags, note or favorite. Never creates a version.

        Args:
            skill_id: Skill id.
            request: A ``SkillUpdateRequest``; only fields present are applied.
            user: Acting user; must own the skill (administrators too).
        """
        fields = request.model_fields_set
        with get_db_session() as session:
            prompt = self._load_skill(session, skill_id, user, "write")
            if "title" in fields and request.title is not None:
                prompt.title = sanitize_text_field(
                    request.title, max_length=MAX_TITLE_LENGTH, allow_newlines=False
                )
            if "category" in fields:
                name = (
                    sanitize_text_field(
                        request.category,
                        max_length=MAX_CATEGORY_LENGTH,
                        allow_newlines=False,
                    )
                    if request.category
                    else ""
                )
                prompt.category_id = (
                    CategoryRepository(session).get_or_create(name).id if name else None
                )
            if "tags" in fields and request.tags is not None:
                prompt.tags = TagRepository(session).get_or_create_many(
                    split_tags(request.tags)
                )
            if "note" in fields and request.note is not None:
                prompt.note = sanitize_text_field(
                    request.note, max_length=MAX_NOTE_LENGTH, allow_newlines=True
                )
            if "favorite" in fields and request.favorite is not None:
                prompt.favorite = request.favorite
            prompt.updated_at = datetime.now(UTC)
            session.flush()
            session.refresh(prompt)
            return self._detail(session, prompt)

    def replace_skill_archive(
        self,
        skill_id: int,
        upload_bytes: bytes,
        archive_name: str,
        user: User | None,
        message: str | None = None,
    ) -> dict[str, Any]:
        """Replace a skill's files with a new archive (FR-022).

        The archive is read and checked before the database is touched, then
        the swap happens in one transaction: either every file is replaced or
        none is. Title, note, favorite, category and tags are kept; the
        description and identifier are refreshed from the new ``SKILL.md``.

        A new version snapshot is appended. Skills created before versioning
        get their current state written as version 1 first (lazy backfill).

        Args:
            skill_id: Skill id.
            upload_bytes: Raw bytes of the uploaded archive.
            archive_name: Original file name of the upload.
            user: Acting user (owner only).
            message: Optional change description for the new version; blank or
                omitted uses the default ``Replace files`` message.

        Raises:
            SkillLookupError: Unknown or not owned by the caller.
            SkillArchiveError: The archive was rejected (skill is unchanged).
            SkillVersionLimitError: The skill already has ``SKILL_MAX_VERSIONS``
                versions; nothing changed.
            MessageTooLongError: The cleaned message exceeds 2000 characters.
        """
        with get_db_session() as session:
            owner_id = self._load_skill(session, skill_id, user, "write").user_id
        # Refuse an over-long message before the archive is read or stored.
        normalize_message(message)

        try:
            archive, meta, _ = self._read_and_parse(upload_bytes, archive_name)
        except SkillArchiveError as exc:
            self._audit_rejected(
                "skill.replace.rejected", archive_name, exc, user, skill_id
            )
            raise

        with get_db_session() as session:
            # Lock the skill's owner scope, the one the conflict check below
            # reads, so a concurrent import by that owner is serialised too.
            SkillRepository(session).lock_identifier_scope(owner_id)
            prompt = self._load_skill(session, skill_id, user, "write")
            package = SkillRepository(session).get_package(skill_id)
            # Keeping the current identifier is always allowed, even when a
            # legacy duplicate exists; only a change must land on a free one.
            conflict = (
                None
                if package is not None and package.skill_identifier == meta.identifier
                else self._find_identifier_conflict(
                    session, meta.identifier, owner_id, exclude_prompt_id=skill_id
                )
            )
            if conflict is None:
                latest = SkillVersionRepository(session).get_latest(prompt.id)
                self._check_version_limit(session, prompt)
                # Existing skills with no history: snapshot the current state as
                # version 1 before the change, so the first replace can be undone.
                if latest is None:
                    self._backfill_initial_version(session, prompt, user)
                    latest = SkillVersionRepository(session).get_latest(prompt.id)
                    self._check_version_limit(session, prompt)
                previous_semantic = latest.semantic_version if latest else None
                self._store_archive(
                    session, prompt, archive, meta, archive_name, replace=True
                )
                prompt.updated_at = datetime.now(UTC)
                session.flush()
                session.refresh(prompt)
                self._record_snapshot(
                    session,
                    prompt,
                    action="replace",
                    semantic_version=resolve_semantic_version(
                        meta.metadata_version, previous_semantic
                    ),
                    user=user,
                    message=message,
                )
                detail = self._detail(session, prompt)
        if conflict is not None:
            self._audit_rejected(
                "skill.replace.rejected", archive_name, conflict, user, skill_id
            )
            raise conflict

        # Audit only once the transaction has committed (FR-025a).
        logging_service.log_audit_event(
            action="skill.replace",
            resource_type="skill",
            resource_id=str(skill_id),
            actor=user.username if user else None,
            skill_identifier=meta.identifier,
            file_count=len(archive.files),
            total_bytes=detail["total_bytes"],
        )
        return detail

    def delete_skill(
        self, skill_id: int, user: User | None, binding: str | None = None
    ) -> str:
        """Move a skill to Trash with its package and files intact."""
        with get_db_session() as session:
            service = TrashService(session)
            service.prompts.lock_for_trash_write()
            service.prompts.lock_trash_targets([skill_id], in_trash=False)
            prompt = self._load_skill(session, skill_id, user, "delete")
            operation_id = service.stage_move([prompt], user, binding)
        with get_db_session() as session:
            publish_trash_audits(session)
        return operation_id
