# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Skill routes (``/api/skills/*``), see contracts/skills-api.md.

Thin HTTP layer over ``SkillService``. Auth follows the prompt endpoints:
the same dependencies and, in anonymous mode, the same configuration-level
behaviour. A skill the caller does not own is reported as not found.
"""

import logging
from collections.abc import Iterator
from typing import IO, Any
from urllib.parse import quote

from fastapi import (
    APIRouter,
    Body,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict

from src.db.models.user import User
from src.services.skills.errors import SkillArchiveError
from src.services.skills.skill_service import (
    SkillLookupError,
    SkillService,
    SkillVersionLimitError,
)
from src.services.skills.versioning import MessageTooLongError
from src.web.dependencies.auth import (
    get_current_user_or_default,
    get_optional_api_user,
    get_user_or_bypass,
)
from src.web.dependencies.skill_upload import enforce_skill_upload_size
from src.web.dependencies.trash_session import issue_trash_binding
from src.web.middleware.rate_limit import expensive_limit, limiter, write_limit
from src.web.models.skill_requests import SkillUpdateRequest
from src.web.models.skill_responses import (
    SkillDetailResponse,
    SkillFileContentResponse,
    SkillImportResponse,
    SkillVersionDetailResponse,
    SkillVersionSummary,
)
from src.web.routers.trash_router import UNDO_HEADER, invalidate_trash_views

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/skills", tags=["Skills"])

_DOWNLOAD_CHUNK_BYTES = 64 * 1024
_ERROR_RESPONSES: dict[int | str, dict[str, Any]] = {
    400: {"description": "Archive rejected (see the error code)"},
    404: {"description": "Skill or file not found"},
    409: {"description": "The id is a prompt, not a skill"},
    413: {"description": "Upload larger than the configured limit"},
}


def _message_too_long(exc: MessageTooLongError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={
            "code": "MESSAGE_TOO_LONG",
            "message": str(exc),
            "offending_entry": None,
        },
    )


class SkillVersionMessageRequest(BaseModel):
    """Body of ``PATCH /api/skills/{id}/versions/{n}`` (message only).

    ``extra='forbid'`` makes any other field a 422, matching the metadata
    PATCH endpoint: only the change description can be edited on a version.
    A blank message is stored as an empty description (cleared).
    """

    model_config = ConfigDict(extra="forbid")

    message: str


class SkillRestoreRequest(BaseModel):
    """Optional body of ``POST /api/skills/{id}/versions/{n}/restore``.

    Only ``message`` is read; other fields are ignored so the body stays
    optional and forward compatible. The body may be omitted entirely, in
    which case the new version keeps the default ``Restore version {n}``
    message.
    """

    model_config = ConfigDict(extra="ignore")

    message: str | None = None


def _service() -> SkillService:
    return SkillService()


def _not_found(exc: SkillLookupError) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": exc.code, "message": exc.message, "offending_entry": None},
    )


def _rejected(exc: SkillArchiveError) -> HTTPException:
    return HTTPException(status_code=exc.http_status, detail=exc.to_detail())


async def _read_upload(archive: UploadFile) -> bytes:
    """Read an upload into memory and always release its spooled temp file."""
    try:
        return await archive.read()
    finally:
        await archive.close()


@router.post(
    "/import",
    status_code=status.HTTP_201_CREATED,
    response_model=SkillImportResponse,
    summary="Import a skill from a zip archive",
    responses=_ERROR_RESPONSES,
    dependencies=[Depends(enforce_skill_upload_size)],
)
@limiter.limit(expensive_limit)
async def import_skill(
    request: Request,
    response: Response,
    archive: UploadFile = File(...),
    category: str = Form(""),
    tags: str = Form(""),
    message: str | None = Form(default=None),
    user: User = Depends(get_current_user_or_default),
):
    """Import a skill. Nothing is stored if the archive is rejected."""
    data = await _read_upload(archive)
    try:
        skill = _service().import_skill(
            data, archive.filename or "skill.zip", user, category, tags, message
        )
    except SkillArchiveError as exc:
        raise _rejected(exc) from exc
    except MessageTooLongError as exc:
        raise _message_too_long(exc) from exc
    return {"skill": skill, "warnings": skill["format_warnings"]}


@router.get(
    "/{skill_id}",
    response_model=SkillDetailResponse,
    summary="Skill detail",
    responses=_ERROR_RESPONSES,
)
async def get_skill(
    skill_id: int,
    user: User | None = Depends(get_optional_api_user),
):
    """Metadata, sanitised instructions and the file list."""
    try:
        return _service().get_skill_detail(skill_id, user)
    except SkillLookupError as exc:
        raise _not_found(exc) from exc


@router.get(
    "/{skill_id}/files/content",
    response_model=SkillFileContentResponse,
    summary="Text preview of one file",
    responses=_ERROR_RESPONSES,
)
async def get_skill_file_content(
    skill_id: int,
    path: str = Query(..., min_length=1, max_length=1024),
    user: User | None = Depends(get_optional_api_user),
):
    """Text of a stored file, cut to the preview limit. Binary files return null."""
    try:
        return _service().get_file_preview(skill_id, path, user)
    except SkillLookupError as exc:
        raise _not_found(exc) from exc


@router.get(
    "/{skill_id}/files/raw",
    summary="Download one file",
    responses=_ERROR_RESPONSES,
)
async def get_skill_file_raw(
    skill_id: int,
    path: str = Query(..., min_length=1, max_length=1024),
    user: User | None = Depends(get_optional_api_user),
):
    """The exact bytes of a stored file, never rendered inline by the browser."""
    try:
        raw = _service().get_file_raw(skill_id, path, user)
    except SkillLookupError as exc:
        raise _not_found(exc) from exc
    basename = raw.path.rsplit("/", 1)[-1]
    return Response(
        content=raw.content,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(basename)}",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox",
        },
    )


def _iter_and_close(archive: IO[bytes]) -> Iterator[bytes]:
    try:
        while chunk := archive.read(_DOWNLOAD_CHUNK_BYTES):
            yield chunk
    finally:
        archive.close()


@router.get(
    "/{skill_id}/download",
    summary="Export a skill as a zip archive",
    responses=_ERROR_RESPONSES,
)
async def download_skill(
    skill_id: int,
    user: User | None = Depends(get_optional_api_user),
):
    """Standard-layout ``<skill-id>.zip``, built per request and never stored."""
    try:
        export = _service().export_skill(skill_id, user)
    except SkillLookupError as exc:
        raise _not_found(exc) from exc
    return StreamingResponse(
        _iter_and_close(export.archive),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{export.identifier}.zip"',
            "Content-Length": str(export.size),
        },
    )


@router.patch(
    "/{skill_id}",
    response_model=SkillDetailResponse,
    summary="Edit skill metadata",
    responses=_ERROR_RESPONSES,
)
async def update_skill(
    skill_id: int,
    body: SkillUpdateRequest,
    user: User = Depends(get_current_user_or_default),
):
    """Title, category, tags, note and favorite. Never creates a version."""
    try:
        return _service().update_skill_metadata(skill_id, body, user)
    except SkillLookupError as exc:
        raise _not_found(exc) from exc


@router.put(
    "/{skill_id}/archive",
    response_model=SkillImportResponse,
    summary="Replace a skill's files",
    responses=_ERROR_RESPONSES,
    dependencies=[Depends(enforce_skill_upload_size)],
)
@limiter.limit(expensive_limit)
async def replace_skill_archive(
    skill_id: int,
    request: Request,
    response: Response,
    archive: UploadFile = File(...),
    message: str | None = Form(default=None),
    user: User = Depends(get_current_user_or_default),
):
    """Swap every file for a new archive; the skill is unchanged on any error."""
    data = await _read_upload(archive)
    try:
        skill = _service().replace_skill_archive(
            skill_id, data, archive.filename or "skill.zip", user, message
        )
    except SkillLookupError as exc:
        raise _not_found(exc) from exc
    except SkillArchiveError as exc:
        raise _rejected(exc) from exc
    except SkillVersionLimitError as exc:
        raise _version_limit(exc) from exc
    except MessageTooLongError as exc:
        raise _message_too_long(exc) from exc
    return {"skill": skill, "warnings": skill["format_warnings"]}


@router.delete(
    "/{skill_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a skill",
    responses=_ERROR_RESPONSES,
)
async def delete_skill(
    skill_id: int,
    response: Response,
    user: User | None = Depends(get_user_or_bypass),
    binding: str | None = Depends(issue_trash_binding),
):
    """Move a skill and its files to Trash."""
    try:
        operation_id = _service().delete_skill(skill_id, user, binding)
    except SkillLookupError as exc:
        raise _not_found(exc) from exc
    invalidate_trash_views()
    response.status_code = status.HTTP_204_NO_CONTENT
    response.headers[UNDO_HEADER] = operation_id
    return response


def _version_limit(exc: SkillVersionLimitError) -> HTTPException:
    return HTTPException(status_code=exc.http_status, detail=exc.to_detail())


@router.get(
    "/{skill_id}/versions",
    response_model=list[SkillVersionSummary],
    summary="List a skill's versions",
    responses=_ERROR_RESPONSES,
)
async def list_skill_versions(
    skill_id: int,
    user: User | None = Depends(get_optional_api_user),
):
    """Version history, newest first. Skills without history return ``[]``."""
    try:
        return _service().list_versions(skill_id, user)
    except SkillLookupError as exc:
        raise _not_found(exc) from exc


@router.get(
    "/{skill_id}/versions/{version_number}",
    response_model=SkillVersionDetailResponse,
    summary="One skill version",
    responses=_ERROR_RESPONSES,
)
async def get_skill_version(
    skill_id: int,
    version_number: int,
    user: User | None = Depends(get_optional_api_user),
):
    """A version's metadata, SKILL.md text and file list."""
    try:
        return _service().get_version_detail(skill_id, version_number, user)
    except SkillLookupError as exc:
        raise _not_found(exc) from exc


