# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Who may read and change tags, categories, and create prompts."""

import pytest
from fixtures.skills.api_helpers import SkillApi

# Needed to browse and edit one's own library: any signed-in user.
SIGNED_IN = {
    ("get", "/api/tags"),
    ("get", "/api/tags/manage"),
    ("post", "/api/tags/suggest"),
    # Retagging items is limited to their owner by the route itself.
    ("post", "/api/tags/bulk-update"),
    ("get", "/api/categories"),
    ("get", "/api/categories/manage"),
}

# Managing the shared tag and category lists: editors and administrators.
MANAGE = {
    ("post", "/api/tags"),
    ("put", "/api/tags/{tag_id}"),
    ("delete", "/api/tags/{tag_id}"),
    ("post", "/api/tags/merge"),
    ("post", "/api/tags/bulk-delete"),
    ("post", "/api/tags/find-replace"),
    ("post", "/api/tags/undo"),
    ("post", "/api/tags/import"),
    ("get", "/api/tags/export"),
    ("get", "/api/tags/analytics"),
    ("get", "/api/tags/orphans"),
    ("get", "/api/tags/orphan-prompts"),
    ("get", "/api/tags/orphan-prompts/details"),
    ("post", "/api/categories"),
    ("put", "/api/categories/{category_id}"),
    ("delete", "/api/categories/{category_id}"),
    ("post", "/api/categories/merge"),
    ("post", "/api/categories/bulk-delete"),
    ("post", "/api/categories/find-replace"),
    ("post", "/api/categories/reorder"),
    ("post", "/api/categories/assign-orphans"),
    ("post", "/api/categories/undo"),
    ("post", "/api/categories/import"),
    ("get", "/api/categories/export"),
    ("get", "/api/categories/analytics"),
    ("get", "/api/categories/orphans"),
    ("get", "/api/categories/orphans/details"),
    ("get", "/api/categories/unused"),
}

# Bodies that pass validation, so a refusal can only come from the access check.
BODIES = {
    "/api/tags": {"name": "intruder"},
    "/api/tags/{tag_id}": {"name": "intruder"},
    "/api/tags/merge": {"source_ids": [1], "target_id": 2, "confirm": True},
    "/api/tags/bulk-delete": {"ids": [1], "force": True, "confirm": True},
    "/api/tags/find-replace": {"find": "a", "replace": "b", "confirm": True},
    "/api/tags/import": {"items": [{"name": "intruder"}], "confirm": True},
    "/api/tags/bulk-update": {"prompt_ids": [1], "add": ["x"], "confirm": True},
    "/api/tags/suggest": {"content": "hello"},
    "/api/categories": {"name": "intruder"},
    "/api/categories/{category_id}": {"name": "intruder"},
    "/api/categories/merge": {"source_ids": [1], "target_id": 2, "confirm": True},
    "/api/categories/bulk-delete": {"ids": [1], "force": True, "confirm": True},
    "/api/categories/find-replace": {"find": "a", "replace": "b", "confirm": True},
    "/api/categories/reorder": {"items": [{"id": 1, "sort_order": 1}]},
    "/api/categories/assign-orphans": {
        "prompt_ids": [1],
        "category": "intruder",
        "confirm": True,
    },
    "/api/categories/import": {"items": [{"name": "intruder"}], "confirm": True},
}


@pytest.fixture
def api(api_client_context) -> SkillApi:
    return SkillApi(client=api_client_context["client"])


@pytest.fixture
def viewer(api: SkillApi) -> dict:
    return api.make_user("tax-viewer-id", "tax_viewer", role="viewer")


@pytest.fixture
def editor(api: SkillApi) -> dict:
    return api.make_user("tax-editor-id", "tax_editor", role="editor")


@pytest.fixture
def admin(api: SkillApi) -> dict:
    return api.make_user("tax-admin-id", "tax_admin", role="admin")


def _call(api: SkillApi, method: str, path: str, headers: dict | None = None):
    url = path.replace("{tag_id}", "1").replace("{category_id}", "1")
    if method == "delete":
        url += "?force=true&confirm=true"
    body = BODIES.get(path) if method in ("post", "put") else None
    return api.client.request(method.upper(), url, headers=headers or {}, json=body)


def _taxonomy() -> tuple[list, list]:
    from src.db.models import Category, Tag
    from src.db.session import SessionLocal

    with SessionLocal() as session:
        return (
            sorted((t.id, t.name) for t in session.query(Tag)),
            sorted((c.id, c.name, c.sort_order) for c in session.query(Category)),
        )


def _seed_orphan(owner_id: str, title: str) -> int:
    from src.db.models import Prompt
    from src.db.session import SessionLocal

    with SessionLocal() as session:
        prompt = Prompt(title=title, prompt="body", user_id=owner_id, favorite=False)
        session.add(prompt)
        session.commit()
        return prompt.id


def _prompt_count() -> int:
    from src.db.models import Prompt
    from src.db.session import SessionLocal

    with SessionLocal() as session:
        return session.query(Prompt).count()


def _disable_auth(monkeypatch) -> None:
    from src.web.dependencies import bypass

    disabled = bypass.auth_settings.model_copy(update={"auth_enabled": False})
    monkeypatch.setattr(bypass, "auth_settings", disabled)


