# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

from fastapi import Request

from src.web.utils.i18n import localize_html, request_locale


def _request(cookie: str | None = None, accept_language: str = "") -> Request:
    headers = []
    if accept_language:
        headers.append((b"accept-language", accept_language.encode()))
    if cookie:
        headers.append((b"cookie", f"promptvault.lang={cookie}".encode()))
    return Request({"type": "http", "headers": headers})


def test_localize_html_translates_text_attributes_and_language_before_paint() -> None:
    source = """<html lang="en"><body>
<button data-i18n="nav.new">New</button>
<label data-i18n="auth.login.password">Password <span aria-hidden="true">*</span></label>
<input data-i18n="[placeholder]auth.login.passwordPlaceholder" placeholder="Enter your password">
<div data-i18n-title="nav.theme.dark" title="Dark theme"></div>
<span data-i18n="nav.views.library">Library</span>
<select class="language-selector"><option value="en">EN</option><option value="zh-CN">中文</option></select>
</body></html>"""

    rendered = localize_html(source, "zh-CN")

    assert '<html lang="zh-CN">' in rendered
    assert '<button data-i18n="nav.new">新建</button>' in rendered
    assert (
        '<label data-i18n="auth.login.password">密码 <span aria-hidden="true">*</span></label>'
        in rendered
    )
    assert 'placeholder="输入密码"' in rendered
    assert 'title="深色主题"' in rendered
    assert '<span data-i18n="nav.views.library">文库</span>' in rendered
    assert '<option value="zh-CN" selected>中文</option>' in rendered
    assert '<option value="en">EN</option>' in rendered


def test_localize_html_keeps_client_binding_attributes_for_later_refresh() -> None:
    rendered = localize_html('<button data-i18n="nav.new">New</button>', "zh-CN")
    assert 'data-i18n="nav.new"' in rendered
    assert "新建" in rendered


def test_request_locale_prefers_cookie_then_accept_language() -> None:
    assert request_locale(_request(cookie="zh-CN", accept_language="en-US")) == "zh-CN"
    assert request_locale(_request(accept_language="fr-FR,fr;q=0.9,en;q=0.8")) == "fr"
    assert request_locale(_request(accept_language="zh-Hans,zh;q=0.9")) == "zh-CN"
    assert request_locale(_request()) == "en"
