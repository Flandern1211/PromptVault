# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Prompt CRUD routes (get / create / update / delete / favorite / copy).

Split out from the original ``prompts.py`` god-file. Route paths, methods,
authorization, and response shapes are unchanged. The internal registration
order (notably ``/bulk`` before ``/{prompt_id}``) is preserved from the
original file.
"""

import logging
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Form, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from src.config.auth_config import auth_settings
from src.db.models.user import User
from src.db.repositories.category_repository import CategoryRepository
from src.db.repositories.prompt_repository import PromptRepository
from src.db.repositories.tag_repository import TagRepository
from src.db.repositories.version_repository import VersionRepository
from src.db.session import get_db
from src.services.exceptions import ShareGrantError
from src.services.skills.markdown_renderer import render_markdown
from src.services.trash_service import InvalidTrashTargets, TrashService
from src.services.version_stamp import stamp_version
from src.web.dependencies.auth import (
    get_admin_or_bypass,
    get_current_user_or_default,
    get_optional_api_user,
    get_user_or_bypass,
)
from src.web.dependencies.trash_session import issue_trash_binding
from src.web.middleware.rate_limit import bulk_limit, limiter, write_limit
from src.web.models.requests import (
    BulkDeleteRequest,
    PromptCreateRequest,
    PromptUpdateRequest,
)
from src.web.models.sharing_requests import PromptVisibilityUpdateRequest
from src.web.routers.prompts_shared import (
    _log_prompt_action,
    _parse_semver,
    _parse_tags_field,
    _prompt_to_dict,
    check_prompt_access,
    check_prompt_ownership,
    effective_permission,
    prompt_visibility_scope,
    reject_if_skill,
)
from src.web.routers.trash_router import UNDO_HEADER, commit_trash_mutation

# Configure logging
logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/prompts",
    tags=["Prompts"],
)


@router.get(
    "/{prompt_id}",
    summary="Get prompt by ID",
    description="""
    Get a specific prompt by ID.

    **Access:**
    - Anonymous mode (AUTH_ENABLED=false): anyone can view (legacy behavior)
    - Authenticated: owner, admin, any share grantee, or a legacy_public
      prompt (`read` level or above); otherwise 404 (existence hidden)

    **Response:**
    - Returns complete prompt data
    - Includes category, tags, metadata, and the viewer's `shared`,
      `legacy_public`, and `permission` fields
    """,
    responses={
        200: {"description": "Prompt retrieved successfully"},
        401: {"description": "Invalid or expired access token"},
        404: {"description": "Prompt not found or invisible to requester"},
    },
)
async def get_prompt(
    prompt_id: int,
    user: User | None = Depends(get_optional_api_user),
    db: Session = Depends(get_db),
):
    """Get a specific prompt by ID (read-level access).

    Args:
        prompt_id: Prompt ID
        user: Authenticated user (optional)
        db: Database session

    Returns:
        dict: Prompt data

    Raises:
        HTTPException: 401 if the credentials are stale, 404 if prompt not found
            or invisible to requester
    """
    prompt_repo = PromptRepository(db)

    prompt = prompt_repo.get_with_relationships(prompt_id)

    if not prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Prompt with ID {prompt_id} not found",
        )

    if auth_settings.auth_enabled and effective_permission(prompt, user, db) is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Prompt with ID {prompt_id} not found",
        )

    return _prompt_to_dict(
        prompt,
        viewer=user,
        session=db,
        include_owner=auth_settings.auth_enabled,
    )


@router.get(
    "/{prompt_id}/rendered",
    summary="Prompt text rendered as Markdown",
    description="""
    The prompt text rendered from Markdown to sanitised HTML, for the
    rendered view of the reading pane (#57). Uses the same pipeline as skill
    instructions: raw HTML is shown as text, then an allow-list keeps only
    inert tags and safe link schemes.

    **Access:** same as `GET /api/prompts/{id}`. A skill the caller can see
    gets 409 `ITEM_IS_SKILL` (its instructions come with `/api/skills/{id}`).
    """,
    responses={
        200: {"description": "Rendered HTML"},
        401: {"description": "Invalid or expired access token"},
        404: {"description": "Prompt not found or invisible to requester"},
        409: {"description": "The item is a skill"},
    },
)
async def get_rendered_prompt(
    prompt_id: int,
    user: User | None = Depends(get_optional_api_user),
    db: Session = Depends(get_db),
):
    """Return ``{"html": ...}`` for the current text of a prompt.

    Args:
        prompt_id: Prompt ID
        user: Authenticated user (optional)
        db: Database session

    Returns:
        dict: ``html``, the sanitised rendering of the prompt text

    Raises:
        HTTPException: 404 if the prompt is missing or invisible to requester
        ItemIsSkillError: 409 if the item is a visible skill
    """
    prompt = PromptRepository(db).get_by_id(prompt_id)
    reject_if_skill(prompt, user, db)
    if prompt is None or (
        auth_settings.auth_enabled and effective_permission(prompt, user, db) is None
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Prompt with ID {prompt_id} not found",
        )
    return {"html": render_markdown(prompt.prompt or "")}


# ============================================================================
# Write Endpoints (Authenticated)
# ============================================================================


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    summary="Create prompt",
    description="""
    Create a new prompt.

    **Authentication:**
    - Requires active authenticated user when authentication is enabled
    - Any authenticated user can create prompts

    **Request Body:**
    - title: Prompt title (1-200 chars, required)
    - prompt: Prompt content (1-50,000 chars, required)
    - category: Category name (optional, max 100 chars)
    - tags: Comma-separated tags (optional, max 50 tags)

    **Behavior:**
    - Prompt is owned by the authenticated user
    - Category is created if it doesn't exist
    - Tags are created if they don't exist
    """,
    responses={
        201: {"description": "Prompt created successfully"},
        401: {"description": "Authentication required"},
        422: {"description": "Validation failed"},
        429: {"description": "Rate limit exceeded"},
    },
)
@limiter.limit(write_limit)
async def create_prompt(
    request: Request,
    response: Response,
    title: str = Form(...),
    prompt: str = Form(...),
    category: str = Form(""),
    tags: str = Form(""),
    commit_message: str = Form("Created", max_length=500),
    semantic_version: str = Form(""),
    user: User | None = Depends(get_user_or_bypass),
    db: Session = Depends(get_db),
):
    """Create a new prompt (authenticated).

    Args:
        title: Prompt title
        prompt: Prompt content
        category: Category name (optional)
        tags: Comma-separated tags (optional)
        commit_message: Change note for the first version (optional, defaults to "Created")
        semantic_version: Optional semantic version label (MAJOR.MINOR.PATCH)
        user: Authenticated user
        db: Database session

    Returns:
        dict: Success response with prompt ID
    """
    # Validate using Pydantic model
    validated_data = PromptCreateRequest(
        title=title,
        prompt=prompt,
        category=category,
        tags=tags,
        semantic_version=semantic_version or None,
    )

    prompt_repo = PromptRepository(db)
    category_repo = CategoryRepository(db)
    tag_repo = TagRepository(db)
    version_repo = VersionRepository(db)

    # Get or create category
    category_obj = None
    if validated_data.category:
        category_obj = category_repo.get_or_create(validated_data.category)

    # Parse and get or create tags
    tag_list = _parse_tags_field(validated_data.tags)
    tag_objects = []
    seen = set()
    for tag_name in tag_list:
        if tag_name in seen:
            continue
        seen.add(tag_name)
        tag_obj = tag_repo.get_or_create(tag_name)
        tag_objects.append(tag_obj)

    # Create prompt
    new_prompt = prompt_repo.create_with_tags(
        tag_objects,
        title=validated_data.title,
        prompt=validated_data.prompt,
        category_id=category_obj.id if category_obj else None,
        note="",
        favorite=False,
        semantic_version=validated_data.semantic_version,
        user_id=user.id if user else None,
        created_at=datetime.now(UTC),
    )

    version_repo.append_main_version(
        new_prompt,
        author=user.username if user else "anonymous",
        message=commit_message.strip() or "Created",
    )
    db.commit()

    # Log action
    _log_prompt_action(
        "CREATE_PROMPT",
        new_prompt.id,
        user.id if user else None,
        user.username if user else "anonymous",
        f"title='{validated_data.title}', category='{validated_data.category}'",
    )

    # Record successful validation
    from src.web.app import record_validation_event

    record_validation_event(
        endpoint="/api/prompts",
        success=True,
    )

    return {"success": True, "prompt_id": new_prompt.id}


@router.put(
    "/{prompt_id}",
    summary="Update prompt",
    description="""
    Update an existing prompt.

    **Authentication:**
    - Requires active authenticated user

    **Authorization:**
    - Owner can update their own prompts
    - Admins can update any prompt

    **Request Body:**
    - title: Prompt title (1-200 chars, required)
    - prompt: Prompt content (1-50,000 chars, required)
    - category: Category name (optional, max 100 chars)
    - tags: Comma-separated tags (optional, max 50 tags)
    - commit_message: Change note (optional, max 500 chars, defaults to "Edited")

    **Behavior:**
    - Creates a new version in version history
    - Updates category and tags
    """,
    responses={
        200: {"description": "Prompt updated successfully"},
        401: {"description": "Authentication required"},
        403: {"description": "Visible prompt requires edit access"},
        404: {"description": "Prompt not found or invisible"},
        422: {"description": "Validation failed"},
        429: {"description": "Rate limit exceeded"},
    },
)
@limiter.limit(write_limit)
async def update_prompt(
    prompt_id: int,
    request: Request,
    title: str = Form(...),
    prompt: str = Form(...),
    category: str = Form(""),
    tags: str = Form(""),
    commit_message: str = Form("Edited"),
    semantic_version: str | None = Form(None),
    user: User = Depends(get_current_user_or_default),
    db: Session = Depends(get_db),
):
    """Update an existing prompt (owner or admin).

    Args:
        prompt_id: Prompt ID
        title: New title
        prompt: New content
        category: New category
        tags: New tags (comma-separated)
        commit_message: Change note (optional, defaults to "Edited")
        semantic_version: Optional semantic version label (MAJOR.MINOR.PATCH).
            Omitted keeps the current label; present and empty clears it.
        user: Authenticated user
        db: Database session

    Returns:
        dict: Success response

    Raises:
        HTTPException: 404 if not found, 403 if not authorized
    """
    # Validate using Pydantic model
    validated_data = PromptUpdateRequest(
        title=title,
        prompt=prompt,
        category=category,
        tags=tags,
        commit_message=commit_message.strip() or "Edited",
        semantic_version=semantic_version or None,
    )

    prompt_repo = PromptRepository(db)
    category_repo = CategoryRepository(db)
    tag_repo = TagRepository(db)
    version_repo = VersionRepository(db)

    # Get prompt
    existing_prompt = prompt_repo.get_by_id(
        prompt_id, visible_to_user_id=prompt_visibility_scope(user)
    )
    if not existing_prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Prompt with ID {prompt_id} not found",
        )

    reject_if_skill(existing_prompt, user, db)

    # Content/category/tags are editable at 'edit' level (owner, admin, or
    # an edit-grantee); a read-only grant or legacy_public-only visibility
    # is insufficient (data-model.md's action table).
    check_prompt_access(existing_prompt, user, "edit", db)

    # Get or create category
    category_obj = None
    if validated_data.category:
        category_obj = category_repo.get_or_create(validated_data.category)

    # Parse and get or create tags
    tag_list = _parse_tags_field(validated_data.tags)
    tag_objects = []
    seen = set()
    for tag_name in tag_list:
        if tag_name in seen:
            continue
        seen.add(tag_name)
        tag_obj = tag_repo.get_or_create(tag_name)
        tag_objects.append(tag_obj)

    # Detect version downgrade before updating
    version_downgrade = False
    if (
        validated_data.semantic_version is not None
        and existing_prompt.semantic_version is not None
    ):
        try:
            new_v = _parse_semver(validated_data.semantic_version)
            old_v = _parse_semver(existing_prompt.semantic_version)
            if new_v < old_v:
                version_downgrade = True
        except ValueError, AttributeError:
            pass

    # Update prompt
    update_fields = {
        "title": validated_data.title,
        "prompt": validated_data.prompt,
        "category_id": category_obj.id if category_obj else None,
        "updated_at": datetime.now(UTC),
    }
    # "Omitted" keeps the stored label; "present but empty" clears it. FastAPI
    # hands a blank form value to the handler as the default (None), the same as
    # an absent field, so presence must be read from the parsed form itself.
    if "semantic_version" in await request.form():
        update_fields["semantic_version"] = validated_data.semantic_version

    existing_prompt = prompt_repo.apply_update(
        instance=existing_prompt, tags=tag_objects, **update_fields
    )

    version_repo.append_main_version(
        existing_prompt,
        author=user.username,
        message=validated_data.commit_message,
    )
    db.commit()

    # Log action
    _log_prompt_action(
        "UPDATE_PROMPT",
        prompt_id,
        user.id,
        user.username,
        f"title='{validated_data.title}', message='{validated_data.commit_message}'",
    )

    response_headers = {}
    if version_downgrade:
        response_headers["X-Version-Downgrade"] = "true"

    return JSONResponse(content={"success": True}, headers=response_headers)


@router.patch(
    "/{prompt_id}",
    summary="Un-grandfather a legacy-public prompt",
    description="""
    Flip a legacy-public prompt to private (owner + admin + explicit grants
    only). One-way — there is no path back to `legacy_public: true`.

    **Authorization:** prompt owner or admin only (`owner` level) — same as
    favorite/delete.

    **Behavior:**
    - Creates no `PromptShare` rows; a user who could previously view the
      prompt only via `legacy_public` loses that access immediately.
    """,
    responses={
        200: {"description": "Prompt un-grandfathered"},
        400: {
            "description": "legacy_public: true submitted (one-way) or prompt already private"
        },
        403: {"description": "Requester is neither owner nor admin"},
        404: {"description": "Prompt not found or invisible"},
        422: {"description": "Validation failed"},
        429: {"description": "Rate limit exceeded"},
    },
)
@limiter.limit(write_limit)
async def update_prompt_visibility(
    prompt_id: int,
    body: PromptVisibilityUpdateRequest,
    request: Request,
    response: Response,
    user: User = Depends(get_current_user_or_default),
    db: Session = Depends(get_db),
):
    """Un-grandfather a legacy-public prompt (owner or admin only).

    Args:
        prompt_id: Prompt ID
        body: Request body — only `legacy_public: false` is accepted
        user: Authenticated user
        db: Database session

    Returns:
        dict: Updated prompt payload

    Raises:
        HTTPException: 400 if `legacy_public: true` submitted or the prompt
            is already private; 403 if not owner/admin; 404 if not found
    """
    if body.legacy_public is True:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="legacy_public cannot be set back to true (one-way transition)",
        )

    prompt_repo = PromptRepository(db)
    existing_prompt = prompt_repo.get_by_id(
        prompt_id, visible_to_user_id=prompt_visibility_scope(user)
    )
    if not existing_prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Prompt with ID {prompt_id} not found",
        )

    reject_if_skill(existing_prompt, user, db)
    check_prompt_access(existing_prompt, user, "owner", db)

    from src.web import app as web_app

    assert (
        web_app.data_service is not None
    ), "configure_services() must run before requests"
    try:
        web_app.data_service.set_legacy_public(prompt_id, acting_user=user)
    except ShareGrantError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=exc.user_message,
        ) from exc

    db.refresh(existing_prompt)
    return _prompt_to_dict(existing_prompt, viewer=user, session=db)


@router.delete(
    "/bulk",
    summary="Bulk delete prompts",
    description="""
    Delete multiple prompts in bulk.

    **Authentication:**
    - Requires admin role

    **Authorization:**
    - Admin only

    **Request Body:**
    - prompt_ids: List of prompt IDs to delete (1-1000 IDs)

    **Behavior:**
    - Deletes all specified prompts
    - Moves the whole selection to Trash in one transaction (all or nothing)
    - Returns the Operation ID that undoes the selection
    - Takes no backup: Trash is reversible
    """,
    responses={
        200: {"description": "Bulk deletion completed"},
        403: {"description": "Admin role required"},
        422: {"description": "Validation failed"},
        429: {"description": "Rate limit exceeded"},
    },
)
@limiter.limit(bulk_limit)
async def bulk_delete_prompts(
    request: Request,
    response: Response,
    body: BulkDeleteRequest,
    admin: User | None = Depends(get_admin_or_bypass),
    binding: str | None = Depends(issue_trash_binding),
    db: Session = Depends(get_db),
):
    """Move a complete selection to Trash in one transaction."""
    try:
        operation_id = TrashService(db).move(body.prompt_ids, admin, binding)
    except InvalidTrashTargets as exc:
        db.rollback()
        return JSONResponse(
            status_code=422,
            content={"error": "Validation failed", "invalid_ids": exc.invalid_ids},
        )
    commit_trash_mutation(db)
    response.headers[UNDO_HEADER] = operation_id
    return {
        "success": True,
        "deleted_count": len(body.prompt_ids),
        "failed_count": 0,
        "failed_ids": [],
        "operation_id": operation_id,
    }


@router.delete(
    "/{prompt_id}",
    summary="Delete prompt",
    description="""
    Delete a prompt.

    **Authentication:**
    - Requires active authenticated user

    **Authorization:**
    - Owner can delete their own prompts
    - Admins can delete any prompt

    **Behavior:**
    - Soft delete by default (sets deleted flag)
    - Prompt data is preserved for recovery
    - Version history is preserved
    """,
    responses={
        200: {"description": "Prompt deleted successfully"},
        401: {"description": "Authentication required"},
        403: {"description": "Permission denied (not owner or admin)"},
        404: {"description": "Prompt not found or invisible"},
        429: {"description": "Rate limit exceeded"},
    },
)
@limiter.limit(write_limit)
async def delete_prompt(
    prompt_id: int,
    request: Request,
    response: Response,
    user: User | None = Depends(get_user_or_bypass),
    binding: str | None = Depends(issue_trash_binding),
    db: Session = Depends(get_db),
):
    """Move a prompt to Trash as its owner or an administrator."""
    service = TrashService(db)
    service.prompts.lock_for_trash_write()
    items = service.prompts.lock_trash_targets(
        [prompt_id], in_trash=False, visible_to_user_id=prompt_visibility_scope(user)
    )
    if not items:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Prompt with ID {prompt_id} not found",
        )
    if user is not None:
        check_prompt_ownership(items[0], user)
    operation_id = service.stage_move(items, user, binding)
    commit_trash_mutation(db)
    response.headers[UNDO_HEADER] = operation_id
    return {"success": True}


@router.put(
    "/{prompt_id}/favorite",
    summary="Toggle favorite",
    description="""
    Toggle favorite status of a prompt.

    **Authentication:**
    - Requires active authenticated user

    **Authorization:**
    - Owner can toggle favorite on their own prompts
    - Users cannot toggle favorites on other users' prompts

    **Behavior:**
    - Toggles favorite boolean flag
    - Returns new favorite status
    """,
    responses={
        200: {"description": "Favorite toggled successfully"},
        401: {"description": "Authentication required"},
        403: {"description": "Permission denied (not owner)"},
        404: {"description": "Prompt not found or invisible"},
    },
)
async def toggle_favorite(
    prompt_id: int,
    user: User = Depends(get_current_user_or_default),
    db: Session = Depends(get_db),
):
    """Toggle favorite status (owner only).

    Args:
        prompt_id: Prompt ID
        user: Authenticated user
        db: Database session

    Returns:
        dict: Success response with new favorite status

    Raises:
        HTTPException: 404 if not found, 403 if not owner
    """
    prompt_repo = PromptRepository(db)

    # Get prompt
    existing_prompt = prompt_repo.get_by_id(
        prompt_id, visible_to_user_id=prompt_visibility_scope(user)
    )
    if not existing_prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Prompt with ID {prompt_id} not found",
        )

    # Skills change favorite through PATCH /api/skills/{id}, which applies the
    # owner-only skill policy (FR-003).
    reject_if_skill(existing_prompt, user, db)

    # Check ownership (only owner can toggle favorite)
    check_prompt_ownership(existing_prompt, user)

    # Toggle favorite
    new_favorite_status = not existing_prompt.favorite
    prompt_repo.update(
        prompt_id,
        favorite=new_favorite_status,
        updated_at=datetime.now(UTC),
    )

    db.commit()

    # Log action
    _log_prompt_action(
        "TOGGLE_FAVORITE",
        prompt_id,
        user.id,
        user.username,
        f"favorite={new_favorite_status}",
    )

    return {"success": True, "favorite": new_favorite_status}


@router.post(
    "/{prompt_id}/copy-with-version",
    summary="Copy prompt with version metadata",
    description="""
    Returns prompt content with an embedded version metadata HTML comment line.

    **Access:**
    - Same as getting the prompt: `read` level or above when authentication
      is enabled, otherwise 404 (existence hidden)

    **Response:**
    - 200: Content with the version in its frontmatter or in a trailing comment
    - 401: Invalid or expired access token
    - 404: Prompt not found or invisible to requester
    - 409: Prompt has no semantic version set
    """,
    responses={
        200: {"description": "Content with version metadata"},
        401: {"description": "Invalid or expired access token"},
        404: {"description": "Prompt not found or invisible to requester"},
        409: {"description": "No semantic version set"},
    },
)
async def copy_prompt_with_version(
    prompt_id: int,
    user: User | None = Depends(get_optional_api_user),
    db: Session = Depends(get_db),
):
    """Return prompt content stamped with its semantic version.

    Args:
        prompt_id: Prompt ID
        user: Authenticated user (optional)
        db: Database session

    Returns:
        dict: Content with metadata and semantic_version fields
    """
    prompt_repo = PromptRepository(db)
    prompt = prompt_repo.get_with_relationships(
        prompt_id, visible_to_user_id=prompt_visibility_scope(user)
    )

    if not prompt or (
        auth_settings.auth_enabled and effective_permission(prompt, user, db) is None
    ):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Prompt with ID {prompt_id} not found",
        )

    reject_if_skill(prompt, user, db)

    if not prompt.semantic_version:
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={
                "error": "no_version_set",
                "message": "Assign a semantic version to this prompt before copying with metadata.",
            },
        )

    return {
        "content": stamp_version(prompt.prompt, prompt.semantic_version),
        "semantic_version": prompt.semantic_version,
    }
