# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Server-side localization for the HTML shell.

The browser still hydrates the same ``data-i18n`` bindings with i18next, but
the first response must already be in the reader's language.  Translating the
rendered markup here keeps every template and macro on one binding contract
instead of duplicating hundreds of Jinja expressions.
"""

from __future__ import annotations

import html
import json
import re
from functools import lru_cache
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

from fastapi import Request

SUPPORTED_LOCALES = ("en", "fr", "es", "de", "zh-CN")
LOCALE_COOKIE = "promptvault.lang"
_LOCALE_DIR = Path(__file__).resolve().parents[2] / "web" / "static" / "locales"
_TEMPLATE_DIR = Path(__file__).resolve().parents[2] / "web" / "templates"
_VOID_TAGS = {
    "area",
    "base",
    "br",
    "col",
    "embed",
    "hr",
    "img",
    "input",
    "link",
    "meta",
    "param",
    "source",
    "track",
    "wbr",
}


@lru_cache(maxsize=1)
def _locale_catalogs() -> dict[str, dict[str, Any]]:
    catalogs: dict[str, dict[str, Any]] = {}
    for locale in SUPPORTED_LOCALES:
        path = _LOCALE_DIR / f"{locale}.json"
        catalogs[locale] = json.loads(path.read_text(encoding="utf-8"))
    return catalogs


def _lookup(catalog: dict[str, Any], key: str) -> str | None:
    value: Any = catalog
    for part in key.split("."):
        if not isinstance(value, dict) or part not in value:
            return None
        value = value[part]
    return value if isinstance(value, str) else None


def request_locale(request: Request) -> str:
    """Resolve the UI locale from the explicit choice, then the browser language."""
    cookie_locale = request.cookies.get(LOCALE_COOKIE)
    if cookie_locale in SUPPORTED_LOCALES:
        return cookie_locale

    accept_language = request.headers.get("accept-language", "")
    candidates: list[tuple[float, str]] = []
    for part in accept_language.split(","):
        raw, *params = part.strip().split(";")
        if not raw:
            continue
        quality = 1.0
        for param in params:
            if param.strip().startswith("q="):
                try:
                    quality = float(param.strip()[2:])
                except ValueError:
                    quality = 0.0
        language = raw.lower().replace("_", "-")
        if language in {"zh", "zh-hans", "zh-cn"}:
            language = "zh-cn"
        candidates.append((quality, language))
    for _, language in sorted(candidates, reverse=True):
        for locale in SUPPORTED_LOCALES:
            normalized = locale.lower()
            if language == normalized or language.startswith(f"{normalized}-"):
                return locale
    return "en"


def translate(locale: str, key: str) -> str:
    """Return a localized string, falling back to English and then the key."""
    catalogs = _locale_catalogs()
    return _lookup(catalogs.get(locale, {}), key) or _lookup(catalogs["en"], key) or key


class _BindingParser(HTMLParser):
    """Collect precise text/attribute edits without reserializing the document."""

    def __init__(self, source: str, locale: str) -> None:
        super().__init__(convert_charrefs=False)
        self.source = source
        self.locale = locale
        self.line_offsets = [0]
        for match in re.finditer("\n", source):
            self.line_offsets.append(match.end())
        self.edits: list[tuple[int, int, str]] = []
        self.stack: list[dict[str, Any]] = []

    def _offset(self) -> int:
        line, column = self.getpos()
        return self.line_offsets[line - 1] + column

    def _set_selected(self, raw: str, selected: bool) -> str:
        if selected:
            if re.search(r"\sselected(?:\s*=|\s|/?>)", raw, re.IGNORECASE):
                return raw
            if raw.endswith("/>"):
                return raw[:-2] + " selected/>"
            return raw[:-1] + " selected>"
        return re.sub(
            r"\sselected(?:\s*=\s*([\"']).*?\1)?",
            "",
            raw,
            flags=re.IGNORECASE,
        )

    def _replace_attribute(self, raw: str, name: str, value: str) -> str:
        escaped = html.escape(value, quote=True)
        pattern = re.compile(
            rf"(\s{re.escape(name)}\s*=\s*)([\"'])(.*?)\2",
            re.IGNORECASE | re.DOTALL,
        )
        replaced, count = pattern.subn(
            lambda match: f"{match.group(1)}{match.group(2)}{escaped}{match.group(2)}",
            raw,
            count=1,
        )
        if count:
            return replaced
        if raw.endswith("/>"):
            return raw[:-2] + f' {name}="{escaped}"/>'
        return raw[:-1] + f' {name}="{escaped}">'

    def _start_tag(
        self, raw: str, attrs: list[tuple[str, str | None]], self_closing: bool
    ) -> None:
        if not raw:
            return
        start = self._offset()
        start_tag = self.get_starttag_text() or ""
        tag_name = start_tag[1:].split(None, 1)[0].rstrip(">").lower()
        values = dict(attrs)
        updated = raw
        if tag_name == "html":
            updated = self._replace_attribute(updated, "lang", self.locale)

        parent = self.stack[-1] if self.stack else None
        if (
            tag_name == "option"
            and parent
            and parent["tag"] == "select"
            and parent.get("language_selector")
        ):
            updated = self._set_selected(updated, values.get("value") == self.locale)

        binding = values.get("data-i18n")
        if binding:
            if binding.startswith("[") and "]" in binding:
                attribute, binding_key = binding[1:].split("]", 1)
                updated = self._replace_attribute(
                    updated, attribute.strip(), translate(self.locale, binding_key)
                )
            else:
                # Text edits are collected from direct data nodes when the element closes.
                pass

        for source_attr, target_attr in (
            ("data-i18n-placeholder", "placeholder"),
            ("data-i18n-title", "title"),
            ("data-i18n-aria-label", "aria-label"),
        ):
            attribute_key = values.get(source_attr)
            if attribute_key:
                updated = self._replace_attribute(
                    updated, target_attr, translate(self.locale, attribute_key)
                )

        if updated != raw:
            self.edits.append((start, start + len(raw), updated))

        if self_closing or start_tag.lower().startswith(
            tuple(f"<{tag}" for tag in _VOID_TAGS)
        ):
            return
        text_key = binding if binding and not binding.startswith("[") else None
        self.stack.append(
            {
                "tag": tag_name,
                "key": text_key,
                "segments": [],
                "language_selector": (
                    tag_name == "select"
                    and "language-selector" in (values.get("class") or "").split()
                ),
            }
        )

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._start_tag(self.get_starttag_text() or "", attrs, False)

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self._start_tag(self.get_starttag_text() or "", attrs, True)

    def handle_data(self, data: str) -> None:
        if not self.stack or not self.stack[-1]["key"]:
            return
        start = self._offset()
        self.stack[-1]["segments"].append((start, start + len(data), data))

    def handle_entityref(self, name: str) -> None:
        self.handle_data(f"&{name};")

    def handle_charref(self, name: str) -> None:
        self.handle_data(f"&#{name};")

    def handle_endtag(self, tag: str) -> None:
        if not self.stack:
            return
        match_index = len(self.stack) - 1
        while match_index >= 0 and self.stack[match_index]["tag"] != tag:
            match_index -= 1
        if match_index < 0:
            return
        frame = self.stack.pop(match_index)
        self.stack = self.stack[:match_index]
        if not frame["key"]:
            return
        translated = html.escape(translate(self.locale, frame["key"]), quote=False)
        meaningful = [segment for segment in frame["segments"] if segment[2].strip()]
        if not meaningful:
            return
        first = meaningful[0]
        leading = first[2][: len(first[2]) - len(first[2].lstrip())]
        trailing = first[2][len(first[2].rstrip()) :]
        self.edits.append((first[0], first[1], f"{leading}{translated}{trailing}"))
        for segment in meaningful[1:]:
            self.edits.append((segment[0], segment[1], ""))

    def render(self) -> str:
        self.feed(self.source)
        self.close()
        rendered = self.source
        for start, end, replacement in sorted(self.edits, reverse=True):
            rendered = rendered[:start] + replacement + rendered[end:]
        return rendered


@lru_cache(maxsize=1)
def _ssr_keys() -> frozenset[str]:
    keys: set[str] = set()
    for path in _TEMPLATE_DIR.rglob("*.html"):
        source = path.read_text(encoding="utf-8")
        for match in re.finditer(
            r"data-i18n(?:-[\w-]+)?=\"(?:\[[^\"\]]+\])?([\w.]+)\"", source
        ):
            keys.add(match.group(1))
        for match in re.finditer(r"'((?:[a-z][\w]*)(?:\.[\w]+)+)'", source):
            keys.add(match.group(1))
    return frozenset(keys)


@lru_cache(maxsize=1)
def _ssr_catalogs() -> dict[str, dict[str, Any]]:
    catalogs = _locale_catalogs()
    subsets: dict[str, dict[str, Any]] = {}
    for locale in SUPPORTED_LOCALES:
        subset: dict[str, Any] = {}
        for key in _ssr_keys():
            value = _lookup(catalogs[locale], key) or _lookup(catalogs["en"], key)
            if not value:
                continue
            parts = key.split(".")
            node = subset
            for part in parts[:-1]:
                node = node.setdefault(part, {})
            node[parts[-1]] = value
        subsets[locale] = subset
    return subsets


@lru_cache(maxsize=1)
def _critical_i18n_bootstrap() -> str:
    path = _TEMPLATE_DIR / "macros" / "i18n_bootstrap.html"
    payload = json.dumps(_ssr_catalogs(), ensure_ascii=False, separators=(",", ":"))
    payload = payload.replace("</", "<\\/")
    return path.read_text(encoding="utf-8").replace("__PV_SSR_I18N_DATA__", payload)


def localize_html(source: str, locale: str) -> str:
    """Translate server-rendered ``data-i18n`` bindings before the response is sent."""
    rendered = _BindingParser(source, locale).render()
    if "</body>" not in rendered:
        return rendered
    return rendered.replace("</body>", _critical_i18n_bootstrap() + "</body>", 1)
