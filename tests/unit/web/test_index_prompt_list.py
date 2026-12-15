# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""The anonymous library row must not embed a prompt body in the HTML."""

from src.web.routers.pages import templates


def test_server_rendered_row_omits_prompt_body() -> None:
    body = "SERVER_BODY_SENTINEL " + ("x" * 500)
    source = (
        '{% import "macros/index_prompt_list.html" as rows %}'
        "{{ rows.list_row(7, {'data': {'title': 'A title', 'prompt': body, "
        "'category': '', 'tags': []}}) }}"
    )
    html = templates.env.from_string(source).render()

    assert "A title" in html
    assert body not in html
    assert "SERVER_BODY_SENTINEL" not in html
    assert "row-preview" not in html
