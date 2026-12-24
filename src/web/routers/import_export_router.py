# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Prompt import/export API routes.

Extracted from the original ``app.py`` god-file. Contains:

- ``POST /export``              export prompts to csv/markdown/json
- ``POST /import``              import prompts from an uploaded file
- ``GET  /import-export/stats`` current import/export statistics

All three routes require a signed-in user when authentication is enabled.
Export and stats cover only what that user can see, imported prompts belong to
them, and Replace mode is limited to admins.

The
router is mounted under ``/api`` by ``routing_setup``, yielding the original
``/api/export``, ``/api/import``, and ``/api/import-export/stats`` paths.

Service objects (``data_service``, ``import_export_service``, ``backup_service``)
and ``record_validation_event`` are read lazily from ``src.web.app`` per request,
mirroring the other legacy routers so test fixtures that reconfigure services at
runtime are honored.
"""

import json
import os
from asyncio import to_thread
from datetime import datetime
from typing import cast

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from pydantic import ValidationError

from src.db.models.user import User
from src.db.repositories.prompt_repository import PromptRepository
from src.db.repositories.sharing_repository import SharingRepository
from src.db.session import get_db_session
from src.services.exceptions import ImportExportError
from src.services.logging_service import logging_service
from src.services.prompt_import_export_service import ImportRowLimitExceeded
from src.web.dependencies.auth import get_user_or_bypass
from src.web.middleware.rate_limit import expensive_limit, limiter
from src.web.models import ExportFormat, ExportRequest, ImportMode, ImportRequest
from src.web.routers.prompts_shared import prompt_visibility_scope
from src.web.utils.validation import validation_error_details
from src.web.validators import (
    create_secure_temp_file,
    get_file_extension_from_format,
    sanitize_filename,
    validate_upload_file,
)

router = APIRouter(tags=["Legacy"])

SKILLS_EXCLUDED_HEADER = "X-Skills-Excluded"

MAX_IMPORT_ROWS = 1000

INVALID_IMPORT_FILE_MESSAGE = (
    "The file is not a valid JSON, CSV or Markdown import file."
)


class InvalidImportFileError(Exception):
    """The uploaded file cannot be read as a prompt import."""


def _count_skills(visible_to_user_id: str | None) -> int:
    """Return how many skills are visible; bulk import/export never touch them (FR-024a)."""
    with get_db_session() as session:
        return PromptRepository(session).count(
            item_type="skill", visible_to_user_id=visible_to_user_id
        )


def _app():
    from src.web import app as web_app

    return web_app


# ---------------------------------------------------------------------------
# Import ingestion helpers (Extract Method from the original import_prompts)
# ---------------------------------------------------------------------------


def _parse_import_file(temp_file_path: str, filename: str) -> list[dict]:
    """Parse an uploaded import file into a list of prompt-data dicts.

    Supports CSV, Markdown, and JSON payloads. JSON may be a PromptVault export
    envelope (``{"prompts": {...}}``), a bare list, or a bare object.
    """
    import_export_service = _app().import_export_service

    filename = filename.lower()
    if filename.endswith(".csv"):
        return import_export_service.import_from_csv(
            temp_file_path, max_rows=MAX_IMPORT_ROWS
        )
    if filename.endswith((".md", ".markdown")):
        return import_export_service.import_from_markdown(
            temp_file_path, max_rows=MAX_IMPORT_ROWS
        )
    if filename.endswith(".json"):
        return _parse_json_prompts(temp_file_path)
    return []


def _parse_json_prompts(temp_file_path: str) -> list[dict]:
    """Read a JSON import file, raising ``InvalidImportFileError`` if it is malformed."""
    try:
        with open(temp_file_path, encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise InvalidImportFileError from exc

    if isinstance(data, dict) and "prompts" in data:
        envelope = data["prompts"]
        if not isinstance(envelope, dict):
            raise InvalidImportFileError
        if len(envelope) > MAX_IMPORT_ROWS:
            raise ImportRowLimitExceeded
        records = [
            info.get("data") if isinstance(info, dict) else None
            for info in envelope.values()
        ]
    elif isinstance(data, list):
        records = data
    elif isinstance(data, dict):
        records = [data]
    else:
        raise InvalidImportFileError

    if len(records) > MAX_IMPORT_ROWS:
        raise ImportRowLimitExceeded
    if not all(isinstance(record, dict) for record in records):
        raise InvalidImportFileError
    return cast(list[dict], records)


def _filter_valid_prompts(imported_prompts: list[dict]) -> list[dict]:
    """Keep only prompts that have both a title and a prompt body."""
    valid_prompts = []
    for prompt in imported_prompts:
        if prompt.get("title") and prompt.get("prompt"):
            valid_prompts.append(prompt)
    return valid_prompts


@router.post("/export", responses={429: {"description": "Rate limit exceeded"}})
@limiter.limit(expensive_limit)
async def export_prompts(
    request: Request,
    format: str = Form(...),
    filename: str = Form("promptvault_export"),
    include_favorites: bool = Form(False),
    include_metadata: bool = Form(True),
    user: User | None = Depends(get_user_or_bypass),
):
    """Export prompts in specified format with validation and secure file handling."""
    web_app = _app()
    data_service = web_app.data_service
    import_export_service = web_app.import_export_service
    record_validation_event = web_app.record_validation_event

    temp_file = None
    try:
        try:
            format_enum = ExportFormat(format.lower())
        except ValueError:
            record_validation_event(
                endpoint="/api/export",
                success=False,
                errors=[f"Invalid format '{format}'"],
            )
            return JSONResponse(
                status_code=422,
                content={
                    "error": "Validation failed",
                    "details": [
                        f"Invalid format '{format}'. Must be one of: csv, markdown, json"
                    ],
                },
            )

        validated_data = ExportRequest(
            format=format_enum,
            filename=filename,
            include_favorites=include_favorites,
            include_metadata=include_metadata,
        )

        scope = prompt_visibility_scope(user)
        prompts = data_service.load_prompts(scope)  # prompts only: skills are excluded
        skills_excluded = _count_skills(scope)
        if validated_data.include_favorites:
            prompts = {
                k: v
                for k, v in prompts.items()
                if v.get("data", {}).get("favorite", False)
            }

        prompt_list: list[tuple[int, dict]] = [(int(k), v) for k, v in prompts.items()]

        safe_filename = sanitize_filename(validated_data.filename)
        file_extension = get_file_extension_from_format(validated_data.format.value)
        final_filename = f"{safe_filename}{file_extension}"

        temp_file = create_secure_temp_file(final_filename)

        success = False
        if validated_data.format == ExportFormat.CSV:
            success = import_export_service.export_to_csv(temp_file, prompt_list)
        elif validated_data.format == ExportFormat.MARKDOWN:
            success = import_export_service.export_to_markdown(temp_file, prompt_list)
        elif validated_data.format == ExportFormat.JSON:
            export_data = {
                "export_timestamp": datetime.now().isoformat(),
                "total_prompts": len(prompt_list),
                "skills_excluded": skills_excluded,
                "prompts": {k: v for k, v in prompt_list},
            }
            with open(temp_file, "w", encoding="utf-8") as f:
                json.dump(export_data, f, indent=2, ensure_ascii=False)
            success = True

        if success:
            logging_service.log_audit_event(
                action="export.prompts",
                resource_type="export",
                resource_id=final_filename,
                format=validated_data.format.value,
                prompt_count=len(prompt_list),
                include_favorites=validated_data.include_favorites,
                include_metadata=validated_data.include_metadata,
                skills_excluded=skills_excluded,
            )
            record_validation_event(endpoint="/api/export", success=True)
            return FileResponse(
                temp_file,
                media_type="application/octet-stream",
                filename=final_filename,
                headers={SKILLS_EXCLUDED_HEADER: str(skills_excluded)},
            )

        if temp_file and os.path.exists(temp_file):
            os.remove(temp_file)
        return JSONResponse(
            status_code=400,
            content={
                "error": f"Failed to export in {validated_data.format.value} format"
            },
        )

    except ValidationError as e:
        record_validation_event(
            endpoint="/api/export",
            success=False,
            errors=[err.get("msg", "") for err in e.errors()],
        )
        return JSONResponse(
            status_code=422,
            content={
                "error": "Validation failed",
                "details": validation_error_details(e),
            },
        )
    except Exception as e:
        if temp_file and os.path.exists(temp_file):
            os.remove(temp_file)
        return JSONResponse(
            status_code=500, content={"error": f"Export failed: {str(e)}"}
        )


@router.post("/import", responses={429: {"description": "Rate limit exceeded"}})
@limiter.limit(expensive_limit)
async def import_prompts(
    request: Request,
    file: UploadFile = File(...),
    mode: str = Form("append"),
    validate_data: bool = Form(True),
    user: User | None = Depends(get_user_or_bypass),
):
    """Import prompts from uploaded file with comprehensive security validation."""
    record_validation_event = _app().record_validation_event

    try:
        # An unknown mode raises ValidationError (422) here, before the role
        # check and before the upload is read.
        validated_params = ImportRequest.model_validate(
            {"mode": mode, "validate_data": validate_data}
        )

        # user is None only when authentication is disabled
        if (
            validated_params.mode == ImportMode.REPLACE
            and user is not None
            and user.role != "admin"
        ):
            return JSONResponse(
                status_code=403,
                content={"error": "Only an admin can use Replace import."},
            )

        is_valid, error_message = await validate_upload_file(file)
        if not is_valid:
            record_validation_event(
                endpoint="/api/import",
                success=False,
                errors=[error_message],
            )
            return JSONResponse(
                status_code=400,
                content={"error": error_message},
            )

        # Upload validation guarantees a filename.
        assert file.filename is not None
        return await to_thread(
            _process_import,
            await file.read(),
            file.filename,
            validated_params,
            user.id if user else None,
            prompt_visibility_scope(user),
        )

    except ValidationError as e:
        record_validation_event(
            endpoint="/api/import",
            success=False,
            errors=[err.get("msg", "") for err in e.errors()],
        )
        return JSONResponse(
            status_code=422,
            content={
                "error": "Validation failed",
                "details": validation_error_details(e),
            },
        )
    except Exception as e:
        return JSONResponse(
            status_code=500, content={"error": f"Import failed: {str(e)}"}
        )


def _process_import(
    content: bytes,
    filename: str,
    validated_params: ImportRequest,
    user_id: str | None,
    visible_to_user_id: str | None,
) -> JSONResponse:
    record_validation_event = _app().record_validation_event
    temp_file_path = None
    try:
        temp_file_path = create_secure_temp_file(filename)

        with open(temp_file_path, "wb") as buffer:
            buffer.write(content)

        try:
            imported_prompts = _parse_import_file(temp_file_path, filename)
        except ImportRowLimitExceeded:
            message = (
                f"The import exceeds the limit of {MAX_IMPORT_ROWS:,} rows per file."
            )
            record_validation_event(
                endpoint="/api/import", success=False, errors=[message]
            )
            return JSONResponse(
                status_code=400,
                content={
                    "error": message,
                    "code": "import_row_limit_exceeded",
                    "max_rows": MAX_IMPORT_ROWS,
                },
            )
        except InvalidImportFileError:
            record_validation_event(
                endpoint="/api/import",
                success=False,
                errors=[INVALID_IMPORT_FILE_MESSAGE],
            )
            return JSONResponse(
                status_code=400, content={"error": INVALID_IMPORT_FILE_MESSAGE}
            )

        if validated_params.validate_data:
            imported_prompts = _filter_valid_prompts(imported_prompts)

        web_app = _app()
        try:
            added_count = web_app.import_export_service.ingest_prompts(
                imported_prompts,
                validated_params.mode,
                web_app.data_service,
                web_app.backup_service,
                user_id=user_id,
                visible_to_user_id=visible_to_user_id,
            )
        except ImportExportError as exc:
            record_validation_event(
                endpoint="/api/import", success=False, errors=[exc.user_message]
            )
            return JSONResponse(
                status_code=exc.http_status, content={"error": exc.user_message}
            )

        record_validation_event(
            endpoint="/api/import",
            success=True,
        )
        logging_service.log_audit_event(
            action="import.prompts",
            resource_type="import",
            resource_id="import",
            imported_count=len(imported_prompts),
            added_count=added_count,
            mode=validated_params.mode.value,
        )

        return JSONResponse(
            content={
                "success": True,
                "imported_count": len(imported_prompts),
                "added_count": added_count,
                "mode": validated_params.mode.value,
            }
        )

    finally:
        if temp_file_path and os.path.exists(temp_file_path):
            os.remove(temp_file_path)


@router.get("/import-export/stats")
async def get_import_export_stats(
    user: User | None = Depends(get_user_or_bypass),
):
    """Get current import/export statistics"""
    data_service = _app().data_service
    try:
        scope = prompt_visibility_scope(user)
        prompts = data_service.load_prompts(scope)

        total_prompts = len(prompts)
        favorite_prompts = 0
        unique_categories = set()
        all_tags = set()

        for prompt_info in prompts.values():
            prompt_data = prompt_info["data"] if "data" in prompt_info else prompt_info
            if prompt_data.get("favorite", False):
                favorite_prompts += 1
            unique_categories.add(prompt_data.get("category", "No category"))
            prompt_tags = prompt_data.get("tags", [])
            if isinstance(prompt_tags, list):
                all_tags.update(prompt_tags)

        with get_db_session() as session:
            # The count feeds the Replace warning, which only admins can act on
            active_shares_count = (
                SharingRepository(session).count_all(item_type="prompt")
                if scope is None
                else 0
            )
        skill_count = _count_skills(scope)

        return JSONResponse(
            content={
                "total_prompts": total_prompts,
                "skill_count": skill_count,
                "favorite_prompts": favorite_prompts,
                "total_categories": len(unique_categories),
                "total_tags": len(all_tags),
                "categories": list(unique_categories),
                "tags": list(all_tags),
                "active_shares_count": active_shares_count,
            }
        )

    except Exception as e:
        return JSONResponse(
            status_code=500, content={"error": f"Failed to get statistics: {str(e)}"}
        )
