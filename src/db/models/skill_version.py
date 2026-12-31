# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""SkillVersion model: one immutable snapshot of a skill's content.

A version records the complete state of a skill after a content-changing
operation (import, archive replacement or restore). Each version is
append-only: later operations add new rows and never rewrite old ones. The
skill's current state stays in ``prompts``, ``skill_packages`` and
``skill_files``; the version tables hold history only.
"""

from datetime import datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    false,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.db.base import Base

if TYPE_CHECKING:
    from src.db.models.category import Category
    from src.db.models.prompt import Prompt
    from src.db.models.skill_version_file import SkillVersionFile


class SkillVersion(Base):
    """A skill's state at one point in time, with all of its files.

    Attributes:
        id: Surrogate primary key.
        prompt_id: Parent skill (cascades on delete).
        version_number: 1-based sequence within the skill, never reused.
        version_id: UUID exposed by the API.
        parent_version_number: Previous version number, or None for version 1.
        semantic_version: ``MAJOR.MINOR.PATCH`` from ``metadata.version`` or
            carried forward; None when the skill never declared one.
        title: ``prompts.title`` at this version.
        description: ``skill_packages.description`` at this version.
        skill_identifier: ``skill_packages.skill_identifier`` at this version.
        category_id: ``prompts.category_id`` at this version.
        note: ``prompts.note`` at this version.
        tags: Tag names at this version (denormalised JSON array).
        favorite: ``prompts.favorite`` at this version.
        file_count: Number of files in this version.
        total_bytes: Sum of file sizes in this version.
        format_warnings: Warning codes recorded for this version's archive.
        source_archive_name: Name of the archive this version came from.
        files_updated_at: ``skill_packages.files_updated_at`` at this version.
        prompt: The ``SKILL.md`` text at this version.
        author: Username that performed the change (``anonymous`` in anonymous
            mode).
        message: Short description of the change, up to 2000 characters.
            Editable on its own; the rest of the snapshot is immutable.
        created_at: When this version row was created.
    """

    __tablename__ = "skill_versions"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    prompt_id: Mapped[int] = mapped_column(
        ForeignKey("prompts.id", ondelete="CASCADE"), nullable=False
    )
    version_number: Mapped[int] = mapped_column(nullable=False)
    version_id: Mapped[str] = mapped_column(String(36), nullable=False)
    parent_version_number: Mapped[int | None] = mapped_column(nullable=True)
    semantic_version: Mapped[str | None] = mapped_column(String(20), nullable=True)

    # Snapshot of the skill's metadata at this version
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    skill_identifier: Mapped[str] = mapped_column(String(64), nullable=False)
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    tags: Mapped[list[Any]] = mapped_column(JSON, nullable=False, default=list)
    favorite: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    file_count: Mapped[int] = mapped_column(nullable=False, default=0)
    total_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    format_warnings: Mapped[list[Any]] = mapped_column(
        JSON, nullable=False, default=list
    )
    source_archive_name: Mapped[str] = mapped_column(String(255), nullable=False)
    files_updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )

    # The SKILL.md text itself, for quick inspection
    prompt: Mapped[str] = mapped_column(Text, nullable=False, default="")

    author: Mapped[str] = mapped_column(String(100), nullable=False)
    message: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )

    parent_prompt: Mapped["Prompt"] = relationship(
        "Prompt", back_populates="skill_versions"
    )
    category: Mapped["Category | None"] = relationship("Category")
    files: Mapped[list["SkillVersionFile"]] = relationship(
        "SkillVersionFile",
        back_populates="version",
        cascade="all, delete-orphan",
    )

    __table_args__ = (
        UniqueConstraint(
            "prompt_id", "version_number", name="uq_skill_versions_prompt_number"
        ),
        UniqueConstraint("version_id", name="uq_skill_versions_version_id"),
        Index("idx_skill_versions_prompt", "prompt_id"),
        Index("idx_skill_versions_created", "created_at"),
    )

    def __repr__(self) -> str:
        return (
            f"<SkillVersion(prompt_id={self.prompt_id}, "
            f"version={self.version_number}, version_id='{self.version_id[:8]}...')>"
        )
