# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

import csv
from typing import TYPE_CHECKING, Any

from src.db.repositories.prompt_repository import PromptRepository
from src.db.session import get_db_session
from src.services.exceptions import BackupError, DataPersistenceError, ImportExportError
from src.services.logging_service import logging_service
from src.services.trash_service import publish_trash_audits
from src.web.models.enums import ImportMode

if TYPE_CHECKING:
    from src.services.backup_service_db import BackupService
    from src.services.prompt_data_service_db import PromptDataService

logger = logging_service.get_logger(__name__)

# Trailing column that marks files written with formula escaping. Only rows
# carrying it are decoded on import, so older or third-party CSVs keep a
# literal leading apostrophe.
_CSV_ESCAPE_COLUMN = "escaped"

_CSV_FORMULA_TRIGGERS = ("=", "+", "-", "@", "\t", "\r")


def _csv_escape(value: str) -> str:
    """Neutralise spreadsheet formulas by prefixing ``'`` (CSV injection).

    Values that already begin with ``'`` followed by a trigger are prefixed too,
    so :func:`_csv_unescape` restores every value exactly.
    """
    if value.lstrip("'").startswith(_CSV_FORMULA_TRIGGERS):
        return "'" + value
    return value


def _csv_unescape(value: str) -> str:
    """Reverse :func:`_csv_escape`."""
    if value.startswith("'") and value.lstrip("'").startswith(_CSV_FORMULA_TRIGGERS):
        return value[1:]
    return value


def _csv_cell(row: dict[str, Any], name: str, escaped: bool) -> str:
    """Read a CSV cell, decoding the escape before trimming whitespace."""
    value = row.get(name) or ""
    return (_csv_unescape(value) if escaped else value).strip()


class ImportRowLimitExceeded(Exception):
    """The import contains too many records."""


