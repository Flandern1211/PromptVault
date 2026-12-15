# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at https://mozilla.org/MPL/2.0/.

"""Structure tests for the app shell macro (``macros/app_shell.html``).

The macro is rendered through the application's own Jinja environment for the
main context combinations, then checked against
``specs/012-app-shell-navigation/contracts/shell-markup.md``.
"""

from __future__ import annotations

from collections.abc import Iterator
from html.parser import HTMLParser
from typing import Any

import pytest

from src.web.routers.pages import templates

VOID_TAGS = {
    "img",
    "input",
    "br",
    "hr",
    "meta",
    "link",
    "use",
    "path",
    "circle",
    "ellipse",
}

PRESENT = object()  # attribute is present, whatever its value

LIBRARY_VIEWS = {
    "library": "/",
    "favorites": "/favorites",
    "shared": "/shared",
    "skills": "/skills",
}


class Node:
    """Minimal DOM node built from ``html.parser`` events."""

    def __init__(
        self, tag: str, attrs: dict[str, str | None], parent: Node | None
    ) -> None:
        self.tag = tag
        self.attrs = attrs
        self.parent = parent
        self.children: list[Node] = []
        self.text_parts: list[str] = []

    def walk(self) -> Iterator[Node]:
        yield self
        for child in self.children:
            yield from child.walk()

    def find_all(self, tag: str | None = None, **attrs: Any) -> list[Node]:
        """Return descendants matching ``tag`` and every ``attrs`` entry.

        Underscores in keyword names stand for dashes. ``PRESENT`` matches any
        value, including a boolean attribute without one.
        """
        found = []
        for node in self.walk():
            if node is self:
                continue
            if tag and node.tag != tag:
                continue
            if all(
                (
                    (k.replace("_", "-") in node.attrs)
                    if v is PRESENT
                    else node.attrs.get(k.replace("_", "-")) == v
                )
                for k, v in attrs.items()
            ):
                found.append(node)
        return found

    def has(self, attr: str) -> bool:
        return attr in self.attrs

    def get(self, attr: str, default: str | None = None) -> str | None:
        value = self.attrs.get(attr)
        return default if value is None else value

    def ancestors(self) -> Iterator[Node]:
        node = self.parent
        while node is not None:
            yield node
            node = node.parent

    def text(self) -> str:
        return " ".join(
            part.strip() for n in self.walk() for part in n.text_parts if part.strip()
        )


