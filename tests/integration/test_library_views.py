# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at https://mozilla.org/MPL/2.0/.

"""Page-route contract tests for the library views (spec 012, T031).

``/``, ``/favorites``, ``/shared`` and ``/skills`` share one handler. Each view
must mark its own primary link current, carry ``data-library-view`` on the main
landmark, name itself in the page title and the ``h1``, and keep the sign-in
redirect (with no prompt data in the body). In anonymous mode ``/favorites`` and
``/skills`` render and ``/shared`` goes back to ``/``.

See ``specs/012-app-shell-navigation/contracts/page-routes.md``.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import quote

import pytest

from src.web import app as app_module
from src.web.routers import pages
from tests.integration.test_shell_markup import Node, parse

VIEWS = [
    # path, data-library-view, primary link href, fallback <title>
    ("/", "library", "/", "PromptVault - Library"),
    ("/favorites", "favorites", "/favorites", "PromptVault - Favorites"),
    ("/shared", "shared", "/shared", "PromptVault - Shared with me"),
    ("/skills", "skills", "/skills", "PromptVault - Skills"),
]
VIEW_IDS = [v[1] for v in VIEWS]
EDITOR_PATHS = [
    "/prompts/new",
    "/prompts/1/edit",
    "/favorites/prompts/new",
    "/favorites/prompts/1/edit",
    "/shared/prompts/new",
    "/shared/prompts/1/edit",
]
NO_STORE = "no-store, no-cache, must-revalidate, max-age=0"
SECRET_TITLE = "Quarterly-Secret-Skill-Title"


def _title(root: Node) -> str:
    titles = root.find_all("title")
    assert len(titles) == 1
    return "".join(titles[0].text_parts).strip()


def _main(root: Node) -> Node:
    mains = [n for n in root.find_all("main") if n.get("id") == "main-content"]
    assert len(mains) == 1
    return mains[0]


def _primary_links(root: Node) -> list[Node]:
    banner = root.find_all("header", role="banner")[0]
    primary = [n for n in banner.find_all("nav") if n.get("aria-label") == "Primary"]
    assert len(primary) == 1
    return primary[0].find_all("a")


@pytest.fixture
def user_headers(skill_api):
    """A signed-in regular user (the login also sets the access-token cookie)."""
    return skill_api.login("views-user-id", "views_user")


@pytest.fixture
def anonymous_mode(monkeypatch: pytest.MonkeyPatch):
    """Switch the page routes to ``AUTH_ENABLED=false`` for one test."""
    settings = SimpleNamespace(auth_enabled=False)
    monkeypatch.setattr(app_module, "auth_settings", settings)
    monkeypatch.setattr(pages, "auth_settings", settings)


@pytest.mark.parametrize("path,view,href,title", VIEWS, ids=VIEW_IDS)
class TestAuthenticatedViews:
    def test_renders_with_the_view_data_attribute(
        self, path, view, href, title, skill_api, user_headers
    ):
        response = skill_api.client.get(path, follow_redirects=False)
        assert response.status_code == 200
        assert _main(parse(response.text)).get("data-library-view") == view

    def test_exactly_one_current_primary_link_matches_the_view(
        self, path, view, href, title, skill_api, user_headers
    ):
        root = parse(skill_api.client.get(path, follow_redirects=False).text)
        current = [a for a in _primary_links(root) if "aria-current" in a.attrs]
        assert [(a.get("href"), a.get("aria-current")) for a in current] == [
            (href, "page")
        ]

    def test_fallback_title_names_the_view(
        self, path, view, href, title, skill_api, user_headers
    ):
        root = parse(skill_api.client.get(path, follow_redirects=False).text)
        assert _title(root) == title

    def test_one_h1_names_the_view(
        self, path, view, href, title, skill_api, user_headers
    ):
        root = parse(skill_api.client.get(path, follow_redirects=False).text)
        h1s = root.find_all("h1")
        assert len(h1s) == 1
        assert f"views.{view}.title" in [n.get("data-i18n") for n in h1s[0].walk()]
        text = "".join(t for n in h1s[0].walk() for t in n.text_parts)
        assert title.removeprefix("PromptVault - ") in text

    def test_result_count_is_a_polite_live_region(
        self, path, view, href, title, skill_api, user_headers
    ):
        root = parse(skill_api.client.get(path, follow_redirects=False).text)
        regions = [n for n in root.walk() if n.get("id") == "library-result-count"]
        assert len(regions) == 1
        assert regions[0].get("aria-live") == "polite"
        assert regions[0].get("role") == "status"
        assert _main(root) in list(_ancestors(regions[0]))

    def test_empty_state_names_the_view_and_offers_a_next_step(
        self, path, view, href, title, skill_api, user_headers
    ):
        root = parse(skill_api.client.get(path, follow_redirects=False).text)
        empty = [n for n in root.walk() if n.get("id") == "prompts-empty-state"]
        assert len(empty) == 1
        keys = [n.get("data-i18n") for n in empty[0].walk()]
        assert f"views.{view}.empty" in keys
        assert [
            n for n in empty[0].walk() if n.tag in {"a", "button"}
        ], "the empty state needs a next step"


def _ancestors(node: Node):
    while node.parent is not None:
        node = node.parent
        yield node


@pytest.mark.parametrize(
    "path",
    [
        "/",
        "/favorites",
        "/shared",
        "/skills",
        "/prompts/1",
        "/favorites/prompts/1",
        "/shared/prompts/1",
        *EDITOR_PATHS,
    ],
)
def test_signed_in_page_does_not_load_prompts(path, skill_api, user_headers):
    skill_api.make_user("views-owner-id", "views_owner")
    skill_api.seed_skill("views-owner-id", title=SECRET_TITLE)
    service = app_module.data_service
    assert service is not None

    with patch.object(service, "load_prompts", wraps=service.load_prompts) as load:
        response = skill_api.client.get(path, follow_redirects=False)

    assert response.status_code == 200
    assert response.context["prompts"] == {}
    load.assert_not_called()


class TestItemTypeControl:
    def test_type_select_is_hidden_only_on_skills(self, skill_api, user_headers):
        def control(path: str) -> Node:
            root = parse(skill_api.client.get(path, follow_redirects=False).text)
            found = [n for n in root.walk() if n.get("id") == "item-type-control"]
            assert len(found) == 1
            return found[0]

        for path in ("/", "/favorites", "/shared"):
            assert "hidden" not in control(path).classes(), path
        assert "hidden" in control("/skills").classes()


class TestSignedOut:
    @pytest.mark.parametrize("path", [*(view[0] for view in VIEWS), *EDITOR_PATHS])
    def test_redirects_to_login_with_no_store_headers_and_no_data(
        self, path, skill_api
    ):
        skill_api.make_user("views-owner-id", "views_owner")
        skill_api.seed_skill("views-owner-id", title=SECRET_TITLE)
        skill_api.client.cookies.clear()

        response = skill_api.client.get(path, follow_redirects=False)

        assert response.status_code == 302
        # The view pages ask to be returned to after sign-in (014, FR-022);
        # ``/`` is the default destination and needs no parameter.
        expected = "/auth/login"
        if path != "/":
            expected += f"?next={quote(path, safe='')}"
        assert response.headers["location"] == expected
        assert response.headers["cache-control"] == NO_STORE
        assert response.headers["pragma"] == "no-cache"
        assert response.headers["expires"] == "0"
        assert "access_token" in response.headers.get("set-cookie", "")
        assert SECRET_TITLE not in response.text


@pytest.mark.usefixtures("anonymous_mode")
class TestAnonymousMode:
    @pytest.mark.parametrize("path", ["/", "/favorites", "/skills"])
    def test_views_render_without_a_session(self, path, skill_api):
        skill_api.client.cookies.clear()
        response = skill_api.client.get(path, follow_redirects=False)
        assert response.status_code == 200

    def test_shared_with_me_redirects_to_the_library(self, skill_api):
        skill_api.client.cookies.clear()
        response = skill_api.client.get("/shared", follow_redirects=False)
        assert response.status_code == 302
        assert response.headers["location"] == "/"

    def test_no_account_only_items_are_rendered(self, skill_api):
        skill_api.client.cookies.clear()
        root = parse(skill_api.client.get("/favorites", follow_redirects=False).text)
        hrefs = {a.get("href") for a in root.find_all("a")}
        assert "/shared" not in hrefs
        assert "/auth/profile" not in hrefs
        assert not [n for n in root.walk() if n.get("id") == "logout-btn"]


@pytest.mark.usefixtures("anonymous_mode")
class TestAnonymousServerRenderedList:
    """Only the Library view may carry server-rendered prompt cards (FR-007, FR-011).

    Favorites, Shared with me and Skills fill their list on the client with the
    view's filter, so an unfiltered server-side list would flash or stay on a
    failed fetch.
    """

    SEED_TITLE = "Anon-Seeded-Card-Title"

    @pytest.fixture(autouse=True)
    def _seed(self, skill_api):
        from src.web import app as web_app

        assert web_app.data_service is not None
        web_app.data_service.add_new_prompt(
            {
                "title": self.SEED_TITLE,
                "prompt": "Body",
                "category": "General",
                "tags": [],
            }
        )

    @staticmethod
    def _list(root: Node) -> Node:
        found = [n for n in root.walk() if n.get("id") == "prompts-list"]
        assert len(found) == 1
        return found[0]

    def test_library_renders_the_cards_server_side(self, skill_api):
        skill_api.client.cookies.clear()
        response = skill_api.client.get("/", follow_redirects=False)
        listing = self._list(parse(response.text))
        assert self.SEED_TITLE in response.text
        assert [n for n in listing.walk() if "prompt-item" in n.classes()]

    @pytest.mark.parametrize("path", ["/favorites", "/skills"])
    def test_other_views_render_the_skeleton_and_no_cards(self, path, skill_api):
        skill_api.client.cookies.clear()
        response = skill_api.client.get(path, follow_redirects=False)
        listing = self._list(parse(response.text))
        assert not [n for n in listing.walk() if "prompt-item" in n.classes()]
        assert [n for n in listing.walk() if n.get("id") == "prompts-skeleton"]
        assert self.SEED_TITLE not in response.text


@pytest.mark.usefixtures("anonymous_mode")
class TestEmptySkillsImportControl:
    """The empty Skills state imports on the current page, so it works offline."""

    def test_import_skill_is_a_button_not_a_link(self, skill_api):
        skill_api.client.cookies.clear()
        root = parse(skill_api.client.get("/skills", follow_redirects=False).text)
        assert not root.find_all("a", id="empty-state-import-skill-link")
        (button,) = root.find_all("button", id="empty-state-import-skill-link")
        assert button.get("type") == "button"
        assert button.get("href") is None