@router.get(
    "/{skill_id}/versions/{version_number}/files/{path:path}",
    response_model=SkillFileContentResponse,
    summary="Text preview of one file in a version",
    responses=_ERROR_RESPONSES,
)
async def get_skill_version_file(
    skill_id: int,
    version_number: int,
    path: str,
    user: User | None = Depends(get_optional_api_user),
):
    """Text of one file as it was at this version, cut to the preview limit."""
    try:
        return _service().get_version_file_preview(skill_id, version_number, path, user)
    except SkillLookupError as exc:
        raise _not_found(exc) from exc


@router.get(
    "/{skill_id}/versions/{version_number}/download",
    summary="Export one skill version as a zip archive",
    responses=_ERROR_RESPONSES,
)
async def download_skill_version(
    skill_id: int,
    version_number: int,
    user: User | None = Depends(get_optional_api_user),
):
    """Standard-layout ``<skill-id>.zip`` of that version, built per request."""
    try:
        export = _service().export_version(skill_id, version_number, user)
    except SkillLookupError as exc:
        raise _not_found(exc) from exc
    return StreamingResponse(
        _iter_and_close(export.archive),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{export.identifier}.zip"',
            "Content-Length": str(export.size),
        },
    )


@router.post(
    "/{skill_id}/versions/{version_number}/restore",
    response_model=SkillDetailResponse,
    summary="Restore a skill to a previous version",
    responses={
        **_ERROR_RESPONSES,
        409: {"description": "Item is a prompt, version limit reached"},
        422: {"description": "Message longer than the 2000-character limit"},
    },
)
@limiter.limit(write_limit)
async def restore_skill_version(
    skill_id: int,
    version_number: int,
    request: Request,
    response: Response,
    body: SkillRestoreRequest | None = Body(default=None),
    user: User = Depends(get_current_user_or_default),
):
    """Append-style restore: copy the version back and add a new version."""
    try:
        return _service().restore_version(
            skill_id,
            version_number,
            user,
            message=body.message if body is not None else None,
        )
    except SkillLookupError as exc:
        raise _not_found(exc) from exc
    except SkillVersionLimitError as exc:
        raise _version_limit(exc) from exc
    except MessageTooLongError as exc:
        raise _message_too_long(exc) from exc


@router.patch(
    "/{skill_id}/versions/{version_number}",
    response_model=SkillVersionDetailResponse,
    summary="Edit one version's change description",
    responses={
        **_ERROR_RESPONSES,
        422: {"description": "Message longer than the 2000-character limit"},
    },
)
@limiter.limit(write_limit)
async def update_skill_version_message(
    skill_id: int,
    version_number: int,
    request: Request,
    response: Response,
    body: SkillVersionMessageRequest,
    user: User = Depends(get_current_user_or_default),
):
    """Change only ``message`` of a version; the snapshot is left untouched."""
    try:
        return _service().update_version_message(
            skill_id, version_number, body.message, user
        )
    except SkillLookupError as exc:
        raise _not_found(exc) from exc
    except MessageTooLongError as exc:
        raise _message_too_long(exc) from exc
