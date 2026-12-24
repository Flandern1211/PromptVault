# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this file,
# You can obtain one at https://mozilla.org/MPL/2.0/.

"""Rendered-page tests for the app shell (spec 012, T019).

Every signed-in page must render the one shell from ``macros/app_shell.html``:
a single banner, a labelled Primary navigation, the skip link as the first
focusable element, and no leftover "Back to Main" button or "PromptVault Admin"
title. The Admin sections band exists only on the two admin pages, and the
sign-in pages keep their minimal frame.

See ``specs/012-app-shell-navigation/contracts/shell-markup.md`` and
``contracts/page-routes.md``.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from html.parser import HTMLParser

import pytest

VOID_TAGS = {
    "area",
    "base",
    "br",
    "circle",
    "col",
    "ellipse",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "path",
    "use",
}

SETTINGS_PAGES = [
    "/manage-categories",
    "/manage-tags",
    "/import-export",
    "/backup-management",
    "/auth/profile",
]
ADMIN_PAGES = ["/admin/users", "/admin/sessions"]
# Fetched as an administrator; the backup page is an administrator page too
ADMIN_ONLY_PREFIXES = ("/admin/", "/backup-management")
LIBRARY_PAGES = ["/"]
SHELL_PAGES = LIBRARY_PAGES + SETTINGS_PAGES + ADMIN_PAGES

# "New" is the only primary accent fill in the bar (UI refresh).
ACCENT_FILL = re.compile(r"^bg-accent(-solid)?$")


class Node:
    """Minimal DOM node built from ``html.parser`` events."""

    def __init__(self, tag: str, attrs: dict[str, str | None], parent: Node | None):
        self.tag = tag
        self.attrs = attrs
        self.parent = parent
        self.children: list[Node] = []
        self.text_parts: list[str] = []

    def walk(self) -> Iterator[Node]:
        yield self
        for child in self.children:
            yield from child.walk()

    def find_all(self, tag: str, **attrs: str) -> list[Node]:
        return [
            n
            for n in self.walk()
            if n is not self
            and n.tag == tag
            and all(n.attrs.get(k.replace("_", "-")) == v for k, v in attrs.items())
        ]

    def get(self, name: str) -> str | None:
        return self.attrs.get(name)

    def classes(self) -> list[str]:
        return (self.get("class") or "").split()


class _Builder(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.root = Node("#root", {}, None)
        self.current = self.root

    def handle_starttag(self, tag, attrs):  # type: ignore[no-untyped-def]
        node = Node(tag, dict(attrs), self.current)
        self.current.children.append(node)
        if tag not in VOID_TAGS:
            self.current = node

    def handle_startendtag(self, tag, attrs):  # type: ignore[no-untyped-def]
        self.current.children.append(Node(tag, dict(attrs), self.current))

    def handle_endtag(self, tag):  # type: ignore[no-untyped-def]
        node = self.current
        while node is not self.root and node.tag != tag:
            node = node.parent  # type: ignore[assignment]
        if node is not self.root:
            self.current = node.parent  # type: ignore[assignment]

    def handle_data(self, data):  # type: ignore[no-untyped-def]
        self.current.text_parts.append(data)


def parse(html: str) -> Node:
    builder = _Builder()
    builder.feed(html)
    builder.close()
    return builder.root


@pytest.fixture
def get_page(skill_api):
    """Return ``get_page(path)``: the parsed page and its raw HTML.

    Admin and backup pages are fetched as an admin, every other page as an editor (the
    management pages require that role), both signed in for real (the profile and admin routes check the session).
    """
    user = skill_api.login("shell-user-id", "shell_user", role="editor")
    admin = skill_api.login("shell-admin-id", "shell_admin", role="admin")

    def _get(path: str) -> tuple[Node, str]:
        headers = admin if path.startswith(ADMIN_ONLY_PREFIXES) else user
        response = skill_api.client.get(path, headers=headers, follow_redirects=False)
        assert response.status_code == 200, f"{path}: {response.status_code}"
        return parse(response.text), response.text

    return _get


def _focusable(root: Node) -> list[Node]:
    return [
        n
        for n in root.walk()
        if n.tag in {"button", "select", "textarea"}
        or (n.tag == "a" and "href" in n.attrs)
        or (n.tag == "input" and n.get("type") != "hidden")
    ]


@pytest.mark.parametrize("path", SHELL_PAGES)
class TestSignedInPagesRenderTheShell:
    def test_exactly_one_banner(self, path, get_page):
        root, _ = get_page(path)
        assert len(root.find_all("header", role="banner")) == 1

    def test_one_primary_navigation(self, path, get_page):
        root, _ = get_page(path)
        primary = [n for n in root.find_all("nav") if n.get("aria-label") == "Primary"]
        assert len(primary) == 1

    def test_every_nav_has_a_distinct_label(self, path, get_page):
        root, _ = get_page(path)
        labels = [n.get("aria-label") for n in root.find_all("nav")]
        assert all(labels), f"unlabelled nav on {path}: {labels}"
        assert len(labels) == len(set(labels)), f"duplicate nav labels: {labels}"

    def test_skip_link_is_the_first_focusable_element(self, path, get_page):
        root, _ = get_page(path)
        first = _focusable(root)[0]
        assert first.tag == "a"
        assert first.get("href") == "#main-content"
        assert "skip-link" in first.classes()

    def test_one_main_landmark_with_skip_target(self, path, get_page):
        root, _ = get_page(path)
        mains = [n for n in root.find_all("main") if n.get("id") == "main-content"]
        assert len(mains) == 1

    def test_no_back_to_main_button_or_admin_title(self, path, get_page):
        root, html = get_page(path)
        assert not [
            n for n in root.walk() if n.get("data-i18n") == "nav.backToMain"
        ], "Back to Main button must be gone"
        assert "PromptVault Admin" not in html

    def test_single_mobile_drawer(self, path, get_page):
        root, _ = get_page(path)
        assert len([n for n in root.walk() if n.get("id") == "mobile-sidebar"]) == 1

    def test_command_palette_dialog_is_rendered_once(self, path, get_page):
        root, _ = get_page(path)
        dialogs = [n for n in root.walk() if n.get("id") == "command-palette"]
        assert len(dialogs) == 1
        dialog = dialogs[0]
        assert dialog.get("role") == "dialog"
        assert (
            len([n for n in dialog.walk() if n.get("id") == "command-palette-input"])
            == 1
        )
        assert (
            len([n for n in dialog.walk() if n.get("id") == "command-palette-results"])
            == 1
        )

    def test_banner_controls_are_new_primary_settings_account(self, path, get_page):
        root, _ = get_page(path)
        banner = root.find_all("header", role="banner")[0]
        menu_ids = {"settings-menu", "account-menu", "new-menu"}

        def in_menu(node: Node) -> bool:
            return any(a.get("id") in menu_ids for a in _ancestors(node))

        top_buttons = {
            n.get("id") for n in banner.walk() if n.tag == "button" and not in_menu(n)
        }
        # Compact-bar triggers (search toggle, drawer toggle) are hidden from
        # 768 px up. The theme toggle and the search clear button joined the
        # bar in the Linear-style refresh, next to the four desktop controls
        # (FR-005, SC-002).
        assert top_buttons <= {
            "new-menu-btn",
            "settings-menu-btn",
            "account-menu-btn",
            "theme-toggle",
            "search-input-clear",
            "command-palette-trigger",
            "mobile-menu-toggle",
            "mobile-search-toggle",
        }
        assert {"new-menu-btn", "settings-menu-btn", "account-menu-btn"} <= top_buttons

        primary = [
            n for n in banner.find_all("nav") if n.get("aria-label") == "Primary"
        ]
        links = primary[0].find_all("a")
        assert [a.get("href") for a in links] == [
            "/",
            "/favorites",
            "/shared",
            "/skills",
        ]

    def test_only_new_carries_the_primary_blue_fill(self, path, get_page):
        root, _ = get_page(path)
        banner = root.find_all("header", role="banner")[0]
        filled = [
            n
            for n in banner.walk()
            if n.tag in {"a", "button"}
            and any(ACCENT_FILL.match(c) for c in n.classes())
        ]
        assert [n.get("id") for n in filled] == ["new-menu-btn"]


@pytest.mark.parametrize("path", SHELL_PAGES)
def test_admin_sections_band_only_on_admin_pages(path, get_page):
    root, _ = get_page(path)
    bands = [n for n in root.find_all("nav") if n.get("aria-label") == "Admin sections"]
    assert len(bands) == (1 if path in ADMIN_PAGES else 0)


@pytest.mark.parametrize(
    ("path", "item", "section_current"),
    [
        ("/manage-categories", "/manage-categories", True),
        ("/manage-tags", "/manage-tags", True),
        ("/import-export", "/import-export", True),
        ("/backup-management", "/backup-management", True),
        ("/auth/profile", "/auth/profile", True),
        ("/admin/users", "/admin/users", True),
        ("/admin/sessions", "/admin/sessions", True),
    ],
)
def test_current_location_is_marked(path, item, section_current, get_page):
    root, _ = get_page(path)
    banner = root.find_all("header", role="banner")[0]
    trigger = [n for n in banner.walk() if n.get("id") == "settings-menu-btn"][0]
    assert (trigger.get("data-section") == "current") is section_current
    marked = [
        n
        for n in root.find_all("a")
        if n.get("href") == item and n.get("aria-current") == "page"
    ]
    assert marked, f"{path} has no link to itself marked aria-current=page"


@pytest.mark.parametrize(
    "path",
    ["/auth/login", "/auth/register", "/auth/forgot-password", "/auth/reset-password"],
)
def test_sign_in_pages_keep_the_minimal_frame(path, skill_api):
    response = skill_api.client.get(path, follow_redirects=False)
    assert response.status_code == 200
    root = parse(response.text)
    assert not [n for n in root.find_all("nav") if n.get("aria-label") == "Primary"]
    shell_ids = {"new-menu-btn", "settings-menu-btn", "account-menu-btn"}
    assert not [n for n in root.walk() if n.get("id") in shell_ids]
    # FLA-21 auth pages share the centred 400px card and the self-hosted note.
    cards = [n for n in root.walk() if "auth-card" in n.classes()]
    assert len(cards) == 1
    assert len([n for n in cards[0].walk() if n.tag == "h1"]) == 1
    notes = [n for n in root.walk() if n.get("data-i18n") == "auth.note.selfHosted"]
    assert len(notes) == 1
    # Every auth page offers Simplified Chinese in its language selector.
    options = [
        option.get("value")
        for select in root.walk()
        if "language-selector" in select.classes()
        for option in select.walk()
        if option.tag == "option"
    ]
    assert "zh-CN" in options


def _ancestors(node: Node) -> Iterator[Node]:
    current = node.parent
    while current is not None:
        yield current
        current = current.parent

