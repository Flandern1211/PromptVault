# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.


def test_login_response_is_localized_before_client_hydration(skill_api):
    response = skill_api.client.get(
        "/auth/login", headers={"Accept-Language": "zh-CN,zh;q=0.9"}
    )

    assert response.status_code == 200
    assert '<html lang="zh-CN">' in response.text
    assert "Accept-Language" in response.headers["vary"]
    assert '<h1 data-i18n="auth.login.title">登录</h1>' in response.text
    assert "登录你的账户" in response.text
    assert '<option value="zh-CN" selected>中文</option>' in response.text
    assert ">Login<" not in response.text


def test_language_cookie_overrides_browser_language(skill_api):
    response = skill_api.client.get(
        "/auth/login",
        headers={"Accept-Language": "en-US", "Cookie": "promptvault.lang=zh-CN"},
    )

    assert response.status_code == 200
    assert '<html lang="zh-CN">' in response.text
    assert "登录你的账户" in response.text