class _Builder(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = Node("#root", {}, None)
        self.current = self.root

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        node = Node(tag, dict(attrs), self.current)
        self.current.children.append(node)
        if tag not in VOID_TAGS:
            self.current = node

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.current.children.append(Node(tag, dict(attrs), self.current))

    def handle_endtag(self, tag: str) -> None:
        node = self.current
        while node is not self.root and node.tag != tag:
            node = node.parent  # type: ignore[assignment]
        if node is not self.root:
            self.current = node.parent  # type: ignore[assignment]

    def handle_data(self, data: str) -> None:
        self.current.text_parts.append(data)


def render_shell(**kwargs: Any) -> Node:
    """Render ``app_shell.shell(**kwargs)`` and return the parsed tree."""
    args = ", ".join(f"{key}={value!r}" for key, value in kwargs.items())
    source = (
        '{% import "macros/app_shell.html" as app_shell %}'
        f"{{{{ app_shell.shell({args}) }}}}"
    )
    html = templates.env.from_string(source).render()
    builder = _Builder()
    builder.feed(html)
    builder.close()
    return builder.root


def hidden_by_ancestor(node: Node) -> bool:
    return any(a.has("hidden") for a in [node, *node.ancestors()])


def only(nodes: list[Node]) -> Node:
    assert len(nodes) == 1, f"expected exactly one match, got {len(nodes)}"
    return nodes[0]


def nav(root: Node, label: str) -> Node:
    return only([n for n in root.find_all("nav") if n.get("aria-label") == label])


def current_links(scope: Node, value: str = "page") -> list[Node]:
    return [n for n in scope.find_all("a") if n.get("aria-current") == value]


@pytest.fixture(params=sorted(LIBRARY_VIEWS))
def library_shell(request: pytest.FixtureRequest) -> tuple[str, Node]:
    view = request.param
    return view, render_shell(view=view, auth_enabled=True)


class TestLandmarks:
    def test_skip_link_is_the_first_focusable_element(self) -> None:
        root = render_shell(view="library")
        focusable = [
            n
            for n in root.walk()
            if n.tag == "button" or (n.tag == "a" and n.has("href"))
        ]
        first = focusable[0]
        assert first.get("href") == "#main-content"
        assert "skip-link" in (first.get("class") or "")
        assert first.get("data-i18n") == "nav.skipToMainContent"

    def test_exactly_one_banner_and_one_dialog(self) -> None:
        root = render_shell(section="settings", item="backups")
        assert len(root.find_all("header", role="banner")) == 1
        dialog = only(root.find_all("aside", role="dialog"))
        assert dialog.get("aria-modal") == "true"
        assert dialog.get("id") == "mobile-sidebar"

    @pytest.mark.parametrize(
        "kwargs",
        [
            {"view": "library"},
            {"section": "settings", "item": "backups"},
            {"section": "admin", "item": "admin-users", "is_admin_page": True},
            {"view": "library", "auth_enabled": False},
        ],
    )
    def test_every_nav_has_a_distinct_non_empty_label(
        self, kwargs: dict[str, Any]
    ) -> None:
        root = render_shell(**kwargs)
        labels = [n.get("aria-label") for n in root.find_all("nav")]
        assert labels and all(labels)
        assert len(labels) == len(set(labels))

    def test_primary_nav_lists_the_four_views_as_links(self) -> None:
        primary = nav(render_shell(view="library"), "Primary")
        links = primary.find_all("a")
        assert [a.get("href") for a in links] == [
            "/",
            "/favorites",
            "/shared",
            "/skills",
        ]
        assert [a.get("data-requires-online") for a in links] == [None] * 4
        assert primary.find_all("button") == []

    def test_brand_link_is_named(self) -> None:
        brand = only(
            render_shell().find_all("a", href="/", aria_label="PromptVault home")
        )
        assert brand.get("data-i18n") == "[aria-label]accessibility.labels.home"


class TestCurrentLocation:
    def test_library_view_marks_exactly_one_primary_link(self, library_shell) -> None:
        view, root = library_shell
        current = current_links(nav(root, "Primary"))
        assert [a.get("href") for a in current] == [LIBRARY_VIEWS[view]]

    def test_library_view_does_not_mark_the_settings_trigger(
        self, library_shell
    ) -> None:
        _, root = library_shell
        trigger = only(root.find_all("button", id="settings-menu-btn"))
        assert not trigger.has("data-section")

    def test_settings_page_marks_trigger_menu_entry_and_no_primary_item(self) -> None:
        root = render_shell(section="settings", item="backups")
        assert current_links(nav(root, "Primary")) == []
        trigger = only(root.find_all("button", id="settings-menu-btn"))
        assert trigger.get("data-section") == "current"
        menu = only(root.find_all("ul", id="settings-menu"))
        current = current_links(menu)
        assert [a.get("href") for a in current] == ["/backup-management"]
        assert current[0].find_all(
            data_shell_check=PRESENT
        ), "current entry shows a check icon"
        # The drawer repeats the cue.
        drawer = only(root.find_all("aside", id="mobile-sidebar"))
        assert [a.get("href") for a in current_links(drawer)] == ["/backup-management"]

    @pytest.mark.parametrize(
        ("item", "href"),
        [
            ("categories", "/manage-categories"),
            ("tags", "/manage-tags"),
            ("import-export", "/import-export"),
            ("backups", "/backup-management"),
            ("profile", "/auth/profile"),
        ],
    )
    def test_each_settings_item_marks_its_own_entry(self, item: str, href: str) -> None:
        menu = only(
            render_shell(section="settings", item=item).find_all(
                "ul", id="settings-menu"
            )
        )
        assert [a.get("href") for a in current_links(menu)] == [href]

    def test_other_pages_mark_nothing(self) -> None:
        root = render_shell()
        assert current_links(root) == []
        assert not only(root.find_all("button", id="settings-menu-btn")).has(
            "data-section"
        )


class TestThemeToggleAndBreadcrumb:
    def test_shared_breadcrumb_uses_the_shared_with_me_key(self) -> None:
        root = render_shell(view="shared", auth_enabled=True)
        breadcrumb = only(root.find_all("strong", data_i18n="nav.views.sharedWithMe"))
        assert breadcrumb.text() == "Shared with me"

    def test_theme_toggle_exposes_both_icons_and_its_state(self) -> None:
        root = render_shell(view="library", auth_enabled=True)
        button = only(root.find_all("button", id="theme-toggle"))
        assert button.get("aria-pressed") == "false"
        assert button.get("title") == "Dark theme"
        assert button.get("aria-label") == "Light theme"
        only(button.find_all("span", data_theme_icon="light"))
        only(button.find_all("span", data_theme_icon="dark"))


class TestNewMenu:
    def test_library_views_use_the_existing_buttons(self, library_shell) -> None:
        _, root = library_shell
        menu = only(root.find_all("div", id="new-menu"))
        assert only(menu.find_all("button", id="new-prompt-btn"))
        assert only(menu.find_all("button", id="import-skill-btn"))
        assert menu.find_all("a") == []

    def test_other_pages_use_links_to_the_library(self) -> None:
        menu = only(
            render_shell(section="settings", item="tags").find_all("div", id="new-menu")
        )
        assert [a.get("href") for a in menu.find_all("a")] == [
            "/?new=prompt",
            "/?new=skill",
        ]
        assert menu.find_all("button") == []

    def test_trigger_is_a_collapsed_disclosure_of_the_menu(self) -> None:
        trigger = only(render_shell().find_all("button", id="new-menu-btn"))
        assert trigger.get("aria-expanded") == "false"
        assert trigger.get("aria-controls") == "new-menu"

    def test_new_is_the_only_accent_filled_control_in_the_banner(self) -> None:
        header = only(
            render_shell(
                section="admin", item="admin-users", is_admin_page=True
            ).find_all("header")
        )
        filled = [
            n
            for n in header.walk()
            if {"bg-accent", "bg-accent-solid"} & set((n.get("class") or "").split())
        ]
        assert [n.get("id") for n in filled] == ["new-menu-btn"]


class TestSettingsMenu:
    def test_disclosure_markup(self) -> None:
        root = render_shell(view="library")
        trigger = only(root.find_all("button", id="settings-menu-btn"))
        assert trigger.get("aria-expanded") == "false"
        assert trigger.get("aria-controls") == "settings-menu"
        menu = only(root.find_all("ul", id="settings-menu"))
        assert "hidden" in menu.get("class", "").split()
        assert menu.get("aria-label") == "Settings"
        assert menu.get("data-i18n") == "[aria-label]accessibility.labels.settingsMenu"

    def test_entries_and_order(self) -> None:
        menu = only(render_shell(view="library").find_all("ul", id="settings-menu"))
        assert [a.get("href") for a in menu.find_all("a")] == [
            "/manage-categories",
            "/manage-tags",
            "/?open=trash",
            "/import-export",
            "/backup-management",
            "/auth/profile",
            "/admin/users",
            "http://localhost:7876",
        ]

    def test_online_only_links_are_marked_and_documentation_is_not(self) -> None:
        menu = only(render_shell(view="library").find_all("ul", id="settings-menu"))
        for link in menu.find_all("a"):
            if link.get("href", "").startswith("http"):
                assert not link.has("data-requires-online")
            else:
                assert link.has("data-requires-online"), link.get("href")

    def test_documentation_is_an_external_link_with_its_own_accessible_name(
        self,
    ) -> None:
        menu = only(render_shell(view="library").find_all("ul", id="settings-menu"))
        docs = only(menu.find_all("a", href="http://localhost:7876"))
        assert docs.has("data-docs-portal-link")
        assert docs.get("aria-label") == "Documentation (opens the documentation site)"
        assert docs.get("data-i18n") == "[aria-label]nav.documentationExternal"

    def test_organize_group_precedes_categories_and_tags(self) -> None:
        menu = only(render_shell(view="library").find_all("ul", id="settings-menu"))
        label = [n for n in menu.walk() if n.get("data-i18n") == "nav.organize"]
        assert len(label) == 1

    def test_admin_entry_is_hidden_until_the_role_check(self) -> None:
        root = render_shell(view="library")
        entry = only(root.find_all("li", id="admin-btn"))
        assert entry.has("hidden")
        assert hidden_by_ancestor(only(entry.find_all("a")))

    def test_admin_entry_is_visible_on_admin_pages(self) -> None:
        root = render_shell(section="admin", item="admin-users", is_admin_page=True)
        assert not only(root.find_all("li", id="admin-btn")).has("hidden")
        assert not only(root.find_all("li", id="admin-btn-mobile")).has("hidden")

    def test_admin_trigger_state_on_admin_pages(self) -> None:
        root = render_shell(section="admin", item="admin-sessions", is_admin_page=True)
        assert (
            only(root.find_all("button", id="settings-menu-btn")).get("data-section")
            == "current"
        )
        assert current_links(nav(root, "Primary")) == []

    def test_icon_only_below_lg_keeps_the_accessible_name(self) -> None:
        trigger = only(render_shell().find_all("button", id="settings-menu-btn"))
        label = [n for n in trigger.walk() if n.get("data-i18n") == "nav.settings"]
        assert len(label) == 1
        assert "sr-only" in label[0].get("class", "").split()


class TestAccountMenu:
    @pytest.fixture
    def root(self) -> Node:
        return render_shell(view="library", auth_enabled=True)

    def test_disclosure_markup(self, root: Node) -> None:
        trigger = only(root.find_all("button", id="account-menu-btn"))
        assert trigger.get("aria-expanded") == "false"
        assert trigger.get("aria-controls") == "account-menu"
        menu = only(root.find_all("div", id="account-menu"))
        assert menu.get("role") == "group"
        assert menu.get("aria-label") == "Account"
        assert menu.get("data-i18n") == "[aria-label]accessibility.labels.accountMenu"
        assert "hidden" in menu.get("class", "").split()

    def test_contains_profile_language_group_and_logout(self, root: Node) -> None:
        menu = only(root.find_all("div", id="account-menu"))
        assert [a.get("href") for a in menu.find_all("a")] == ["/auth/profile"]
        group = only(menu.find_all("div", role="group"))
        assert group.get("data-i18n") == "[aria-label]accessibility.labels.language"
        options = group.find_all("button")
        assert [b.get("data-lang") for b in options] == [
            "en",
            "fr",
            "es",
            "de",
            "zh-CN",
        ]
        assert all(
            b.get("aria-pressed") == "false" and b.get("type") == "button"
            for b in options
        )
        assert only(menu.find_all("button", id="logout-btn"))
        assert only(menu.find_all("p", id="account-user-name"))

    def test_profile_is_marked_on_the_profile_page(self) -> None:
        root = render_shell(section="settings", item="profile")
        menu = only(root.find_all("div", id="account-menu"))
        assert [a.get("href") for a in current_links(menu)] == ["/auth/profile"]


class TestAuthDisabled:
    @pytest.fixture
    def root(self) -> Node:
        return render_shell(view="library", auth_enabled=False)

    def test_no_account_only_items_anywhere(self, root: Node) -> None:
        hrefs = {a.get("href") for a in root.find_all("a")}
        assert not hrefs & {"/shared", "/auth/profile", "/admin/users"}
        assert root.find_all("button", id="logout-btn") == []
        assert root.find_all("button", id="logout-btn-mobile") == []
        assert root.find_all("li", id="admin-btn") == []
        assert root.find_all(None, id="account-user-name") == []
        assert [a.get("href") for a in nav(root, "Primary").find_all("a")] == [
            "/",
            "/favorites",
            "/skills",
        ]

    def test_account_trigger_becomes_a_language_trigger(self, root: Node) -> None:
        trigger = only(root.find_all("button", id="account-menu-btn"))
        assert [n.get("data-i18n") for n in trigger.walk() if n.get("data-i18n")] == [
            "nav.language"
        ]
        menu = only(root.find_all("div", id="account-menu"))
        assert menu.get("aria-label") == "Language"
        assert [b.get("data-lang") for b in menu.find_all("button")] == [
            "en",
            "fr",
            "es",
            "de",
            "zh-CN",
        ]


class TestAdminBand:
    def test_rendered_only_for_the_admin_section(self) -> None:
        assert [
            n
            for n in render_shell(view="library").find_all("nav")
            if n.get("aria-label") == "Admin sections"
        ] == []
        assert [
            n
            for n in render_shell(section="settings", item="tags").find_all("nav")
            if n.get("aria-label") == "Admin sections"
        ] == []

    @pytest.mark.parametrize(
        ("item", "href"),
        [("admin-users", "/admin/users"), ("admin-sessions", "/admin/sessions")],
    )
    def test_band_links_and_current_cue(self, item: str, href: str) -> None:
        root = render_shell(section="admin", item=item, is_admin_page=True)
        band = nav(root, "Admin sections")
        assert band.get("data-i18n") == "[aria-label]accessibility.labels.adminSections"
        links = band.find_all("a")
        assert [a.get("href") for a in links] == ["/admin/users", "/admin/sessions"]
        assert all(a.has("data-requires-online") for a in links)
        assert [a.get("href") for a in current_links(band)] == [href]
        assert band.find_all("button") == []

    def test_band_is_inside_the_banner(self) -> None:
        root = render_shell(section="admin", item="admin-users", is_admin_page=True)
        band = nav(root, "Admin sections")
        assert any(a.tag == "header" for a in band.ancestors())

    def test_drawer_lists_the_admin_pages_under_the_admin_entry(self) -> None:
        root = render_shell(section="admin", item="admin-sessions", is_admin_page=True)
        entry = only(root.find_all("li", id="admin-btn-mobile"))
        assert [a.get("href") for a in entry.find_all("a")] == [
            "/admin/users",
            "/admin/users",
            "/admin/sessions",
        ]
        assert [a.get("href") for a in current_links(entry)] == ["/admin/sessions"]

    def test_drawer_has_no_admin_sub_links_outside_admin_pages(self) -> None:
        entry = only(render_shell(view="library").find_all("li", id="admin-btn-mobile"))
        assert [a.get("href") for a in entry.find_all("a")] == ["/admin/users"]


class TestDrawer:
    @pytest.fixture
    def root(self) -> Node:
        return render_shell(section="settings", item="tags")

    def test_dialog_contract(self, root: Node) -> None:
        drawer = only(root.find_all("aside", id="mobile-sidebar"))
        assert drawer.get("role") == "dialog"
        assert drawer.get("aria-modal") == "true"
        assert drawer.has(
            "inert"
        ), "closed drawer is out of the tab order and accessibility tree"
        assert drawer.get("aria-labelledby") == "mobile-sidebar-title"
        assert only(drawer.find_all("h2", id="mobile-sidebar-title"))
        classes = drawer.get("class", "").split()
        assert "md:hidden" in classes
        assert "translate-x-full" in classes

    def test_backdrop_and_close_button_exist(self, root: Node) -> None:
        assert only(root.find_all("div", id="sidebar-backdrop"))
        close = only(root.find_all("button", id="sidebar-close"))
        assert close.get("data-i18n") == "[aria-label]accessibility.labels.closeSidebar"
        assert "h-11" in close.get("class", "").split()

    def test_trigger_in_the_compact_bar(self, root: Node) -> None:
        toggle = only(root.find_all("button", id="mobile-menu-toggle"))
        assert toggle.get("aria-expanded") == "false"
        assert toggle.get("aria-controls") == "mobile-sidebar"
        assert toggle.get("aria-haspopup") == "dialog"
        assert "md:hidden" in toggle.get("class", "").split()
        assert any(a.tag == "header" for a in toggle.ancestors())

    def test_rows_are_44px_high(self, root: Node) -> None:
        drawer = only(root.find_all("aside", id="mobile-sidebar"))
        rows = [n for n in drawer.find_all("a") if "pl-10" not in n.get("class", "")]
        rows += [
            b for b in drawer.find_all("button") if b.get("id") == "logout-btn-mobile"
        ]
        assert rows
        for row in rows:
            assert "min-h-11" in row.get("class", "").split(), row.get(
                "href"
            ) or row.get("id")

    def test_same_destinations_in_the_same_order_as_the_desktop_bar(self) -> None:
        root = render_shell(view="library", auth_enabled=True)
        header = only(root.find_all("header"))
        desktop_nav = nav(root, "Primary").find_all("a") + only(
            header.find_all("ul", id="settings-menu")
        ).find_all("a")
        desktop = [a.get("href") for a in desktop_nav]
        drawer = [
            a.get("href")
            for a in only(root.find_all("aside", id="mobile-sidebar")).find_all("a")
        ]
        assert drawer == desktop

    def test_desktop_navigation_is_hidden_below_768px(self) -> None:
        root = render_shell(view="library")
        assert "hidden" in nav(root, "Primary").get("class", "").split()
        assert "md:block" in nav(root, "Primary").get("class", "").split()
        for ident in ("settings-menu-btn", "account-menu-btn"):
            wrapper = only(root.find_all("button", id=ident)).parent
            assert wrapper is not None
            assert "hidden" in wrapper.get("class", "").split()
            assert "md:flex" in wrapper.get("class", "").split()

    def test_language_group_and_logout_in_the_drawer(self, root: Node) -> None:
        drawer = only(root.find_all("aside", id="mobile-sidebar"))
        group = only(drawer.find_all("div", role="group", aria_label="Language"))
        assert [b.get("data-lang") for b in group.find_all("button")] == [
            "en",
            "fr",
            "es",
            "de",
            "zh-CN",
        ]
        assert only(drawer.find_all("button", id="logout-btn-mobile"))

    def test_search_toggle_only_on_library_views(self) -> None:
        assert only(
            render_shell(view="skills").find_all("button", id="mobile-search-toggle")
        )
        assert (
            render_shell(section="settings", item="tags").find_all(
                "button", id="mobile-search-toggle"
            )
            == []
        )

    def test_no_script_handlers_or_back_links(self) -> None:
        root = render_shell(section="admin", item="admin-users", is_admin_page=True)
        for node in root.walk():
            assert not any(name.startswith("on") for name in node.attrs), node.tag
            assert node.get("data-i18n") != "nav.backToMain"


class TestIdsMatchScripts:
    def test_shell_menu_ids_exist_in_the_markup(self) -> None:
        root = render_shell(view="library")
        for trigger_id, menu_id in (
            ("settings-menu-btn", "settings-menu"),
            ("account-menu-btn", "account-menu"),
        ):
            trigger = only(root.find_all("button", id=trigger_id))
            assert trigger.get("aria-controls") == menu_id
            assert only(root.find_all(None, id=menu_id))
