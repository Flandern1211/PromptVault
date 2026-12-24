# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""SkillVersionFile model: one stored file of a skill version snapshot."""

from typing import TYPE_CHECKING

from sqlalchemy import (
    BigInteger,
    ForeignKey,
    Index,
    LargeBinary,
    String,
    UniqueConstraint,
    false,
)
from sqlalchemy.orm import Mapped, deferred, mapped_column, relationship

from src.db.base import Base

if TYPE_CHECKING:
    from src.db.models.skill_version import SkillVersion


class SkillVersionFile(Base):
    """One file of a skill as it was at a given version.

    Mirrors ``skill_files`` so a version can be previewed, downloaded and
    restored without touching the live tables. ``content`` is deferred for the
    same reason as in ``SkillFile``: listings never load file bytes.

    Attributes:
        id: Surrogate primary key.
        version_id: Parent ``skill_versions.id`` (cascades on delete).
        path: Path relative to the skill root, ``/``-separated, NFC-normalised.
        path_folded: ``path.casefold()``; enforces case-insensitive uniqueness.
        size: Length of ``content`` in bytes.
        sha256: Lowercase hex digest of ``content``.
        is_text: True when the content has no NUL byte and is valid UTF-8.
        content: The exact bytes from the archive.
    """

    __tablename__ = "skill_version_files"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    version_id: Mapped[int] = mapped_column(
        ForeignKey("skill_versions.id", ondelete="CASCADE"), nullable=False
    )
    path: Mapped[str] = mapped_column(String(1024), nullable=False)
    path_folded: Mapped[str] = mapped_column(String(1024), nullable=False)
    size: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    is_text: Mapped[bool] = mapped_column(
        nullable=False, default=False, server_default=false()
    )
    content: Mapped[bytes] = deferred(mapped_column(LargeBinary, nullable=False))

    version: Mapped["SkillVersion"] = relationship(
        "SkillVersion", back_populates="files"
    )

    __table_args__ = (
        UniqueConstraint(
            "version_id", "path_folded", name="uq_skill_version_files_version_path"
        ),
        Index("idx_skill_version_files_version", "version_id"),
    )

    def __repr__(self) -> str:
        return f"<SkillVersionFile(version_id={self.version_id}, path='{self.path}')>"
