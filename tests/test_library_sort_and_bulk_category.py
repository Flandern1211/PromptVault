# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Library sort order and bulk move to category (#158)."""

import pytest

from tests.test_tag_category_management import (  # noqa: F401
    _create_prompt,
    api_auth_headers,
    api_client,
)


def _titles(response) -> list[str]:
    assert response.status_code == 200
    return [p["title"] for p in response.json()["prompts"].values()]


@pytest.mark.parametrize("path", ["/api/prompts", "/api/prompts/search"])
def test_sort_by_title_is_alphabetical(api_client, api_auth_headers, path):
    for title in ("Sort zebra", "Sort Apple", "Sort mango"):
        _create_prompt(api_client, api_auth_headers, title=title)

    response = api_client.get(
        path, headers=api_auth_headers, params={"sort": "title", "limit": 100}
    )
    titles = [t for t in _titles(response) if t.startswith("Sort ")]
    assert titles == ["Sort Apple", "Sort mango", "Sort zebra"]


def test_sort_by_created_lists_newest_first(api_client, api_auth_headers):
    first = _create_prompt(api_client, api_auth_headers, title="Created first")
    second = _create_prompt(api_client, api_auth_headers, title="Created second")

    response = api_client.get(
        "/api/prompts",
        headers=api_auth_headers,
        params={"sort": "created", "limit": 100},
    )
    ids = [int(i) for i in response.json()["prompts"]]
    assert ids.index(second) < ids.index(first)


def test_sort_works_with_search_filter(api_client, api_auth_headers):
    _create_prompt(api_client, api_auth_headers, title="Filtered b", category="SortCat")
    _create_prompt(api_client, api_auth_headers, title="Filtered a", category="SortCat")
    _create_prompt(api_client, api_auth_headers, title="Other", category="Elsewhere")

    response = api_client.get(
        "/api/prompts/search",
        headers=api_auth_headers,
        params={"category": "SortCat", "sort": "title"},
    )
    assert _titles(response) == ["Filtered a", "Filtered b"]


def test_unknown_sort_is_rejected(api_client, api_auth_headers):
    response = api_client.get(
        "/api/prompts", headers=api_auth_headers, params={"sort": "popularity"}
    )
    assert response.status_code == 422


def test_bulk_category_moves_prompts(api_client, api_auth_headers):
    api_client.post(
        "/api/categories", headers=api_auth_headers, json={"name": "Bulk Target"}
    )
    ids = [
        _create_prompt(api_client, api_auth_headers, title=f"Move {n}")
        for n in range(2)
    ]

    response = api_client.post(
        "/api/categories/assign-prompts",
        headers=api_auth_headers,
        json={"prompt_ids": ids, "category": "bulk target"},
    )
    assert response.status_code == 200
    assert response.json()["affected"] == 2
    for prompt_id in ids:
        prompt = api_client.get(
            f"/api/prompts/{prompt_id}", headers=api_auth_headers
        ).json()
        assert prompt["category"] == "Bulk Target"


def test_bulk_category_null_clears_category(api_client, api_auth_headers):
    prompt_id = _create_prompt(
        api_client, api_auth_headers, title="Clear me", category="ToClear"
    )

    response = api_client.post(
        "/api/categories/assign-prompts",
        headers=api_auth_headers,
        json={"prompt_ids": [prompt_id], "category": None},
    )
    assert response.status_code == 200
    prompt = api_client.get(
        f"/api/prompts/{prompt_id}", headers=api_auth_headers
    ).json()
    assert not prompt["category"]


def test_bulk_category_unknown_category_404(api_client, api_auth_headers):
    prompt_id = _create_prompt(api_client, api_auth_headers, title="Nowhere")
    response = api_client.post(
        "/api/categories/assign-prompts",
        headers=api_auth_headers,
        json={"prompt_ids": [prompt_id], "category": "Does Not Exist"},
    )
    assert response.status_code == 404


def test_bulk_category_missing_prompt_404(api_client, api_auth_headers):
    response = api_client.post(
        "/api/categories/assign-prompts",
        headers=api_auth_headers,
        json={"prompt_ids": [999999], "category": None},
    )
    assert response.status_code == 404
