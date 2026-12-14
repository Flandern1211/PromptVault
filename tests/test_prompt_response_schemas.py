# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The list and detail response models accept each other's payloads."""

from src.web.models.prompt_responses import (
    PromptListResponse,
    PromptResponse,
    PromptSummary,
)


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
