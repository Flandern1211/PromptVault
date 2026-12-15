# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at https://mozilla.org/MPL/2.0/.

"""Prompt page routes and the sign-in return (014-library-reading-pane).

See ``specs/014-library-reading-pane/contracts/routes-and-api.md``. A prompt
address must never reveal whether the prompt exists: for one view, every
reference gets status 200 and the same body apart from the echoed attribute.
"""

from __future__ import annotations

import re
from types import SimpleNamespace

import pytest

from src.db import session as session_module
from src.db.models import Prompt
from src.web import app as app_module
from src.web.routers import pages
from tests.integration.test_shell_markup import Node, parse

PREFIXES = [("", "library"), ("/favorites", "favorites"), ("/shared", "shared")]
PREFIX_IDS = [view for _, view in PREFIXES]


def _main(root: Node) -> Node:
    (main,) = [n for n in root.find_all("main") if n.get("id") == "main-content"]
    return main


def _without_ref(body: str) -> str:
    stripped, count = re.subn(r'data-selected-ref="[^"]*"', "data-selected-ref", body)
    assert count == 1
    return stripped


@pytest.fixture
def anonymous_mode(monkeypatch: pytest.MonkeyPatch):
    settings = SimpleNamespace(auth_enabled=False)
    monkeypatch.setattr(app_module, "auth_settings", settings)
    monkeypatch.setattr(pages, "auth_settings", settings)


def seed_prompt(owner_id: str, title: str) -> int:
    """Insert a prompt straight through the models."""
    session = session_module.SessionLocal()
    try:
        prompt = Prompt(
            title=title,
            prompt="Body",
            item_type="prompt",
            user_id=owner_id,
            legacy_public=False,
            favorite=False,
        )
        session.add(prompt)
        session.commit()
        return prompt.id
    finally:
        session.close()


@pytest.fixture
def refs(skill_api):
    """An owned, a foreign, a trashed and an unknown prompt, plus bad refs."""
    skill_api.make_user("addr-other-id", "addr_other")
    headers = skill_api.login("addr-user-id", "addr_user")
    owned = seed_prompt("addr-user-id", "Owned")
    foreign = seed_prompt("addr-other-id", "Foreign-Secret")
    trashed = seed_prompt("addr-user-id", "Trashed")
    deleted = skill_api.client.delete(f"/api/prompts/{trashed}", headers=headers)
    assert deleted.status_code in (200, 204), deleted.text
    return [str(owned), str(foreign), str(trashed), "999999", "abc", "9" * 70]


@pytest.mark.parametrize("prefix,view", PREFIXES, ids=PREFIX_IDS)
class TestPromptPages:
    def test_every_reference_gets_the_same_page(self, prefix, view, skill_api, refs):
        responses = [
            skill_api.client.get(f"{prefix}/prompts/{ref}", follow_redirects=False)
            for ref in refs
        ]
        assert [r.status_code for r in responses] == [200] * len(refs)
        assert len({_without_ref(r.text) for r in responses}) == 1
        assert "Foreign-Secret" not in responses[1].text

    def test_the_view_and_reference_are_on_the_main_landmark(
        self, prefix, view, skill_api, refs
    ):
        response = skill_api.client.get(f"{prefix}/prompts/abc")
        main = _main(parse(response.text))
        assert main.get("data-library-view") == view
        assert main.get("data-selected-ref") == "abc"

    def test_a_long_reference_is_not_echoed(self, prefix, view, skill_api, refs):
        response = skill_api.client.get(f"{prefix}/prompts/{'9' * 70}")
        assert _main(parse(response.text)).get("data-selected-ref") == ""

    def test_the_reference_is_escaped(self, prefix, view, skill_api, refs):
        response = skill_api.client.get(f'{prefix}/prompts/"><b>x')
        assert '"><b>x' not in response.text

    def test_signed_out_visitors_return_to_the_address(
        self, prefix, view, skill_api, refs
    ):
        skill_api.client.cookies.clear()
        response = skill_api.client.get(f"{prefix}/prompts/7", follow_redirects=False)
        assert response.status_code == 302
        encoded = f"{prefix}/prompts/7".replace("/", "%2F")
        assert response.headers["location"] == f"/auth/login?next={encoded}"
        assert "no-store" in response.headers["cache-control"]

    def test_signed_out_visitors_with_a_bad_reference_get_no_next(
        self, prefix, view, skill_api, refs
    ):
        skill_api.client.cookies.clear()
        response = skill_api.client.get(f"{prefix}/prompts/abc", follow_redirects=False)
        assert response.headers["location"] == "/auth/login"


class TestSkillPages:
    """``/skills/{ref}`` opens a skill in the reading pane (#155)."""

    def test_every_reference_gets_the_same_page(self, skill_api, refs):
        responses = [
            skill_api.client.get(f"/skills/{ref}", follow_redirects=False)
            for ref in refs
        ]
        assert [r.status_code for r in responses] == [200] * len(refs)
        assert len({_without_ref(r.text) for r in responses}) == 1

    def test_the_view_and_reference_are_on_the_main_landmark(self, skill_api, refs):
        main = _main(parse(skill_api.client.get("/skills/42").text))
        assert main.get("data-library-view") == "skills"
        assert main.get("data-selected-ref") == "42"

    def test_signed_out_visitors_return_to_the_address(self, skill_api, refs):
        skill_api.client.cookies.clear()
        response = skill_api.client.get("/skills/7", follow_redirects=False)
        assert response.status_code == 302
        assert response.headers["location"] == "/auth/login?next=%2Fskills%2F7"


def test_the_library_page_without_a_selection_has_an_empty_reference(skill_api):
    skill_api.login("addr-user-id", "addr_user")
    main = _main(parse(skill_api.client.get("/").text))
    assert main.get("data-selected-ref") == ""


@pytest.mark.parametrize(
    "next_value,expected",
    [
        ("/prompts/5", "/prompts/5"),
        ("//evil.example", "/"),
        ("/admin/users", "/"),
        (None, "/"),
    ],
)
def test_a_signed_in_visitor_on_the_login_page_follows_next(
    next_value, expected, skill_api
):
    skill_api.login("addr-user-id", "addr_user")
    params = {} if next_value is None else {"next": next_value}
    response = skill_api.client.get(
        "/auth/login", params=params, follow_redirects=False
    )
    assert response.status_code == 302
    assert response.headers["location"] == expected


@pytest.mark.usefixtures("anonymous_mode")
class TestAnonymousMode:
    @pytest.mark.parametrize("path", ["/prompts/1", "/favorites/prompts/1"])
    def test_prompt_pages_render_without_a_session(self, path, skill_api):
        skill_api.client.cookies.clear()
        response = skill_api.client.get(path, follow_redirects=False)
        assert response.status_code == 200
        assert _main(parse(response.text)).get("data-selected-ref") == "1"

    def test_shared_prompt_addresses_redirect_to_the_library(self, skill_api):
        skill_api.client.cookies.clear()
        response = skill_api.client.get("/shared/prompts/12", follow_redirects=False)
        assert response.status_code == 302
        assert response.headers["location"] == "/prompts/12"
