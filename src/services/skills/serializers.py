# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Plain-dict serialisation of skills, shared by the list and detail paths.

Kept free of web-layer imports so the service and the prompt routers can both
use it. The shapes match ``SkillSummary`` and ``SkillDetail`` in
contracts/skills-api.md.
"""

from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from src.db.models import (
        Prompt,
        SkillFile,
        SkillPackage,
        SkillVersion,
        SkillVersionFile,
    )


def skill_summary_dict(
    prompt: "Prompt",
    package: "SkillPackage | None",
    *,
    latest: "SkillVersion | None" = None,
) -> dict[str, Any]:
    """Build the ``SkillSummary`` dict for a skill row (no ``prompt`` body).

    Args:
        prompt: The ``prompts`` row (``item_type='skill'``).
        package: Its ``skill_packages`` row, or None if missing.
        latest: The skill's latest ``skill_versions`` row, or None when the
            skill has no history yet. Callers that render many skills should
            look these up in one batch (see
            ``SkillVersionRepository.latest_by_prompt_ids``) and pass the
            per-skill row here so no N+1 query is introduced.

    Returns:
        dict: Summary fields; deliberately omits the ``SKILL.md`` text.
    """
    return {
        "id": prompt.id,
        "item_type": "skill",
        "title": prompt.title,
        "skill_identifier": package.skill_identifier if package else "",
        "description": package.description if package else None,
        "category": prompt.category.name if prompt.category else "",
        "category_color": prompt.category.color if prompt.category else None,
        "tags": [tag.name for tag in prompt.tags] if prompt.tags else [],
        "tag_colors": (
            {tag.name: tag.color for tag in prompt.tags} if prompt.tags else {}
        ),
        "favorite": prompt.favorite,
        "file_count": package.file_count if package else 0,
        "total_bytes": package.total_bytes if package else 0,
        "format_warnings": list(package.format_warnings) if package else [],
        "user_id": prompt.user_id,
        "created_at": prompt.created_at.isoformat() if prompt.created_at else None,
        "updated_at": prompt.updated_at.isoformat() if prompt.updated_at else None,
        "current_version_number": latest.version_number if latest else None,
        "latest_semantic_version": latest.semantic_version if latest else None,
    }


def skill_file_entry(file: "SkillFile") -> dict[str, Any]:
    """Build one ``SkillFileEntry`` (metadata only, never the content)."""
    return {
        "path": file.path,
        "size": file.size,
        "is_text": bool(file.is_text),
        "sha256": file.sha256,
    }


def skill_version_summary(version: "SkillVersion") -> dict[str, Any]:
    """Build the list-entry dict for one skill version (no files, no body)."""
    return {
        "version_number": version.version_number,
        "version_id": version.version_id,
        "parent_version_number": version.parent_version_number,
        "semantic_version": version.semantic_version,
        "author": version.author,
        "message": version.message,
        "created_at": version.created_at.isoformat() if version.created_at else None,
        "file_count": version.file_count,
        "total_bytes": version.total_bytes,
        "title": version.title,
        "source_archive_name": version.source_archive_name,
    }


def skill_version_file_entry(file: "SkillVersionFile") -> dict[str, Any]:
    """Build one file entry of a version (metadata only)."""
    return {
        "path": file.path,
        "size": file.size,
        "is_text": bool(file.is_text),
        "sha256": file.sha256,
    }


def skill_version_detail(
    version: "SkillVersion",
    files: list["SkillVersionFile"],
    *,
    is_current: bool,
    can_restore: bool,
) -> dict[str, Any]:
    """Build the full detail dict of one version, including files and SKILL.md.

    Args:
        version: The version row.
        files: Its files, ordered by path (content not loaded).
        is_current: True when this is the skill's latest version.
        can_restore: Whether the caller may restore this version.
    """
    detail = skill_version_summary(version)
    detail.update(
        {
            "description": version.description,
            "skill_identifier": version.skill_identifier,
            "category_id": version.category_id,
            "note": version.note or "",
            "tags": list(version.tags or []),
            "favorite": bool(version.favorite),
            "format_warnings": list(version.format_warnings or []),
            "files_updated_at": (
                version.files_updated_at.isoformat()
                if version.files_updated_at
                else None
            ),
            "skill_md": version.prompt or "",
            "files": [skill_version_file_entry(f) for f in files],
            "is_current": is_current,
            "can_restore": can_restore,
        }
    )
    return detail
