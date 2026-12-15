# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The list and detail response models accept each other's payloads."""

from src.web.models.prompt_responses import (
    PromptListResponse,
    PromptResponse,
    PromptSummary,
)
from src.web.routers.prompts_shared import _prompt_to_dict


def _base() -> dict:
    return {
        "id": 1,
        "item_type": "prompt",
        "title": "Marketing email",
        "category": "Marketing",
        "tags": ["email"],
        "note": "",
        "favorite": False,
        "user_id": "u1",
        "created_at": None,
        "updated_at": None,
    }


def test_summary_accepts_a_list_payload_without_the_body() -> None:
    summary = PromptSummary.model_validate(
        {**_base(), "preview": "Write a marketing email"}
    )

    assert summary.preview == "Write a marketing email"
    assert summary.prompt is None


def test_summary_still_accepts_a_full_prompt() -> None:
    summary = PromptSummary.model_validate(
        {**_base(), "prompt": "Write a marketing email"}
    )

    assert summary.prompt == "Write a marketing email"


def test_detail_requires_the_body() -> None:
    response = PromptResponse.model_validate(
        {**_base(), "prompt": "Write a marketing email"}
    )

    assert response.prompt == "Write a marketing email"


def test_list_response_accepts_a_preview_only_item() -> None:
    payload = {
        "prompts": {"1": {**_base(), "preview": "Write a marketing email"}},
        "order": ["1"],
        "page": 1,
        "limit": 25,
        "total_pages": 1,
        "total_count": 1,
        "has_next": False,
        "has_previous": False,
    }

    parsed = PromptListResponse.model_validate(payload)

    assert parsed.prompts["1"].preview == "Write a marketing email"


def test_the_list_body_is_nullable_so_old_clients_still_validate() -> None:
    """The change is a break in content only: the field stays, now nullable."""
    field = PromptSummary.model_json_schema(mode="validation")["properties"]["prompt"]
    assert {"type": "string"} in field["anyOf"] and {"type": "null"} in field["anyOf"]
    assert "breaking change" in field["description"]
    # A payload from the old shape (with a body) still parses.
    assert PromptSummary.model_validate({**_base(), "prompt": "Body"}).prompt == "Body"
    # The detail schema keeps the body required.
    detail = PromptResponse.model_json_schema(mode="validation")
    assert detail["properties"]["prompt"]["type"] == "string"
    assert "prompt" in detail["required"]


def test_list_pages_send_the_body_as_an_explicit_null() -> None:
    """The projection keeps the key so old clients parse the page."""

    class _Row:
        item_type = "prompt"
        id = 1
        title = "Marketing email"
        prompt = "First line\nSecond line"
        category = None
        tags: list = []
        favorite = False
        user_id = "u1"
        created_at = None
        updated_at = None
        note = ""
        semantic_version = None

    payload = _prompt_to_dict(_Row(), preview_only=True)  # type: ignore[arg-type]
    assert payload["prompt"] is None
    assert payload["preview"] == "First line Second line"
    summary = PromptSummary.model_validate({**_base(), **payload})
    assert summary.prompt is None


def test_the_favorite_body_takes_an_explicit_value() -> None:
    from src.web.models.requests import FavoriteRequest

    schema = FavoriteRequest.model_json_schema(mode="validation")
    assert schema["properties"]["favorite"]["type"] == "boolean"
    assert schema["required"] == ["favorite"]
