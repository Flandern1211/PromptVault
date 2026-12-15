# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""``GET /api/prompts/{id}/rendered``: the rendered view of a prompt (#57)."""

import pytest

MARKDOWN = (
    "# Brief\n\n- For {{audience}}\n- In a [TONE] voice\n\n"
    "<script>alert(1)</script>\n\n[bad](javascript:alert(1)) [ok](https://example.com)\n"
)


def _create(skill_api, headers, text: str = MARKDOWN) -> int:
    response = skill_api.client.post(
        "/api/prompts", headers=headers, data={"title": "Brief", "prompt": text}
    )
    assert response.status_code in (200, 201), response.text
    return response.json()["prompt_id"]


def test_renders_markdown_and_keeps_placeholders(skill_api, skill_owner):
    prompt_id = _create(skill_api, skill_owner)
    response = skill_api.client.get(
        f"/api/prompts/{prompt_id}/rendered", headers=skill_owner
    )
    assert response.status_code == 200
    html = response.json()["html"]
    assert "<h1>Brief</h1>" in html
    assert "<li>For {{audience}}</li>" in html
    assert "[TONE]" in html


def test_uses_the_skill_sanitiser(skill_api, skill_owner):
    prompt_id = _create(skill_api, skill_owner)
    html = skill_api.client.get(
        f"/api/prompts/{prompt_id}/rendered", headers=skill_owner
    ).json()["html"]
    assert "<script" not in html
    assert "&lt;script&gt;" in html
    assert 'href="javascript' not in html
    assert 'href="https://example.com"' in html
    assert 'rel="noopener noreferrer nofollow"' in html


def test_is_hidden_from_other_users(skill_api, skill_owner, skill_other):
    prompt_id = _create(skill_api, skill_owner)
    response = skill_api.client.get(
        f"/api/prompts/{prompt_id}/rendered", headers=skill_other
    )
    assert response.status_code == 404


def test_unknown_prompt_is_404(skill_api, skill_owner):
    response = skill_api.client.get("/api/prompts/424242/rendered", headers=skill_owner)
    assert response.status_code == 404


def test_trashed_prompt_is_404(skill_api, skill_owner):
    prompt_id = _create(skill_api, skill_owner)
    deleted = skill_api.client.delete(f"/api/prompts/{prompt_id}", headers=skill_owner)
    assert deleted.status_code in (200, 204), deleted.text
    response = skill_api.client.get(
        f"/api/prompts/{prompt_id}/rendered", headers=skill_owner
    )
    assert response.status_code == 404


@pytest.mark.parametrize("viewer", ["skill_owner", "skill_other"])
def test_a_skill_is_refused(
    viewer, request, skill_api, skill_owner, skill_zip_valid_wrapped
):
    skill_id = skill_api.import_zip(skill_zip_valid_wrapped, skill_owner).json()[
        "skill"
    ]["id"]
    headers = request.getfixturevalue(viewer)
    response = skill_api.client.get(
        f"/api/prompts/{skill_id}/rendered", headers=headers
    )
    # The owner learns it is a skill; anyone else cannot tell it exists.
    assert response.status_code == (409 if viewer == "skill_owner" else 404)
