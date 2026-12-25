# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Rules of docs/SPECS/SPEC_AUTHORIZATION.md not covered by other suites.

Strict ``xfail`` tests state a rule that the application does not yet meet
(a known deviation of that specification). Fixing the application turns them
into unexpected passes, which fail the run until the marker is removed.
"""

import sys
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fixtures.skills.api_helpers import SkillApi

from src.db.models import Prompt, PromptShare, PromptVersion, User
from src.db.session import get_db_session
from src.web import routing_setup

ADMIN_ID = "authz-admin-id"
OWNER_ID = "authz-owner-id"
OTHER_ID = "authz-other-id"

BODY = {"title": "Changed", "prompt": "changed body"}


@pytest.fixture
def api(skill_api: SkillApi) -> SkillApi:
    return skill_api


@pytest.fixture
def viewer(api: SkillApi) -> dict:
    return api.make_user(OWNER_ID, "authz_owner", role="viewer")


@pytest.fixture
def other(api: SkillApi) -> dict:
    return api.make_user(OTHER_ID, "authz_other", role="editor")


@pytest.fixture
def admin(api: SkillApi) -> dict:
    return api.make_user(ADMIN_ID, "authz_admin", role="admin")


@pytest.fixture
def anonymous_mode(api: SkillApi, monkeypatch: pytest.MonkeyPatch) -> None:
    """Run the already-built app as if ``AUTH_ENABLED=false``.

    Modules hold their own references to the settings object, so every
    distinct one is switched. Route mounting is tested separately.
    """
    seen: set[int] = set()
    for module in list(sys.modules.values()):
        settings = getattr(module, "auth_settings", None)
        if hasattr(settings, "auth_enabled") and id(settings) not in seen:
            seen.add(id(settings))
            monkeypatch.setitem(settings.__dict__, "auth_enabled", False)


def _seed_prompt(owner_id: str | None, **fields) -> int:
    values = {"title": "Private", "prompt": "secret body", "favorite": False}
    values.update(fields)
    with get_db_session() as session:
        prompt = Prompt(user_id=owner_id, **values)
        session.add(prompt)
        session.flush()
        return prompt.id


def _grant(prompt_id: int, user_id: str, permission: str) -> None:
    with get_db_session() as session:
        session.add(
            PromptShare(
                prompt_id=prompt_id, grantee_user_id=user_id, permission=permission
            )
        )


def _create(api: SkillApi, headers: dict, **extra: str) -> int:
    response = api.client.post(
        "/api/prompts",
        headers=headers,
        data={"title": "Mine", "prompt": "first body", **extra},
    )
    assert response.status_code == 201, response.text
    return response.json()["prompt_id"]


def _row(prompt_id: int) -> tuple | None:
    with get_db_session() as session:
        row = session.get(Prompt, prompt_id)
        if row is None:
            return None
        return (row.title, row.prompt, row.favorite, row.trashed_at is not None)


# --- Ownership: viewers and administrators -----------------------------------


def _full_lifecycle(api: SkillApi, headers: dict, prompt_id: int) -> None:
    client = api.client
    path = f"/api/prompts/{prompt_id}"

    assert client.get(path, headers=headers).json()["permission"] == "owner"
    assert client.put(path, headers=headers, data=BODY).status_code == 200
    assert client.put(f"{path}/favorite", headers=headers).status_code == 200

    versions = client.get(f"{path}/versions", headers=headers).json()["versions"]
    revert = f"{path}/versions/{versions[-1]['version_id']}/revert"
    assert client.post(revert, headers=headers).status_code == 200

    shares = f"{path}/shares"
    grant = {"identifier": "authz_other", "permission": "read"}
    assert client.post(shares, headers=headers, json=grant).status_code == 201
    assert client.get(shares, headers=headers).status_code == 200
    assert client.delete(f"{shares}/{OTHER_ID}", headers=headers).status_code == 200

    removed = client.delete(path, headers=headers)
    assert removed.status_code == 200
    restore = client.post(f"/api/trash/{prompt_id}/restore", headers=headers)
    assert restore.status_code == 200

    operation_id = client.delete(path, headers=headers).headers["X-Undo-Operation-Id"]
    purge = client.request(
        "DELETE",
        f"/api/trash/{prompt_id}",
        headers=headers,
        json={"operation_id": operation_id},
    )
    assert purge.status_code == 204
    assert _row(prompt_id) is None


def test_viewer_manages_their_own_prompt_through_its_whole_life(api, viewer, other):
    _full_lifecycle(api, viewer, _create(api, viewer))


def test_admin_manages_another_users_prompt(api, viewer, other, admin):
    _full_lifecycle(api, admin, _create(api, viewer))


def test_created_prompt_is_private_to_its_owner_and_admins(api, viewer, other, admin):
    path = f"/api/prompts/{_create(api, viewer)}"

    assert api.client.get(path, headers=viewer).json()["legacy_public"] is False
    assert api.client.get(path, headers=admin).status_code == 200
    assert api.client.get(path, headers=other).status_code == 404


def test_taxonomy_is_library_wide_and_created_by_any_role(api, viewer, other):
    _create(api, viewer, category="ViewerCategory", tags="viewer-tag")

    categories = api.client.get("/api/categories", headers=other).json()
    tags = api.client.get("/api/tags", headers=other).json()

    assert "ViewerCategory" in categories["categories"]
    assert "viewer-tag" in [tag["name"] for tag in tags["tags"]]


# --- Insufficient or no permission level -------------------------------------


@pytest.mark.parametrize(
    ("method", "route", "grantee_status", "owner_status"),
    [
        ("PUT", "/api/prompts/{id}", 403, 200),
        ("PATCH", "/api/prompts/{id}", 403, 200),
        ("DELETE", "/api/prompts/{id}", 403, 200),
        ("PUT", "/api/prompts/{id}/favorite", 403, 200),
        ("POST", "/api/prompts/{id}/copy-with-version", 200, 200),
        ("POST", "/api/prompts/{id}/versions/{version}/revert", 403, 200),
        ("GET", "/api/prompts/{id}/shares", 403, 200),
        ("POST", "/api/prompts/{id}/shares", 403, 200),
        ("DELETE", f"/api/prompts/{{id}}/shares/{OTHER_ID}", 403, 200),
        ("POST", "/api/trash/{id}/restore", 404, 200),
        ("DELETE", "/api/trash/{id}", 404, 204),
    ],
)
def test_prompt_route_visibility(
    api, viewer, other, method, route, grantee_status, owner_status
):
    client = api.client
    prompt_id = _create(api, viewer, semantic_version="1.0.0")
    path = f"/api/prompts/{prompt_id}"
    version = client.get(f"{path}/versions", headers=viewer).json()["versions"][0]
    url = route.format(id=prompt_id, version=version["version_id"])
    unknown_id = 999999
    missing_url = route.format(id=unknown_id, version=version["version_id"])
    request_args = {}
    if method == "PUT" and route.endswith("/{id}"):
        request_args["data"] = BODY
    elif method == "PATCH":
        request_args["json"] = {"legacy_public": False}
    elif method == "POST" and route.endswith("/shares"):
        request_args["json"] = {"identifier": "authz_other", "permission": "edit"}

    # Check the same ID before granting access and, for Trash routes,
    # after moving the item into Trash.
    if route.startswith("/api/trash/"):
        removed = client.delete(path, headers=viewer)
        assert removed.status_code == 200
        if method == "DELETE":
            request_args["json"] = {
                "operation_id": removed.headers["X-Undo-Operation-Id"]
            }

    hidden = client.request(method, url, headers=other, **request_args)
    missing = client.request(method, missing_url, headers=other, **request_args)
    assert hidden.status_code == missing.status_code == 404
    assert hidden.text == missing.text.replace(
        f"Prompt with ID {unknown_id} not found",
        f"Prompt with ID {prompt_id} not found",
    )

    _grant(prompt_id, OTHER_ID, "read")
    grantee = client.request(method, url, headers=other, **request_args)
    assert grantee.status_code == grantee_status, grantee.text
    if grantee_status == 404:
        assert grantee.content == missing.content

    if method == "PATCH":
        with get_db_session() as session:
            session.get(Prompt, prompt_id).legacy_public = True
    owner = client.request(method, url, headers=viewer, **request_args)
    assert owner.status_code == owner_status, owner.text


@pytest.mark.parametrize("access", ["read grant", "legacy-public"])
def test_read_level_cannot_change_a_prompt(api, viewer, other, access):
    prompt_id = _create(api, viewer)
    if access == "read grant":
        _grant(prompt_id, OTHER_ID, "read")
    else:
        with get_db_session() as session:
            session.get(Prompt, prompt_id).legacy_public = True
    client = api.client
    path = f"/api/prompts/{prompt_id}"
    before = _row(prompt_id)
    versions = client.get(f"{path}/versions", headers=other).json()["versions"]
    revert = f"{path}/versions/{versions[0]['version_id']}/revert"

    assert client.put(path, headers=other, data=BODY).status_code == 403
    assert client.post(revert, headers=other).status_code == 403
    assert client.delete(path, headers=other).status_code == 403
    assert client.put(f"{path}/favorite", headers=other).status_code == 403
    assert _row(prompt_id) == before


def test_edit_grant_does_not_cover_delete_favorite_sharing_or_bulk_tags(
    api, viewer, other
):
    prompt_id = _create(api, viewer)
    _grant(prompt_id, OTHER_ID, "edit")
    client = api.client
    path = f"/api/prompts/{prompt_id}"
    before = _row(prompt_id)

    assert client.delete(path, headers=other).status_code == 403
    assert client.put(f"{path}/favorite", headers=other).status_code == 403
    assert client.get(f"{path}/shares", headers=other).status_code == 403
    retag = client.post(
        "/api/tags/bulk-update",
        headers=other,
        json={"prompt_ids": [prompt_id], "add": ["x"], "confirm": True},
    )
    assert retag.status_code == 403
    assert _row(prompt_id) == before


@pytest.mark.parametrize("caller", ["stranger", "unauthenticated"])
def test_version_reads_of_an_invisible_prompt_are_not_found(api, viewer, other, caller):
    prompt_id = _create(api, viewer)
    base = f"/api/prompts/{prompt_id}/versions"
    version_id = api.client.get(base, headers=viewer).json()["versions"][0][
        "version_id"
    ]
    headers = other if caller == "stranger" else {}

    for url in (
        base,
        f"{base}/compare?v1={version_id}&v2={version_id}",
        f"{base}/{version_id}",
    ):
        response = api.client.get(url, headers=headers)
        assert response.status_code == 404, url
        assert "first body" not in response.text


def test_stranger_cannot_revert_and_learns_nothing(api, viewer, other):
    prompt_id = _create(api, viewer)
    base = f"/api/prompts/{prompt_id}/versions"
    version_id = api.client.get(base, headers=viewer).json()["versions"][0][
        "version_id"
    ]

    response = api.client.post(f"{base}/{version_id}/revert", headers=other)

    assert response.status_code == 404
    with get_db_session() as session:
        assert session.query(PromptVersion).filter_by(prompt_id=prompt_id).count() == 1


def test_legacy_public_is_hidden_from_unauthenticated_detail_reads(api, viewer):
    prompt_id = _seed_prompt(OWNER_ID, legacy_public=True)

    assert api.client.get(f"/api/prompts/{prompt_id}").status_code == 404


@pytest.mark.parametrize("url", ["/api/prompts", "/api/prompts/search?search=secret"])
def test_unauthenticated_listing_omits_legacy_public_prompts(api, viewer, url):
    _seed_prompt(OWNER_ID, legacy_public=True)

    body = api.client.get(url).json()

    assert body["prompts"] == {}
    assert body["total_count"] == 0


def test_signed_in_user_still_lists_legacy_public_prompts(api, viewer, other):
    prompt_id = _seed_prompt(OWNER_ID, legacy_public=True)

    listed = api.client.get("/api/prompts", headers=other).json()["prompts"]

    assert list(listed) == [str(prompt_id)]


def test_skill_route_hides_a_legacy_public_prompt_from_signed_out_callers(api, viewer):
    prompt_id = _seed_prompt(OWNER_ID, legacy_public=True)

    assert api.client.get(f"/api/skills/{prompt_id}").status_code == 404


def _logout(api: SkillApi, username: str, session: dict) -> None:
    response = api.client.post(
        "/api/auth/logout",
        headers={"Authorization": f"Bearer {session['access_token']}"},
        json={"refresh_token": session["refresh_token"]},
    )
    assert response.status_code == 200, response.text
    api.client.cookies.clear()


def _sign_in(api: SkillApi, username: str) -> dict:
    response = api.client.post(
        "/api/auth/login",
        json={"username_or_email": username, "password": "SeedUserP@ssw0rd123"},
    )
    assert response.status_code == 200, response.text
    api.client.cookies.clear()
    return response.json()


@pytest.mark.parametrize("other_session_stays_open", [False, True])
@pytest.mark.parametrize(
    "url",
    [
        "/api/prompts/{id}",  # optional authentication
        "/api/backups",  # role or bypass
        "/api/auth/me",  # strict authentication
    ],
)
def test_logout_ends_access_for_that_session(api, url, other_session_stays_open):
    api.make_user(ADMIN_ID, "authz_admin", role="admin")
    ended = _sign_in(api, "authz_admin")
    kept = _sign_in(api, "authz_admin") if other_session_stays_open else None
    prompt_id = _seed_prompt(ADMIN_ID)
    path = url.format(id=prompt_id)
    headers = {"Authorization": f"Bearer {ended['access_token']}"}
    assert api.client.get(path, headers=headers).status_code == 200

    _logout(api, "authz_admin", ended)

    assert api.client.get(path, headers=headers).status_code == 401
    if kept:
        still = {"Authorization": f"Bearer {kept['access_token']}"}
        assert api.client.get(path, headers=still).status_code == 200


def test_favorites_filter_is_own_items_unless_admin(api, viewer, other, admin):
    own = _seed_prompt(OTHER_ID, favorite=True)
    shared = _seed_prompt(OWNER_ID, favorite=True)
    _grant(shared, OTHER_ID, "read")

    def favorites(headers):
        response = api.client.get("/api/prompts/search?favorites=true", headers=headers)
        return {int(item) for item in response.json()["prompts"]}

    assert favorites(other) == {own}
    assert {own, shared} <= favorites(admin)


def test_export_covers_what_the_caller_can_read(api, viewer, other):
    shared = _create(api, viewer)
    _grant(shared, OTHER_ID, "read")
    private = _create(api, viewer)

    exported = api.client.post(
        "/api/export", headers=other, data={"format": "json"}
    ).json()["prompts"]

    assert str(shared) in exported
    assert str(private) not in exported


def test_ownerless_prompt_is_for_admins_and_grantees(api, other, admin):
    prompt_id = _seed_prompt(None)
    path = f"/api/prompts/{prompt_id}"
    assert api.client.get(path, headers=other).status_code == 404

    _grant(prompt_id, OTHER_ID, "edit")

    assert api.client.put(path, headers=other, data=BODY).status_code == 200
    assert api.client.delete(path, headers=other).status_code == 403
    assert api.client.delete(path, headers=admin).status_code == 200


@pytest.mark.parametrize("path", ["versions", "skill"])
def test_stale_credential_challenges_version_and_skill_reads(api, viewer, path):
    stale = {"Authorization": "Bearer not-a-token"}
    if path == "skill":
        url = f"/api/skills/{api.seed_skill(OWNER_ID)}"
    else:
        url = f"/api/prompts/{_create(api, viewer)}/versions"

    assert api.client.get(url).status_code == 404

    response = api.client.get(url, headers=stale)
    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"] == 'Bearer error="invalid_token"'


# --- Skills ------------------------------------------------------------------


def test_viewer_can_import_and_own_a_skill(api, viewer, skill_zip_valid_wrapped):
    response = api.import_zip(skill_zip_valid_wrapped, viewer)

    assert response.status_code == 201
    with get_db_session() as session:
        assert session.get(Prompt, response.json()["skill"]["id"]).user_id == OWNER_ID


def test_share_grants_and_legacy_public_do_not_open_a_skill(api, viewer, other):
    skill_id = api.seed_skill(OWNER_ID)
    _grant(skill_id, OTHER_ID, "edit")
    with get_db_session() as session:
        session.get(Prompt, skill_id).legacy_public = True
    path = f"/api/skills/{skill_id}"

    assert api.client.get(path, headers=other).status_code == 404
    assert api.client.get(f"{path}/download", headers=other).status_code == 404
    patch = api.client.patch(path, headers=other, json={"title": "x"})
    assert patch.status_code == 404
    assert api.client.delete(path, headers=other).status_code == 404


# --- Trash -------------------------------------------------------------------


def _trash(api: SkillApi, headers: dict) -> tuple[int, str]:
    prompt_id = _create(api, headers)
    removed = api.client.delete(f"/api/prompts/{prompt_id}", headers=headers)
    return prompt_id, removed.headers["X-Undo-Operation-Id"]


def test_stranger_cannot_permanently_delete(api, viewer, other):
    prompt_id, operation_id = _trash(api, viewer)

    response = api.client.request(
        "DELETE",
        f"/api/trash/{prompt_id}",
        headers=other,
        json={"operation_id": operation_id},
    )

    assert response.status_code == 404
    assert _row(prompt_id) is not None


def test_only_the_acting_user_can_undo_a_trash_operation(api, viewer, admin):
    prompt_id, operation_id = _trash(api, viewer)
    body = {"operation_id": operation_id}

    refused = api.client.post("/api/trash/undo", headers=admin, json=body)
    assert refused.status_code == 404
    assert _row(prompt_id)[3] is True
    assert (
        api.client.post("/api/trash/undo", headers=viewer, json=body).status_code == 200
    )


def test_a_trashed_prompt_is_gone_for_its_owner_and_for_admins(api, viewer, admin):
    prompt_id, _ = _trash(api, viewer)
    path = f"/api/prompts/{prompt_id}"

    for headers in (viewer, admin):
        assert api.client.get(path, headers=headers).status_code == 404
        assert api.client.put(path, headers=headers, data=BODY).status_code == 404
        favorite = api.client.put(f"{path}/favorite", headers=headers)
        assert favorite.status_code == 404
        assert api.client.delete(path, headers=headers).status_code == 404


def test_undo_requires_that_the_actor_may_still_manage_the_item(api, viewer, admin):
    prompt_id = _create(api, viewer)
    removed = api.client.delete(f"/api/prompts/{prompt_id}", headers=admin)
    with get_db_session() as session:
        session.get(User, ADMIN_ID).role = "editor"

    response = api.client.post(
        "/api/trash/undo",
        headers=admin,
        json={"operation_id": removed.headers["X-Undo-Operation-Id"]},
    )

    assert response.status_code == 409
    assert _row(prompt_id)[3] is True


# --- Bulk delete, backups, scheduler, administration -------------------------


@pytest.mark.parametrize("role", ["viewer", "editor"])
def test_bulk_delete_is_for_admins_only(api, role):
    headers = api.make_user(f"authz-{role}-id", f"authz_{role}", role=role)
    prompt_id = _seed_prompt(f"authz-{role}-id")

    response = api.client.request(
        "DELETE",
        "/api/prompts/bulk",
        headers=headers,
        json={"prompt_ids": [prompt_id]},
    )

    assert response.status_code == 403
    assert _row(prompt_id)[3] is False


BACKUP_READS = {
    ("get", "/api/backups"),
    ("get", "/api/backups/stats"),
    ("get", "/api/backup-schedule"),
    ("get", "/api/backup-encryption"),
    ("get", "/api/backup-providers"),
    ("get", "/api/backup-monitoring"),
    ("get", "/api/backup-audit-log"),
}

ADMIN_ONLY_READS = {("get", "/api/validation/stats")}

BACKUP_MANAGE = {
    ("get", "/api/backups/{backup_id}"),
    ("get", "/api/backups/{backup_id}/download"),
    ("post", "/api/backups"),
    ("delete", "/api/backups"),
    ("delete", "/api/backups/{backup_id}"),
    ("post", "/api/backups/{backup_id}/restore-preview"),
    ("post", "/api/backups/{backup_id}/restore"),
    ("post", "/api/backups/{backup_id}/verify"),
    ("post", "/api/backups/{backup_id}/tags"),
    ("post", "/api/backups/compress"),
    ("post", "/api/backups/cleanup"),
    ("put", "/api/backup-schedule"),
    ("put", "/api/backup-encryption"),
    ("post", "/api/backup-providers"),
    ("delete", "/api/backup-providers/{provider_id}"),
    ("post", "/api/backup-providers/{provider_id}/test"),
}


def _served(api: SkillApi, prefix: str) -> set[tuple[str, str]]:
    return {
        (method, path)
        for path, operations in api.client.app.openapi()["paths"].items()
        if path.startswith(prefix)
        for method in operations
    }


def _call(api: SkillApi, method: str, path: str, headers: dict | None = None):
    url = path
    for name in (
        "backup_id",
        "provider_id",
        "prompt_id",
        "version_id",
        "skill_id",
        "item_id",
        "tag_id",
        "category_id",
        "session_id",
        "user_id",
        "version_number",
    ):
        url = url.replace("{" + name + "}", "1")
    url = url.replace("{path}", "SKILL.md")
    return api.client.request(method.upper(), url, headers=headers or {})


def test_every_backup_route_has_a_declared_access_level(api):
    assert _served(api, "/api/backup") == BACKUP_READS | BACKUP_MANAGE


@pytest.mark.parametrize("role", ["viewer", "editor"])
def test_backup_information_is_for_admins_only(api, role):
    headers = api.make_user(f"authz-{role}-id", f"authz_{role}", role=role)

    for method, path in sorted(BACKUP_READS | ADMIN_ONLY_READS):
        assert _call(api, method, path, headers).status_code == 403, (method, path)


def test_backup_information_is_readable_by_admins(api):
    headers = api.make_user("authz-admin-id", "authz_admin", role="admin")

    for method, path in sorted(BACKUP_READS):
        assert _call(api, method, path, headers).status_code == 200, path
    assert api.client.get("/backup-management", headers=headers).status_code == 200


@pytest.mark.parametrize("role", ["viewer", "editor"])
def test_backup_page_is_for_admins_only(api, role):
    headers = api.make_user(f"authz-{role}-id", f"authz_{role}", role=role)

    assert api.client.get("/backup-management", headers=headers).status_code == 403


@pytest.mark.parametrize("role", ["viewer", "editor"])
def test_backup_management_is_for_admins_only(api, role):
    headers = api.make_user(f"authz-{role}-id", f"authz_{role}", role=role)

    for method, path in sorted(BACKUP_MANAGE):
        assert _call(api, method, path, headers).status_code == 403, (method, path)


@pytest.mark.parametrize("role", ["viewer", "editor"])
def test_every_admin_route_is_for_admins_only(api, role):
    headers = api.login(f"authz-{role}-id", f"authz_{role}", role=role)
    routes = _served(api, "/api/admin/")
    assert ("get", "/api/admin/scheduler/status") in routes

    for method, path in sorted(routes):
        assert _call(api, method, path, headers).status_code == 403, (method, path)


# --- Unauthenticated requests ------------------------------------------------

PUBLIC = {
    ("post", "/api/auth/register"),
    ("post", "/api/auth/login"),
    ("post", "/api/auth/login/2fa"),
    ("post", "/api/auth/refresh"),
    # Authenticated by the refresh token in the body, not by an access token.
    ("post", "/api/auth/logout"),
    ("post", "/api/auth/password-reset/request"),
    ("post", "/api/auth/password-reset/confirm"),
    ("get", "/api/health"),
    ("post", "/api/logs/frontend"),
}

EMPTY_LISTS = {("get", "/api/prompts"), ("get", "/api/prompts/search")}

HIDDEN_ITEMS = {
    ("get", "/api/prompts/{prompt_id}"),
    ("post", "/api/prompts/{prompt_id}/copy-with-version"),
    ("get", "/api/prompts/{prompt_id}/versions"),
    ("get", "/api/prompts/{prompt_id}/versions/compare"),
    ("get", "/api/prompts/{prompt_id}/versions/{version_id}"),
    ("get", "/api/skills/{skill_id}"),
    ("get", "/api/skills/{skill_id}/download"),
    ("get", "/api/skills/{skill_id}/files/content"),
    ("get", "/api/skills/{skill_id}/files/raw"),
    ("get", "/api/skills/{skill_id}/versions"),
    ("get", "/api/skills/{skill_id}/versions/{version_number}"),
    ("get", "/api/skills/{skill_id}/versions/{version_number}/download"),
    ("get", "/api/skills/{skill_id}/versions/{version_number}/files/{path}"),
}

QUERIES = {
    "/api/prompts/{prompt_id}/versions/compare": "?v1=a&v2=b",
    "/api/skills/{skill_id}/files/content": "?path=SKILL.md",
    "/api/skills/{skill_id}/files/raw": "?path=SKILL.md",
}


def test_unauthenticated_requests_get_nothing_outside_the_public_list(api, viewer):
    _seed_prompt(OWNER_ID)  # id 1
    before = _row(1)

    for method, path in sorted(_served(api, "/api/") - PUBLIC):
        response = _call(api, method, path + QUERIES.get(path, ""))
        route = (method, path)
        if route in EMPTY_LISTS:
            assert response.json()["prompts"] == {}, route
        elif route in HIDDEN_ITEMS:
            assert response.status_code == 404, route
        else:
            assert response.status_code == 401, route
    assert _row(1) == before


# --- Account state -----------------------------------------------------------


def test_role_comes_from_the_account_not_from_the_token(api, viewer):
    claims_admin = api.make_user(OWNER_ID, "authz_owner", role="admin")
    foreign = _seed_prompt(None)

    assert (
        api.client.get(f"/api/prompts/{foreign}", headers=claims_admin).status_code
        == 404
    )
    assert (
        api.client.post(
            "/api/tags", headers=claims_admin, json={"name": "x"}
        ).status_code
        == 403
    )


def test_deactivated_account_is_refused(api, viewer):
    prompt_id = _create(api, viewer)
    with get_db_session() as session:
        session.get(User, OWNER_ID).is_active = False
    path = f"/api/prompts/{prompt_id}"

    assert api.client.get(path, headers=viewer).status_code == 401
    assert api.client.put(path, headers=viewer, data=BODY).status_code == 401
    assert api.client.get("/api/tags", headers=viewer).status_code == 401


# --- Anonymous mode ----------------------------------------------------------


def test_anonymous_mode_mounts_no_account_routes(monkeypatch):
    monkeypatch.setattr(
        routing_setup, "auth_settings", SimpleNamespace(auth_enabled=False)
    )
    app = FastAPI()
    routing_setup.configure_routing(app)
    paths = set(app.openapi()["paths"])

    admin_paths = {path for path in paths if path.startswith("/api/admin/")}
    assert admin_paths and all(
        path.startswith("/api/admin/scheduler/") for path in admin_paths
    )
    assert not [path for path in paths if path.startswith("/api/auth/")]
    assert not [path for path in paths if "/shares" in path]
    assert "/api/users/search" not in paths


def test_anonymous_mode_has_no_visibility_scope(api, viewer, anonymous_mode):
    private = _seed_prompt(OWNER_ID)
    legacy = _seed_prompt(OWNER_ID, legacy_public=True)
    ownerless = _seed_prompt(None)

    listed = api.client.get("/api/prompts").json()["prompts"]

    assert {private, legacy, ownerless} <= {int(item) for item in listed}
    path = f"/api/prompts/{private}"
    assert api.client.put(path, data=BODY).status_code == 200
    assert api.client.delete(path).status_code == 200


def test_anonymous_mode_opens_the_whole_trash(api, viewer, monkeypatch, request):
    prompt_id, _ = _trash(api, viewer)
    request.getfixturevalue("anonymous_mode")

    items = api.client.get("/api/trash").json()["items"]

    assert prompt_id in [item["id"] for item in items]
    assert api.client.post(f"/api/trash/{prompt_id}/restore").status_code == 200


def test_anonymous_mode_opens_backup_and_scheduler_routes(api, anonymous_mode):
    for method, path in sorted(BACKUP_READS):
        assert _call(api, method, path).status_code == 200, path
    assert _call(api, "get", "/api/admin/scheduler/status").status_code not in (
        401,
        403,
    )


@pytest.mark.parametrize(
    "page", ["/admin/users", "/admin/sessions", "/profile", "/auth/profile"]
)
def test_anonymous_mode_keeps_account_pages_closed(api, anonymous_mode, page):
    assert api.client.get(page).status_code == 401


def test_anonymous_mode_updates_and_skill_imports_use_the_system_user(
    api, viewer, anonymous_mode, skill_zip_valid_wrapped
):
    prompt_id = _seed_prompt(OWNER_ID)

    updated = api.client.put(f"/api/prompts/{prompt_id}", data=BODY)
    skill_id = api.import_zip(skill_zip_valid_wrapped, {}).json()["skill"]["id"]

    assert updated.status_code == 200
    base = f"/api/prompts/{prompt_id}/versions"
    version_id = api.client.get(base).json()["versions"][0]["version_id"]
    assert api.client.post(f"{base}/{version_id}/revert").status_code == 200
    with get_db_session() as session:
        owner = session.get(User, session.get(Prompt, skill_id).user_id)
        versions = session.query(PromptVersion).filter_by(prompt_id=prompt_id)
        assert [version.author for version in versions] == [owner.username] * 2
        assert owner.role == "admin"
        assert owner.id != OWNER_ID


@pytest.mark.xfail(strict=True, reason="Known deviation KD-003")
def test_anonymous_mode_creations_belong_to_the_system_user(api, anonymous_mode):
    prompt_id = _create(api, {})

    with get_db_session() as session:
        assert session.get(Prompt, prompt_id).user_id is not None


@pytest.mark.xfail(strict=True, reason="Known deviation KD-004")
def test_anonymous_mode_can_undo_a_category_change(api, anonymous_mode):
    created = api.client.post("/api/categories", json={"name": "Before"}).json()
    api.client.put(f"/api/categories/{created['id']}", json={"name": "After"})

    assert api.client.post("/api/categories/undo").status_code == 200


@pytest.mark.xfail(strict=True, reason="Known deviation KD-005")
def test_grantee_using_a_skill_route_on_a_prompt_is_told_it_is_a_prompt(
    api, viewer, other
):
    prompt_id = _create(api, viewer)
    _grant(prompt_id, OTHER_ID, "read")

    response = api.client.get(f"/api/skills/{prompt_id}", headers=other)

    assert response.status_code == 409


@pytest.mark.parametrize("revoked", [False, True])
def test_page_shell_cookie_check_follows_the_session(api, revoked):
    from src.web.dependencies.bypass import has_valid_auth_cookie

    api.make_user(OWNER_ID, "authz_owner", role="viewer")
    login = _sign_in(api, "authz_owner")
    token = login["access_token"]
    request = SimpleNamespace(cookies={"access_token": token})
    if revoked:
        _logout(api, "authz_owner", login)

    assert has_valid_auth_cookie(request) is not revoked
