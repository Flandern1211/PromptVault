# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Prompt read/search routes (public with optional authentication).

Contains the list and search endpoints. When authentication is enabled,
invalid credentials return HTTP 401 so clients can refresh and retry.
"""

import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from src.config.auth_config import auth_settings
from src.db.models.user import User
from src.db.repositories.prompt_repository import PromptRepository
from src.db.repositories.skill_version_repository import SkillVersionRepository
from src.db.session import get_db
from src.web.dependencies.auth import get_optional_api_user
from src.web.routers.prompts_shared import (
    DEFAULT_PAGE_SIZE,
    _build_pagination_envelope,
    _prompt_to_dict,
    normalize_pagination,
    prompt_visibility_scope,
)

ItemTypeFilter = Literal["all", "prompt", "skill"]


def _item_type_arg(item_type: ItemTypeFilter) -> str | None:
    """Map the ``item_type`` query value to the repository argument (None = all)."""
    return None if item_type == "all" else item_type


# Configure logging
logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/prompts",
    tags=["Prompts"],
)


# ============================================================================
# Read Endpoints (Public with Optional Authentication)
# ============================================================================


@router.get(
    "",
    summary="List all prompts",
    description="""
    List all prompts with optional personalization for authenticated users.

    **Public Access:**
    - Anonymous requests see an empty list when authentication is enabled
    - When authentication is disabled, all prompts are visible
    - Invalid credentials return HTTP 401 when authentication is enabled

    **Personalized Results (Optional):**
    - If authenticated, user's own prompts are marked
    - Future: Could filter or sort by user preferences

    **Response:**
    - Returns one page of prompts with pagination metadata
    - Includes category and tags, and a short `preview` instead of the body
      (`GET /api/prompts/{id}` returns the full prompt)

    **Query Parameters:**
    - page: Page number, 1-indexed (default 1; values <1 normalize to 1)
    - limit: Page size (default 50; clamped to a maximum of 100)
    - item_type: `all` (default), `prompt` or `skill`. Skill items omit the
      `prompt` body (see `SkillSummary`)
    """,
    responses={
        200: {"description": "Prompts retrieved successfully"},
        401: {"description": "Invalid or expired access token"},
    },
)
async def list_prompts(
    page: int = 1,
    limit: int = DEFAULT_PAGE_SIZE,
    filter: str | None = None,
    item_type: ItemTypeFilter = "all",
    user: User | None = Depends(get_optional_api_user),
    db: Session = Depends(get_db),
):
    """List prompts with offset pagination (public access with optional personalization).

    Args:
        page: Page number, 1-indexed
        limit: Page size
        filter: 'shared-with-me' narrows to explicit grants only (excludes
            legacy-public prompts); any other value is ignored
        item_type: 'all' (default), 'prompt' or 'skill'
        user: Authenticated user (optional)
        db: Database session

    Returns:
        dict: Pagination envelope with items dictionary keyed by ID
    """
    page, limit = normalize_pagination(page, limit)

    prompt_repo = PromptRepository(db)
    visible_to_user_id = prompt_visibility_scope(user)
    shared_only = filter == "shared-with-me"
    type_filter = _item_type_arg(item_type)
    # No search query here, so the plain-listing path applies regardless of
    # `ranked`; the repository orders by updated_at (newest first, undated
    # last), then id, so pages never overlap whatever the creation dates.
    prompts, total_count = prompt_repo.search_page(
        limit=limit,
        offset=(page - 1) * limit,
        visible_to_user_id=visible_to_user_id,
        shared_only=shared_only,
        item_type=type_filter,
    )

    # A list page carries a preview, never the full body of every prompt.
    # Skill version numbers are fetched in one batch so the page is not N+1.
    latest_versions = SkillVersionRepository(db).latest_by_prompt_ids(
        prompt.id for prompt, _ in prompts if prompt.item_type == "skill"
    )
    prompts_dict = {}
    for prompt, _match_context in prompts:
        prompts_dict[str(prompt.id)] = _prompt_to_dict(
            prompt,
            viewer=user,
            session=db,
            preview_only=True,
            latest_versions=latest_versions,
        )

    result = _build_pagination_envelope(prompts_dict, page, limit, total_count)

    if user:
        logger.debug(f"User {user.username} ({user.id}) accessed prompt list")

    return result


@router.get(
    "/search",
    summary="Search prompts",
    description="""
    Search and filter prompts based on various criteria.

    **Public Access:**
    - Anyone can search prompts
    - No authentication required

    **Full-text ranking:**
    - By default `search` matches whole words and runs against a full-text index (SQLite FTS5 / PostgreSQL
      tsvector+GIN), ranked title > prompt body > note. Bare multi-word
      queries are OR-joined, so rows matching only some of the words are
      still returned. `"quoted phrases"` match as a
      unit. An unparseable/operator-only query never errors — it falls
      back to a plain substring search and still returns `200`.
    - Each result may include an optional `match_context` field: a snippet
      of the matched body/note text with the match wrapped in
      `[[MATCH]]...[[/MATCH]]` sentinels (not HTML). Present when the
      ranked engine produced a body/note snippet; absent for title-only
      matches, `ranked=false`, `case_sensitive=true` or `partial=true`. Clients must
      HTML-escape the string first, then replace the sentinels with
      `<mark>`/`</mark>` — never render it as raw HTML.

    **Query Parameters:**
    - search: Text to search for in title, prompt content, or notes
    - category: Filter by specific category
    - tag: Filter by specific tag
    - favorites: Show only favorite prompts (requires authentication)
    - partial: Match the whole query as a substring anywhere in the title,
      prompt content, or notes (default `false`; orders by `updated_at desc`)
    - case_sensitive: Match capitalization too (default `false`), with or
      without `partial`
    - ranked: Order results by relevance instead of `updated_at desc`
      (default `true`); explicit `sort` selections, when supported, still
      override relevance. Set `false` to order by `updated_at desc`.
    - page: Page number, 1-indexed (default 1; values <1 normalize to 1)
    - limit: Page size (default 50; clamped to a maximum of 100)
    - item_type: `all` (default), `prompt` or `skill`

    **Authentication:**
    - Optional for general search
    - Invalid credentials return HTTP 401 when authentication is enabled
    - Required for favorites filter
    """,
    responses={
        200: {"description": "Search results retrieved successfully"},
        400: {"description": "Invalid search parameters"},
        401: {"description": "Invalid or expired access token"},
    },
)
async def search_prompts(
    search: str = "",
    category: str = "",
    tag: str = "",
    favorites: bool = False,
    case_sensitive: bool = False,
    ranked: bool = True,
    page: int = 1,
    limit: int = DEFAULT_PAGE_SIZE,
    filter: str | None = None,
    item_type: ItemTypeFilter = "all",
    partial: bool = False,
    user: User | None = Depends(get_optional_api_user),
    db: Session = Depends(get_db),
):
    """Search and filter prompts with offset pagination.

    Args:
        search: Text search query
        category: Category filter
        tag: Tag filter
        favorites: Filter by favorites (requires auth)
        case_sensitive: Match capitalization too (disables snippets)
        ranked: Order by relevance (title > body > note) instead of the
            legacy updated_at-desc ordering; default True
        page: Page number, 1-indexed
        limit: Page size
        filter: 'shared-with-me' narrows to explicit grants only (excludes
            legacy-public prompts); any other value is ignored
        item_type: 'all' (default), 'prompt' or 'skill'
        partial: Substring matching instead of whole words
        user: Authenticated user (optional)
        db: Database session

    Returns:
        dict: Pagination envelope with filtered items; each prompt gains
            an optional `match_context` field (sentinel-wrapped snippet,
            see contracts/search-api.md) when the ranked engine produced
            a body/note match.

    Raises:
        HTTPException: 401 if favorites filter used without authentication
    """
    # Favorites filter requires authentication (only enforced when auth is enabled;
    # anonymous-mode deployments have no logged-in user by design)
    if favorites and not user and auth_settings.auth_enabled:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required to filter by favorites",
            headers={"WWW-Authenticate": "Bearer"},
        )

    page, limit = normalize_pagination(page, limit)

    prompt_repo = PromptRepository(db)

    search_query = search if search else None
    category_filter = category if category else None
    tag_filter = [tag] if tag else None
    favorite_filter = favorites if favorites else None
    visible_to_user_id = prompt_visibility_scope(user)
    shared_only = filter == "shared-with-me"

    prompts, total_count = prompt_repo.search_page(
        query=search_query,
        category=category_filter,
        tags=tag_filter,
        favorite=favorite_filter,
        limit=limit,
        offset=(page - 1) * limit,
        case_sensitive=case_sensitive,
        visible_to_user_id=visible_to_user_id,
        shared_only=shared_only,
        ranked=ranked,
        item_type=_item_type_arg(item_type),
        partial=partial,
    )

    # Search pages carry the preview too; a body match adds its own snippet.
    latest_versions = SkillVersionRepository(db).latest_by_prompt_ids(
        prompt.id for prompt, _ in prompts if prompt.item_type == "skill"
    )
    prompts_dict = {}
    for prompt, match_context in prompts:
        prompt_dict = _prompt_to_dict(
            prompt,
            viewer=user,
            session=db,
            preview_only=True,
            latest_versions=latest_versions,
        )
        if match_context is not None:
            prompt_dict["match_context"] = match_context
        prompts_dict[str(prompt.id)] = prompt_dict

    return _build_pagination_envelope(prompts_dict, page, limit, total_count)