class PromptImportExportService:
    """Service for handling prompt import and export operations."""

    def __init__(self):
        """Initialize the PromptImportExportService."""
        pass

    def ingest_prompts(
        self,
        prompts: list[dict[str, Any]],
        mode: ImportMode,
        data_service: "PromptDataService",
        backup_service: "BackupService",
        user_id: str | None = None,
        visible_to_user_id: str | None = None,
    ) -> int:
        """Persist imported prompts and return the number added.

        New prompts belong to ``user_id`` (the system user when None). Merge
        mode compares titles only against what ``visible_to_user_id`` can see.
        Authorizing Replace mode is the caller's responsibility.
        """
        # Legacy exports used this exact name for Uncategorized prompts.
        prompts = [
            (
                {**data, "category": None}
                if data.get("category") in (None, "", "No category")
                else data
            )
            for data in prompts
        ]
        if mode == ImportMode.REPLACE:
            return self._replace_prompts(prompts, data_service, backup_service, user_id)

        added_count = 0
        for data in prompts:
            if mode == ImportMode.MERGE and any(
                prompt.get("data", {}).get("title") == data.get("title")
                for prompt in data_service.load_prompts(visible_to_user_id).values()
            ):
                continue
            data_service.add_new_prompt(data, user_id)
            added_count += 1
        return added_count

    def _replace_prompts(
        self,
        prompts: list[dict[str, Any]],
        data_service: "PromptDataService",
        backup_service: "BackupService",
        user_id: str | None,
    ) -> int:
        if not prompts:
            raise ImportExportError(
                "Replace import requires at least one prompt.",
                user_message="The file contains no prompts to replace.",
            )

        backup_id = backup_service.create_backup("pre_replace_import")
        if not backup_id:
            raise BackupError("Could not create the pre-import backup.")
        logging_service.get_audit_logger().info(
            "Automatic backup created before replace import",
            extra={
                "event": "backup.auto",
                "action": "backup_before_replace_import",
                "resource_id": "import",
                "backup_id": backup_id,
            },
        )

        failure_event = "import.replace.failure"
        try:
            with get_db_session() as session:
                PromptRepository(session).lock_for_replacement()
                failure_event = "prompts.clear.failure"
                data_service.stage_replace_to_trash(session, user_id)
                failure_event = "prompt.create.failure"
                created = [
                    data_service.stage_new_prompt(session, data, user_id)
                    for data in prompts
                ]
                failure_event = "import.replace.failure"
        except Exception as exc:
            logger.error(
                "Failed to write replacement prompts",
                extra={"event": failure_event, "error_type": type(exc).__name__},
            )
            raise DataPersistenceError("Unable to replace prompts.") from exc

        data_service._reset_state()
        with get_db_session() as session:
            publish_trash_audits(session)
        for prompt_id, details in created:
            data_service.audit_prompt_creation(prompt_id, details)
        return len(created)

    def export_to_csv(
        self, file_path: str, prompts: list[tuple[int, dict[str, Any]]]
    ) -> bool:
        """
        Export prompts to CSV format.

        Args:
            file_path (str): Path to the output file
            prompts (List[Tuple[int, Dict[str, Any]]]): List of prompts to export

        Returns:
            bool: True if successful, False otherwise
        """
        try:
            with open(file_path, "w", newline="", encoding="utf-8") as csvfile:
                fieldnames = [
                    "title",
                    "prompt",
                    "note",
                    "category",
                    "tags",
                    "favorite",
                    _CSV_ESCAPE_COLUMN,
                ]
                writer = csv.DictWriter(csvfile, fieldnames=fieldnames)
                writer.writeheader()

                for _prompt_id, prompt_info in prompts:
                    data = prompt_info["data"]
                    row = {
                        "title": _csv_escape(data.get("title", "") or ""),
                        "prompt": _csv_escape(data.get("prompt", "") or ""),
                        "note": _csv_escape(data.get("note", "") or ""),
                        "category": _csv_escape(data.get("category") or ""),
                        "tags": _csv_escape(", ".join(data.get("tags", []))),
                        "favorite": "Yes" if data.get("favorite", False) else "No",
                        _CSV_ESCAPE_COLUMN: "Yes",
                    }
                    writer.writerow(row)
            return True
        except Exception as exc:
            logger.error(
                "Failed to export prompts to CSV",
                extra={"event": "prompts.export.csv.failure", "resource_id": file_path},
                exc_info=exc,
            )
            raise ImportExportError(
                "Failed to export prompts to CSV.",
                context={"file_path": file_path},
            ) from exc

    def export_to_markdown(
        self, file_path: str, prompts: list[tuple[int, dict[str, Any]]]
    ) -> bool:
        """
        Export prompts to Markdown format.

        Args:
            file_path (str): Path to the output file
            prompts (List[Tuple[int, Dict[str, Any]]]): List of prompts to export

        Returns:
            bool: True if successful, False otherwise
        """
        try:
            with open(file_path, "w", encoding="utf-8", newline="\n") as mdfile:
                for _prompt_id, prompt_info in prompts:
                    data = prompt_info["data"]
                    mdfile.write(f"# {data.get('title', 'Untitled')}\n\n")
                    mdfile.write(f"**Category:** {data.get('category') or ''}\n")
                    mdfile.write(f"**Tags:** {', '.join(data.get('tags', []))}\n")
                    mdfile.write(
                        f"**Favorite:** {'Yes' if data.get('favorite', False) else 'No'}\n\n"
                    )
                    mdfile.write("## Prompt\n")
                    mdfile.write(f"{data.get('prompt', '')}\n\n")
                    if data.get("note"):
                        mdfile.write("## Note\n")
                        mdfile.write(f"{data.get('note', '')}\n\n")
                    mdfile.write("---\n\n")  # Separator
            return True
        except Exception as exc:
            logger.error(
                "Failed to export prompts to Markdown",
                extra={
                    "event": "prompts.export.markdown.failure",
                    "resource_id": file_path,
                },
                exc_info=exc,
            )
            raise ImportExportError(
                "Failed to export prompts to Markdown.",
                context={"file_path": file_path},
            ) from exc

    def import_from_csv(
        self, file_path: str, *, max_rows: int | None = None
    ) -> list[dict[str, Any]]:
        """
        Import prompts from CSV format.

        Args:
            file_path (str): Path to the input file

        Returns:
            List[Dict[str, Any]]: List of imported prompts
        """
        prompts = []
        try:
            with open(file_path, newline="", encoding="utf-8") as csvfile:
                reader = csv.DictReader(csvfile)
                for row_number, row in enumerate(reader, 1):
                    if max_rows is not None and row_number > max_rows:
                        raise ImportRowLimitExceeded
                    try:
                        escaped = (
                            row.get(_CSV_ESCAPE_COLUMN) or ""
                        ).strip().lower() == "yes"

                        title = _csv_cell(row, "title", escaped)
                        prompt_text = _csv_cell(row, "prompt", escaped)
                        if not title and not prompt_text:
                            continue  # Skip completely empty rows

                        favorite_raw = (row.get("favorite") or "No").strip().lower()
                        favorite = favorite_raw in ("yes", "true", "1")

                        tags_field = _csv_cell(row, "tags", escaped)
                        tags = (
                            [tag.strip() for tag in tags_field.split(",")]
                            if tags_field
                            else []
                        )

                        category = _csv_cell(row, "category", escaped)
                        note = _csv_cell(row, "note", escaped)

                        prompts.append(
                            {
                                "title": title,
                                "prompt": prompt_text,
                                "note": note,
                                "category": category,
                                "tags": tags,
                                "favorite": favorite,
                            }
                        )
                    except Exception as row_error:
                        logger.warning(
                            "Skipping malformed CSV row",
                            extra={
                                "event": "prompts.import.csv.warning",
                                "resource_id": file_path,
                            },
                            exc_info=row_error,
                        )
                        continue
        except ImportRowLimitExceeded:
            raise
        except FileNotFoundError as exc:
            logger.error(
                "CSV import file not found",
                extra={
                    "event": "prompts.import.csv.not_found",
                    "resource_id": file_path,
                },
                exc_info=exc,
            )
            return prompts
        except Exception as exc:
            logger.error(
                "Failed to import prompts from CSV",
                extra={"event": "prompts.import.csv.failure", "resource_id": file_path},
                exc_info=exc,
            )
            raise ImportExportError(
                "Failed to import prompts from CSV.",
                context={"file_path": file_path},
            ) from exc
        return prompts

    def import_from_markdown(
        self, file_path: str, *, max_rows: int | None = None
    ) -> list[dict[str, Any]]:
        """
        Import prompts from Markdown format.

        Args:
            file_path (str): Path to the input file

        Returns:
            List[Dict[str, Any]]: List of imported prompts
        """
        prompts = []
        try:
            with open(file_path, encoding="utf-8") as mdfile:
                content = mdfile.read()
                # Split by '---' separator, then process each block
                blocks = content.split("---")
                row_count = 0
                for block in blocks:
                    if not block.strip():
                        continue

                    row_count += 1
                    if max_rows is not None and row_count > max_rows:
                        raise ImportRowLimitExceeded
                    lines = block.strip().split("\n")
                    current_prompt: dict[str, Any] = {
                        "title": "",
                        "prompt": "",
                        "note": "",
                        "category": "",
                        "tags": [],
                        "favorite": False,
                    }
                    current_section = None

                    for line in lines:
                        line = line.strip()
                        if not line:
                            continue

                        if line.startswith("# "):  # Title
                            current_prompt["title"] = line[2:].strip()
                            current_section = "title"
                        elif line.startswith("## Prompt"):
                            current_section = "prompt"
                        elif line.startswith("## Note"):
                            current_section = "note"
                        elif line.startswith("**Category:**"):
                            current_prompt["category"] = line.replace(
                                "**Category:**", ""
                            ).strip()
                        elif line.startswith("**Tags:**"):
                            tags_str = line.replace("**Tags:**", "").strip()
                            current_prompt["tags"] = [
                                tag.strip()
                                for tag in tags_str.split(",")
                                if tag.strip()
                            ]
                        elif line.startswith("**Favorite:**"):
                            current_prompt["favorite"] = (
                                line.replace("**Favorite:**", "").strip().lower()
                                == "yes"
                            )
                        elif current_section == "prompt":
                            current_prompt["prompt"] += line + "\n"
                        elif current_section == "note":
                            current_prompt["note"] += line + "\n"

                    # Clean up trailing newlines
                    current_prompt["prompt"] = current_prompt["prompt"].strip()
                    current_prompt["note"] = current_prompt["note"].strip()

                    # Remove 'history' if it somehow exists in the imported data
                    if "history" in current_prompt:
                        del current_prompt["history"]

                    if current_prompt.get("title") or current_prompt.get(
                        "prompt"
                    ):  # Only add if it has some content
                        prompts.append(current_prompt)
        except ImportRowLimitExceeded:
            raise
        except FileNotFoundError as exc:
            logger.error(
                "Markdown import file not found",
                extra={
                    "event": "prompts.import.markdown.not_found",
                    "resource_id": file_path,
                },
                exc_info=exc,
            )
            return prompts
        except Exception as exc:
            logger.error(
                "Failed to import prompts from Markdown",
                extra={
                    "event": "prompts.import.markdown.failure",
                    "resource_id": file_path,
                },
                exc_info=exc,
            )
            raise ImportExportError(
                "Failed to import prompts from Markdown.",
                context={"file_path": file_path},
            ) from exc
        return prompts
