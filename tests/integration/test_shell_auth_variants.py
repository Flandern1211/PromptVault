# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at https://mozilla.org/MPL/2.0/.

"""Rendered-page tests for the app shell's authentication variants (spec 012, T048).

The shell macro renders three variants of the same chrome:

* a signed-in regular user: Admin entry present but hidden until the role check
  confirms an admin;
* an admin on ``/admin/*``: Admin entry rendered visible, with the Admin sections
  band;
* ``AUTH_ENABLED=false``: no Shared with me, Profile, Log out, Admin or user
  name, and a Language trigger instead of the Account trigger.

See ``specs/012-app-shell-navigation/contracts/shell-markup.md``.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from src.web import app as app_module
from src.web.dependencies import bypass
from src.web.routers import pages
from tests.integration.test_shell_markup import Node, parse

REGULAR_PAGES = ["/", "/manage-tags", "/import-export", "/auth/profile"]
ADMIN_PAGES = ["/admin/users", "/admin/sessions"]
# Pages that render without a session when authentication is disabled.
ANONYMOUS_PAGES = ["/", "/favorites", "/skills", "/manage-categories", "/manage-tags"]
LANGUAGE_CODES = ["en", "fr", "es", "de", "zh-CN"]


def _by_id(root: Node, element_id: str) -> list[Node]:
    return [n for n in root.walk() if n.get("id") == element_id]


def _text(node: Node) -> str:
    return "".join(t for n in node.walk() for t in n.text_parts).strip()


def _language_groups(root: Node) -> list[Node]:
    """Groups whose own children are language buttons."""
    return [
        n
        for n in root.walk()
        if n.get("role") == "group"
        and any(c.tag == "button" and c.get("data-lang") for c in n.children)
    ]


def _language_buttons(group: Node) -> list[Node]:
    return [n for n in group.walk() if n.tag == "button" and n.get("data-lang")]


@pytest.fixture
def user_headers(skill_api):
    return skill_api.login("variants-user-id", "variants_user", role="editor")


@pytest.fixture
def admin_headers(skill_api):
    return skill_api.login("variants-admin-id", "variants_admin", role="admin")


@pytest.fixture
def anonymous_mode(monkeypatch: pytest.MonkeyPatch):
    """Switch the page routes to ``AUTH_ENABLED=false`` for one test."""
    settings = SimpleNamespace(auth_enabled=False)
    monkeypatch.setattr(app_module, "auth_settings", settings)
    monkeypatch.setattr(pages, "auth_settings", settings)
    monkeypatch.setattr(bypass, "auth_settings", settings)


def _get(skill_api, path: str, headers=None) -> Node:
    response = skill_api.client.get(path, headers=headers, follow_redirects=False)
    assert response.status_code == 200, f"{path}: {response.status_code}"
    return parse(response.text)


@pytest.mark.parametrize("path", REGULAR_PAGES)
class TestRegularUser:
    def test_admin_entries_are_hidden_by_default(self, path, skill_api, user_headers):
        root = _get(skill_api, path, user_headers)
        for entry_id in ("admin-btn", "admin-btn-mobile"):
            entries = _by_id(root, entry_id)
            assert len(entries) == 1, f"{path}: {entry_id}"
            assert "hidden" in entries[0].attrs, f"{path}: {entry_id} must start hidden"

    def test_account_menu_offers_profile_language_and_logout(
        self, path, skill_api, user_headers
    ):
        root = _get(skill_api, path, user_headers)
        assert len(_by_id(root, "account-menu-btn")) == 1
        menu = _by_id(root, "account-menu")[0]
        assert [a.get("href") for a in menu.find_all("a")] == ["/auth/profile"]
        assert len(_by_id(menu, "logout-btn")) == 1
        assert len(_by_id(menu, "account-user-name")) == 1
        assert len(_by_id(menu, "account-user-role")) == 1
        groups = _language_groups(menu)
        assert len(groups) == 1
        assert [
            b.get("data-lang") for b in _language_buttons(groups[0])
        ] == LANGUAGE_CODES

    def test_drawer_offers_shared_logout_and_language(
        self, path, skill_api, user_headers
    ):
        root = _get(skill_api, path, user_headers)
        drawer = _by_id(root, "mobile-sidebar")[0]
        hrefs = {a.get("href") for a in drawer.find_all("a")}
        assert "/shared" in hrefs
        assert len(_by_id(drawer, "logout-btn-mobile")) == 1
        assert len(_language_groups(drawer)) == 1

    def test_language_buttons_start_unpressed_in_a_named_group(
        self, path, skill_api, user_headers
    ):
        root = _get(skill_api, path, user_headers)
        groups = _language_groups(root)
        assert len(groups) == 2  # account menu and drawer
        for group in groups:
            assert group.get("aria-label")
            for button in _language_buttons(group):
                assert button.get("aria-pressed") == "false"
                assert button.get("lang") == button.get("data-lang")


@pytest.mark.parametrize("path", ADMIN_PAGES)
class TestAdminPages:
    def test_admin_entries_are_visible(self, path, skill_api, admin_headers):
        root = _get(skill_api, path, admin_headers)
        for entry_id in ("admin-btn", "admin-btn-mobile"):
            entries = _by_id(root, entry_id)
            assert len(entries) == 1, f"{path}: {entry_id}"
            assert (
                "hidden" not in entries[0].attrs
            ), f"{path}: {entry_id} must be visible"
            assert [a.get("href") for a in entries[0].find_all("a")][0].startswith(
                "/admin/"
            )

    def test_admin_sections_band_is_rendered(self, path, skill_api, admin_headers):
        root = _get(skill_api, path, admin_headers)
        bands = [
            n for n in root.find_all("nav") if n.get("aria-label") == "Admin sections"
        ]
        assert len(bands) == 1

    def test_account_menu_still_has_logout(self, path, skill_api, admin_headers):
        root = _get(skill_api, path, admin_headers)
        assert len(_by_id(root, "logout-btn")) == 1
        assert len(_by_id(root, "logout-btn-mobile")) == 1


@pytest.mark.usefixtures("anonymous_mode")
@pytest.mark.parametrize("path", ANONYMOUS_PAGES)
class TestAuthDisabled:
    def _root(self, path, skill_api) -> Node:
        skill_api.client.cookies.clear()
        return _get(skill_api, path)

    def test_no_account_only_entries(self, path, skill_api):
        root = self._root(path, skill_api)
        hrefs = {a.get("href") for a in root.find_all("a")}
        assert "/shared" not in hrefs
        assert "/auth/profile" not in hrefs
        for forbidden in (
            "logout-btn",
            "logout-btn-mobile",
            "account-user-name",
            "account-user-role",
            "admin-btn",
            "admin-btn-mobile",
        ):
            assert not _by_id(root, forbidden), f"{path}: {forbidden} must not render"

    def test_language_trigger_replaces_the_account_trigger(self, path, skill_api):
        root = self._root(path, skill_api)
        triggers = _by_id(root, "account-menu-btn")
        assert len(triggers) == 1
        label = " ".join(
            n.get("data-i18n") or "" for n in triggers[0].walk() if n.get("data-i18n")
        )
        assert "nav.language" in label
        assert "nav.account" not in label

    def test_language_menu_holds_only_the_language_group(self, path, skill_api):
        root = self._root(path, skill_api)
        menu = _by_id(root, "account-menu")[0]
        assert menu.get("aria-label") == "Language"
        assert not menu.find_all("a")
        groups = _language_groups(menu)
        assert len(groups) == 1
        assert [
            b.get("data-lang") for b in _language_buttons(groups[0])
        ] == LANGUAGE_CODES

    def test_drawer_keeps_language_without_account_items(self, path, skill_api):
        root = self._root(path, skill_api)
        drawer = _by_id(root, "mobile-sidebar")[0]
        assert len(_language_groups(drawer)) == 1
        assert "/shared" not in {a.get("href") for a in drawer.find_all("a")}