def test_every_tag_and_category_route_has_a_declared_access_level(api):
    served = {
        (method, path)
        for path, operations in api.client.app.openapi()["paths"].items()
        if path.startswith(("/api/tags", "/api/categories"))
        for method in operations
    }

    assert served == SIGNED_IN | MANAGE


@pytest.mark.parametrize(("method", "path"), sorted(SIGNED_IN | MANAGE))
def test_anonymous_is_refused(api, method, path):
    before = _taxonomy()

    assert _call(api, method, path).status_code == 401
    assert _taxonomy() == before


@pytest.mark.parametrize(("method", "path"), sorted(MANAGE))
def test_viewer_cannot_manage(api, viewer, method, path):
    before = _taxonomy()

    assert _call(api, method, path, viewer).status_code == 403
    assert _taxonomy() == before


@pytest.mark.parametrize("role", ["editor", "admin"])
@pytest.mark.parametrize(("method", "path"), sorted(MANAGE))
def test_editor_and_admin_can_manage(api, role, method, path):
    headers = api.make_user(f"tax-{role}-id", f"tax_{role}", role=role)
    # Seeded items belong to apiuser, so reassigning them is for admins only.
    if path == "/api/categories/assign-orphans" and role == "editor":
        pytest.skip("covered by the ownership tests")

    assert _call(api, method, path, headers).status_code not in (401, 403)


@pytest.mark.parametrize(
    ("method", "path"), sorted(SIGNED_IN - {("post", "/api/tags/bulk-update")})
)
def test_viewer_can_use_the_library_lists(api, viewer, method, path):
    assert _call(api, method, path, viewer).status_code == 200


def test_auth_disabled_keeps_management_open(api, monkeypatch):
    _disable_auth(monkeypatch)

    assert _call(api, "post", "/api/tags").status_code == 201
    assert _call(api, "post", "/api/categories").status_code == 201


def test_category_counts_ignore_prompts_the_caller_cannot_see(api, editor, admin):
    from src.db.models import Category, Prompt
    from src.db.session import SessionLocal

    with SessionLocal() as session:
        category = Category(name="Counted")
        session.add(category)
        session.flush()
        for owner in ("tax-editor-id", "tax-admin-id", "tax-admin-id"):
            session.add(
                Prompt(
                    title="p",
                    prompt="body",
                    user_id=owner,
                    category_id=category.id,
                    favorite=False,
                    legacy_public=False,
                )
            )
        session.commit()

    def count(headers):
        items = api.client.get("/api/categories/manage", headers=headers).json()[
            "items"
        ]
        return next(i["usage_count"] for i in items if i["name"] == "Counted")

    assert count(editor) == 1
    assert count(admin) == 3


def test_tag_suggestions_do_not_read_an_invisible_prompt(api, viewer, editor):
    prompt_id = _seed_orphan("tax-editor-id", "private")

    def suggest(headers):
        return api.client.post(
            "/api/tags/suggest", headers=headers, json={"prompt_id": prompt_id}
        )

    assert suggest({}).status_code == 401
    assert suggest(viewer).status_code == 404
    assert suggest(editor).status_code == 200


@pytest.mark.parametrize(
    "path", ["/api/tags/orphan-prompts", "/api/categories/orphans"]
)
def test_editor_sees_only_own_orphans(api, editor, admin, path):
    own = _seed_orphan("tax-editor-id", "mine")
    foreign = _seed_orphan("tax-admin-id", "somebody else's")

    ids = api.client.get(path, headers=editor).json()["prompt_ids"]
    details = api.client.get(f"{path}/details", headers=editor).json()

    assert ids == [own]
    assert details["items"] == [{"id": own, "title": "mine"}]
    assert foreign in api.client.get(path, headers=admin).json()["prompt_ids"]


def test_editor_cannot_recategorize_somebody_elses_prompt(api, editor, admin):
    own = _seed_orphan("tax-editor-id", "mine")
    foreign = _seed_orphan("tax-admin-id", "theirs")
    before = _taxonomy()

    def assign(ids, headers):
        return api.client.post(
            "/api/categories/assign-orphans",
            headers=headers,
            json={"prompt_ids": ids, "category": "Sorted", "confirm": True},
        )

    assert assign([own, foreign], editor).status_code == 403
    assert _taxonomy() == before
    assert assign([own], editor).status_code == 200
    assert assign([foreign], admin).status_code == 200


@pytest.mark.parametrize("page", ["/manage-tags", "/manage-categories"])
def test_management_pages_are_for_editors_and_admins(api, viewer, editor, page):
    assert api.client.get(page).status_code == 401
    assert api.client.get(page, headers=viewer).status_code == 403
    assert api.client.get(page, headers=editor).status_code == 200


def _create(api: SkillApi, headers: dict):
    return api.client.post(
        "/api/prompts", headers=headers, data={"title": "New", "prompt": "body"}
    )


def test_anonymous_cannot_create_a_prompt(api):
    before = _prompt_count()

    assert _create(api, {}).status_code == 401
    assert _prompt_count() == before


def test_viewer_can_create_an_owned_prompt(api, viewer):
    from src.db.models import Prompt
    from src.db.session import SessionLocal

    response = _create(api, viewer)

    assert response.status_code == 201
    with SessionLocal() as session:
        created = session.get(Prompt, response.json()["prompt_id"])
        assert created.user_id == "tax-viewer-id"


def test_auth_disabled_keeps_prompt_creation_open(api, monkeypatch):
    _disable_auth(monkeypatch)

    assert _create(api, {}).status_code == 201
