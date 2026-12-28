# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Data access for ``skill_versions`` and ``skill_version_files``.

Version rows are append-only: this repository only inserts and reads them.
File contents are deferred, so listing versions and their files never loads
bytes; they are read one file at a time for previews, downloads and restores.
"""

from collections.abc import Iterable, Iterator
from datetime import datetime
from typing import Protocol
from uuid import uuid4

from sqlalchemy import func
from sqlalchemy.orm import Session, undefer

from src.db.models import SkillVersion, SkillVersionFile


class VersionFileData(Protocol):
    """Structural type for a file to snapshot (matches ``ArchiveFile``)."""

    @property
    def path(self) -> str: ...

    @property
    def content(self) -> bytes: ...

    @property
    def size(self) -> int: ...

    @property
    def sha256(self) -> str: ...

    @property
    def is_text(self) -> bool: ...


class SkillVersionRepository:
    """Repository for skill version snapshots and their files."""

    def __init__(self, session: Session):
        """Initialize SkillVersionRepository.

        Args:
            session: Database session
        """
        self.session = session

    # ------------------------------------------------------------------ read

    def get_latest(self, prompt_id: int) -> SkillVersion | None:
        """Return the skill's highest version row, or None if it has none."""
        return (
            self.session.query(SkillVersion)
            .filter(SkillVersion.prompt_id == prompt_id)
            .order_by(SkillVersion.version_number.desc())
            .first()
        )

    def latest_by_prompt_ids(
        self, prompt_ids: Iterable[int]
    ) -> dict[int, SkillVersion]:
        """Return each skill's latest version row, keyed by ``prompt_id``.

        One query for the whole page: it joins the rows on a
        ``max(version_number) GROUP BY prompt_id`` subquery, so listing many
        skills does not issue one query per skill (no N+1). Skills without any
        version are simply absent from the result.

        Args:
            prompt_ids: Skill ids to look up (duplicates are fine).

        Returns:
            dict: ``{prompt_id: SkillVersion}`` for the ids that have history.
        """
        ids = {int(prompt_id) for prompt_id in prompt_ids}
        if not ids:
            return {}
        newest = (
            self.session.query(
                SkillVersion.prompt_id.label("prompt_id"),
                func.max(SkillVersion.version_number).label("max_number"),
            )
            .filter(SkillVersion.prompt_id.in_(ids))
            .group_by(SkillVersion.prompt_id)
            .subquery()
        )
        rows = (
            self.session.query(SkillVersion)
            .join(
                newest,
                (SkillVersion.prompt_id == newest.c.prompt_id)
                & (SkillVersion.version_number == newest.c.max_number),
            )
            .all()
        )
        return {version.prompt_id: version for version in rows}

    def count_versions(self, prompt_id: int) -> int:
        """Return how many versions a skill has."""
        return (
            self.session.query(SkillVersion)
            .filter(SkillVersion.prompt_id == prompt_id)
            .count()
        )

    def list_versions(self, prompt_id: int) -> list[SkillVersion]:
        """List a skill's versions, newest first."""
        return (
            self.session.query(SkillVersion)
            .filter(SkillVersion.prompt_id == prompt_id)
            .order_by(SkillVersion.version_number.desc())
            .all()
        )

    def get_version(self, prompt_id: int, version_number: int) -> SkillVersion | None:
        """Return one version of a skill, or None."""
        return (
            self.session.query(SkillVersion)
            .filter(
                SkillVersion.prompt_id == prompt_id,
                SkillVersion.version_number == version_number,
            )
            .first()
        )

    def list_files(self, version_pk: int) -> list[SkillVersionFile]:
        """List a version's files ordered by path, without loading ``content``."""
        return (
            self.session.query(SkillVersionFile)
            .filter(SkillVersionFile.version_id == version_pk)
            .order_by(SkillVersionFile.path_folded, SkillVersionFile.path)
            .all()
        )

    def get_file(self, version_pk: int, path: str) -> SkillVersionFile | None:
        """Return one file of a version with ``content`` loaded, or None."""
        return (
            self.session.query(SkillVersionFile)
            .options(undefer(SkillVersionFile.content))
            .filter(
                SkillVersionFile.version_id == version_pk,
                SkillVersionFile.path == path,
            )
            .first()
        )

    def iter_file_contents(self, version_pk: int) -> Iterator[tuple[str, bytes]]:
        """Yield ``(path, content)`` one file at a time, ordered by path."""
        rows = (
            self.session.query(SkillVersionFile.id, SkillVersionFile.path)
            .filter(SkillVersionFile.version_id == version_pk)
            .order_by(SkillVersionFile.path_folded, SkillVersionFile.path)
            .all()
        )
        for file_id, path in rows:
            content = (
                self.session.query(SkillVersionFile.content)
                .filter(SkillVersionFile.id == file_id)
                .scalar()
            )
            yield path, bytes(content)

    # ----------------------------------------------------------------- write

    def create_version(
        self,
        prompt_id: int,
        *,
        title: str,
        description: str | None,
        skill_identifier: str,
        category_id: int | None,
        note: str | None,
        tags: list[str],
        favorite: bool,
        file_count: int,
        total_bytes: int,
        format_warnings: list[str],
        source_archive_name: str,
        files_updated_at: datetime,
        prompt_text: str,
        semantic_version: str | None,
        author: str,
        message: str,
        created_at: datetime,
    ) -> SkillVersion:
        """Append a version row with the next version number.

        The version number is ``latest + 1`` (1 for the first version).
        ``UNIQUE(prompt_id, version_number)`` guards against concurrent
        writers allocating the same number.
        """
        latest = self.get_latest(prompt_id)
        version = SkillVersion(
            prompt_id=prompt_id,
            version_number=(latest.version_number + 1) if latest else 1,
            version_id=str(uuid4()),
            parent_version_number=latest.version_number if latest else None,
            semantic_version=semantic_version,
            title=title,
            description=description,
            skill_identifier=skill_identifier,
            category_id=category_id,
            note=note,
            tags=list(tags),
            favorite=bool(favorite),
            file_count=file_count,
            total_bytes=total_bytes,
            format_warnings=list(format_warnings),
            source_archive_name=source_archive_name,
            files_updated_at=files_updated_at,
            prompt=prompt_text,
            author=author,
            message=message,
            created_at=created_at,
        )
        self.session.add(version)
        self.session.flush()
        return version

    def insert_files(self, version_pk: int, files: Iterable[VersionFileData]) -> int:
        """Insert files for a version and return how many were added."""
        count = 0
        for file in files:
            self.session.add(
                SkillVersionFile(
                    version_id=version_pk,
                    path=file.path,
                    path_folded=file.path.casefold(),
                    size=file.size,
                    sha256=file.sha256,
                    is_text=file.is_text,
                    content=file.content,
                )
            )
            count += 1
        self.session.flush()
        return count
