# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Skill version history: creation, API, permissions, limits, restore, cascade."""

import pytest
from fixtures.skills import build_fixtures as bf

from src.config.skill_config import get_skill_settings


def _zip_v2(version: str | None = None, extra: dict[str, str] | None = None) -> bytes:
    """A second-generation archive for the ``pdf-tools`` skill."""
    meta = f"metadata:\n  version: {version}\n" if version else ""
    skill_md = (
        "---\n"
        "name: pdf-tools\n"
        "description: The second generation.\n"
        f"{meta}"
        "---\n"
        "# Version two\nFresh pelican instructions.\n"
    )
    files = [("pdf-tools/SKILL.md", skill_md), ("pdf-tools/new.txt", "brand new")]
    for name, content in (extra or {}).items():
        files.append((f"pdf-tools/{name}", content))
    return bf.build_zip(files)


def _import(skill_api, headers, data: bytes | None = None, filename="pdf-tools.zip"):
    response = skill_api.import_zip(
        data if data is not None else bf.valid_wrapped(), headers, filename=filename
    )
    assert response.status_code == 201, response.text
    return response.json()["skill"]


def _replace(
    skill_api,
    headers,
    skill_id: int,
    data: bytes,
    filename="v2.zip",
    message: str | None = None,
):
    form = {"message": message} if message is not None else None
    return skill_api.client.put(
        f"/api/skills/{skill_id}/archive",
        headers=headers,
        files={"archive": (filename, data, "application/zip")},
        data=form,
    )


def _restore(
    skill_api,
    headers,
    skill_id: int,
    version_number: int,
    message: str | None = None,
):
    body = {"message": message} if message is not None else None
    if body is None:
        return skill_api.client.post(
            f"/api/skills/{skill_id}/versions/{version_number}/restore",
            headers=headers,
        )
    return skill_api.client.post(
        f"/api/skills/{skill_id}/versions/{version_number}/restore",
        headers=headers,
        json=body,
    )


def _patch_message(skill_api, headers, skill_id: int, version_number: int, message):
    return skill_api.client.patch(
        f"/api/skills/{skill_id}/versions/{version_number}",
        headers=headers,
        json={"message": message},
    )


@pytest.fixture
def small_version_limit(monkeypatch):
    """Cap each skill at 3 versions for the duration of a test."""
    monkeypatch.setenv("SKILL_MAX_VERSIONS", "3")
    get_skill_settings.cache_clear()
    yield 3
    monkeypatch.delenv("SKILL_MAX_VERSIONS")
    get_skill_settings.cache_clear()


@pytest.fixture
def imported(skill_api, skill_owner) -> dict:
    return _import(skill_api, skill_owner)


class TestImportCreatesVersion1:
    def test_import_appends_version_one_with_its_files(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        assert imported["current_version_number"] == 1
        assert imported["latest_semantic_version"] is None
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert len(listing) == 1
        entry = listing[0]
        assert entry["version_number"] == 1
        assert entry["parent_version_number"] is None
        assert entry["semantic_version"] is None
        assert entry["author"] == "skill_owner"
        assert entry["message"] == "Import"
        assert entry["file_count"] == 3
        assert entry["total_bytes"] == imported["total_bytes"]
        assert entry["title"] == "pdf-tools"
        assert entry["source_archive_name"] == "pdf-tools.zip"
        assert entry["version_id"]
        assert entry["created_at"]

    def test_snapshot_copies_every_file_byte_for_byte(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        detail = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        ).json()
        by_path = {f["path"]: f for f in detail["files"]}
        assert set(by_path) == {"SKILL.md", "scripts/fill.py", "references/sample.bin"}
        assert by_path["references/sample.bin"]["is_text"] is False
        assert by_path["SKILL.md"]["sha256"] == next(
            f["sha256"] for f in imported["files"] if f["path"] == "SKILL.md"
        )
        assert detail["skill_md"] == bf.SKILL_MD_VALID
        assert detail["is_current"] is True
        assert detail["can_restore"] is True

    def test_valid_metadata_version_is_recorded(
        self, skill_api, skill_owner, make_skill_zip
    ):
        data = make_skill_zip(
            [
                (
                    "pdf-tools/SKILL.md",
                    "---\nname: pdf-tools\ndescription: v.\n"
                    "metadata:\n  version: 2.1.0\n---\n# Body\n",
                )
            ]
        )
        skill = _import(skill_api, skill_owner, data)
        assert skill["latest_semantic_version"] == "2.1.0"
        entry = skill_api.client.get(
            f"/api/skills/{skill['id']}/versions", headers=skill_owner
        ).json()[0]
        assert entry["semantic_version"] == "2.1.0"

    @pytest.mark.parametrize(
        "raw",
        ["not-a-version", "1.0", "v1.0.0", "1.0.0.0", 123, ["1.0.0"]],
    )
    def test_invalid_metadata_version_is_ignored_on_first_import(
        self, skill_api, skill_owner, make_skill_zip, raw
    ):
        yaml_value = str(raw) if not isinstance(raw, str) else raw
        data = make_skill_zip(
            [
                (
                    "pdf-tools/SKILL.md",
                    f"---\nname: pdf-tools\ndescription: v.\nmetadata:\n"
                    f"  version: {yaml_value}\n---\n# Body\n",
                )
            ]
        )
        skill = _import(skill_api, skill_owner, data)
        assert skill["latest_semantic_version"] is None  # never invented

    def test_failed_import_stores_no_version(
        self, skill_api, skill_owner, make_skill_zip
    ):
        before = (
            skill_api.count_rows("skill_versions"),
            skill_api.count_rows("skill_version_files"),
        )
        bad = make_skill_zip([("notes.txt", "no skill file here")])
        response = skill_api.import_zip(bad, skill_owner)
        assert response.status_code == 400
        assert (
            skill_api.count_rows("skill_versions"),
            skill_api.count_rows("skill_version_files"),
        ) == before

    def test_metadata_edit_never_creates_a_version(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        skill_api.client.patch(
            f"/api/skills/{skill_id}",
            headers=skill_owner,
            json={"title": "Renamed", "note": "n", "tags": ["a"], "favorite": True},
        )
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert [e["version_number"] for e in listing] == [1]


class TestReplaceCreatesNextVersion:
    def test_replace_appends_version_two_and_keeps_version_one(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        response = _replace(skill_api, skill_owner, skill_id, _zip_v2())
        assert response.status_code == 200, response.text
        assert response.json()["skill"]["current_version_number"] == 2
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert [e["version_number"] for e in listing] == [2, 1]
        assert listing[0]["parent_version_number"] == 1
        assert listing[0]["message"] == "Replace files"
        assert listing[0]["file_count"] == 2
        # v1 still has its own files, untouched by the replace.
        v1 = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        ).json()
        assert {f["path"] for f in v1["files"]} == {
            "SKILL.md",
            "scripts/fill.py",
            "references/sample.bin",
        }
        assert v1["file_count"] == 3
        assert v1["is_current"] is False

    def test_semantic_version_is_carried_forward_until_metadata_changes(
        self, skill_api, skill_owner, make_skill_zip
    ):
        first = make_skill_zip(
            [
                (
                    "pdf-tools/SKILL.md",
                    "---\nname: pdf-tools\ndescription: v.\n"
                    "metadata:\n  version: 1.2.3\n---\n# v1\n",
                )
            ]
        )
        skill = _import(skill_api, skill_owner, first)
        # No metadata.version in v2: the previous 1.2.3 is carried forward.
        assert (
            _replace(skill_api, skill_owner, skill["id"], _zip_v2()).status_code == 200
        )
        assert (
            skill_api.client.get(
                f"/api/skills/{skill['id']}/versions/2", headers=skill_owner
            ).json()["semantic_version"]
            == "1.2.3"
        )
        # metadata.version in v3 replaces it.
        _replace(skill_api, skill_owner, skill["id"], _zip_v2("2.0.0"))
        assert (
            skill_api.client.get(
                f"/api/skills/{skill['id']}", headers=skill_owner
            ).json()["latest_semantic_version"]
            == "2.0.0"
        )
        listing = skill_api.client.get(
            f"/api/skills/{skill['id']}/versions", headers=skill_owner
        ).json()
        assert [e["semantic_version"] for e in listing] == ["2.0.0", "1.2.3", "1.2.3"]

    def test_metadata_version_without_previous_stays_null_if_invalid(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        _replace(skill_api, skill_owner, skill_id, _zip_v2("1.0"))
        v2 = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/2", headers=skill_owner
        ).json()
        assert v2["semantic_version"] is None

    def test_replace_retains_user_metadata_in_the_new_snapshot(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        skill_api.client.patch(
            f"/api/skills/{skill_id}",
            headers=skill_owner,
            json={
                "title": "My helper",
                "note": "keep",
                "tags": ["a", "b"],
                "category": "Docs",
                "favorite": True,
            },
        )
        _replace(skill_api, skill_owner, skill_id, _zip_v2())
        v2 = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/2", headers=skill_owner
        ).json()
        assert v2["title"] == "My helper"
        assert v2["note"] == "keep"
        assert sorted(v2["tags"]) == ["a", "b"]
        assert v2["favorite"] is True
        assert v2["category_id"] is not None
        # v1 keeps the state from import time.
        v1 = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        ).json()
        assert v1["title"] == "pdf-tools"
        assert v1["note"] == ""
        assert v1["tags"] == []

    def test_rejected_replace_creates_no_version(
        self, skill_api, skill_owner, imported, make_skill_zip
    ):
        skill_id = imported["id"]
        before = skill_api.count_rows("skill_versions")
        response = _replace(
            skill_api, skill_owner, skill_id, make_skill_zip([("x.txt", "no")])
        )
        assert response.status_code == 400
        assert skill_api.count_rows("skill_versions") == before


class TestLazyBackfill:
    def test_first_replace_of_a_legacy_skill_backfills_version_one(
        self, skill_api, skill_owner
    ):
        skill_id = skill_api.seed_skill("skill-owner-id", title="Legacy skill")
        assert (
            skill_api.client.get(
                f"/api/skills/{skill_id}/versions", headers=skill_owner
            ).json()
            == []
        )
        assert (
            skill_api.client.get(f"/api/skills/{skill_id}", headers=skill_owner).json()[
                "current_version_number"
            ]
            is None
        )
        response = _replace(skill_api, skill_owner, skill_id, _zip_v2())
        assert response.status_code == 200, response.text
        assert response.json()["skill"]["current_version_number"] == 2
        v1 = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        ).json()
        # v1 is the pre-change state of the seeded skill.
        assert {f["path"] for f in v1["files"]} == {
            "SKILL.md",
            "scripts/fill.py",
            "references/sample.bin",
        }
        assert v1["skill_md"] == bf.SKILL_MD_VALID
        v2 = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/2", headers=skill_owner
        ).json()
        assert {f["path"] for f in v2["files"]} == {"SKILL.md", "new.txt"}

    def test_legacy_skill_without_history_reports_no_versions(
        self, skill_api, skill_owner
    ):
        skill_id = skill_api.seed_skill("skill-owner-id")
        detail = skill_api.client.get(
            f"/api/skills/{skill_id}", headers=skill_owner
        ).json()
        assert detail["current_version_number"] is None
        assert detail["latest_semantic_version"] is None

    def test_list_reports_current_version_number(
        self, skill_api, skill_owner, imported
    ):
        listing = skill_api.client.get(
            "/api/prompts", params={"item_type": "skill"}, headers=skill_owner
        ).json()
        entry = listing["prompts"][str(imported["id"])]
        assert entry["current_version_number"] == 1
        assert entry["latest_semantic_version"] is None

    def test_list_reports_no_version_for_a_legacy_skill(self, skill_api, skill_owner):
        skill_id = skill_api.seed_skill("skill-owner-id")
        listing = skill_api.client.get(
            "/api/prompts", params={"item_type": "skill"}, headers=skill_owner
        ).json()
        entry = listing["prompts"][str(skill_id)]
        assert entry["current_version_number"] is None
        assert entry["latest_semantic_version"] is None

    def test_lazy_backfill_does_not_run_when_history_exists(
        self, skill_api, skill_owner, imported
    ):
        _replace(skill_api, skill_owner, imported["id"], _zip_v2())
        listing = skill_api.client.get(
            f"/api/skills/{imported['id']}/versions", headers=skill_owner
        ).json()
        assert [e["version_number"] for e in listing] == [2, 1]
        assert listing[1]["message"] == "Import"


class TestRestore:
    def test_restore_is_append_style(
        self, skill_api, skill_owner, imported, skill_audit
    ):
        skill_id = imported["id"]
        _replace(skill_api, skill_owner, skill_id, _zip_v2())
        skill_audit.clear()
        response = _restore(skill_api, skill_owner, skill_id, 1)
        assert response.status_code == 200, response.text
        detail = response.json()
        assert detail["current_version_number"] == 3
        assert {f["path"] for f in detail["files"]} == {
            "SKILL.md",
            "scripts/fill.py",
            "references/sample.bin",
        }
        assert detail["file_count"] == imported["file_count"]
        assert detail["title"] == "pdf-tools"
        # History is intact and v3 equals v1.
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert [e["version_number"] for e in listing] == [3, 2, 1]
        assert listing[0]["message"] == "Restore version 1"
        assert listing[0]["parent_version_number"] == 2
        v3 = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/3", headers=skill_owner
        ).json()
        v1 = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        ).json()
        assert v3["skill_md"] == v1["skill_md"] == bf.SKILL_MD_VALID
        assert [f["sha256"] for f in v3["files"]] == [f["sha256"] for f in v1["files"]]
        # The live download matches v1's download again.
        live_zip = skill_api.client.get(
            f"/api/skills/{skill_id}/download", headers=skill_owner
        ).content
        v1_zip = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1/download", headers=skill_owner
        ).content
        assert _listing(live_zip) == _listing(v1_zip)
        # Audit event is written after commit.
        restores = [e for e in skill_audit if e["action"] == "skill.version.restore"]
        assert len(restores) == 1
        event = restores[0]
        assert event["resource_id"] == str(skill_id)
        assert event["actor"] == "skill_owner"
        assert event["source_version"] == 1
        assert event["new_version"] == 3

    def test_version_panel_restore_journey_uses_every_version_endpoint(
        self, skill_api, skill_owner, imported
    ):
        """The desktop panel's read -> download -> restore journey against real routes."""
        skill_id = imported["id"]
        assert _replace(skill_api, skill_owner, skill_id, _zip_v2()).status_code == 200

        listing_response = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        )
        assert listing_response.status_code == 200
        listing = listing_response.json()
        assert [entry["version_number"] for entry in listing] == [2, 1]
        assert listing[0]["file_count"] == 2
        assert listing[0]["total_bytes"] > 0

        v1_response = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        )
        assert v1_response.status_code == 200
        v1 = v1_response.json()
        assert v1["skill_md"] == bf.SKILL_MD_VALID
        assert v1["is_current"] is False
        assert v1["can_restore"] is True

        preview_response = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1/files/scripts/fill.py",
            headers=skill_owner,
        )
        assert preview_response.status_code == 200
        assert preview_response.json()["path"] == "scripts/fill.py"
        assert preview_response.json()["text"]

        download_response = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1/download", headers=skill_owner
        )
        assert download_response.status_code == 200
        assert download_response.headers["content-type"] == "application/zip"
        assert any(
            path.endswith("/SKILL.md")
            for path, _ in _listing(download_response.content)
        )

        restore_response = _restore(skill_api, skill_owner, skill_id, 1)
        assert restore_response.status_code == 200, restore_response.text
        restored = restore_response.json()
        assert restored["current_version_number"] == 3
        assert restored["file_count"] == imported["file_count"]
        assert [f["sha256"] for f in restored["files"]] == [
            f["sha256"] for f in imported["files"]
        ]

        history_after = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert [entry["version_number"] for entry in history_after] == [3, 2, 1]
        assert history_after[0]["message"] == "Restore version 1"
        assert history_after[0]["parent_version_number"] == 2
        assert history_after[2]["version_id"] == listing[1]["version_id"]

    def test_restore_brings_back_metadata_too(self, skill_api, skill_owner, imported):
        skill_id = imported["id"]
        skill_api.client.patch(
            f"/api/skills/{skill_id}",
            headers=skill_owner,
            json={"title": "Changed", "tags": ["x"], "note": "new"},
        )
        _replace(skill_api, skill_owner, skill_id, _zip_v2())
        detail = _restore(skill_api, skill_owner, skill_id, 1).json()
        assert detail["title"] == "pdf-tools"
        assert detail["tags"] == []
        assert detail["note"] == ""
        assert detail["skill_identifier"] == "pdf-tools"

    def test_restoring_the_current_version_appends_an_identical_snapshot(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        response = _restore(skill_api, skill_owner, skill_id, 1)
        assert response.status_code == 200
        assert response.json()["current_version_number"] == 2

    def test_unknown_version_is_a_structured_404(
        self, skill_api, skill_owner, imported
    ):
        response = _restore(skill_api, skill_owner, imported["id"], 99)
        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "VERSION_NOT_FOUND"
        assert skill_api.count_rows("skill_versions") == 1

    def test_restore_of_a_trashed_skill_is_404(self, skill_api, skill_owner, imported):
        skill_id = imported["id"]
        skill_api.client.delete(f"/api/skills/{skill_id}", headers=skill_owner)
        response = _restore(skill_api, skill_owner, skill_id, 1)
        assert response.status_code == 404


def _listing(zip_bytes: bytes) -> list[tuple[str, bytes]]:
    import io
    import zipfile

    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        return [(info.filename, zf.read(info)) for info in zf.infolist()]


class TestVersionReads:
    def test_list_is_empty_for_a_skill_without_history(self, skill_api, skill_owner):
        skill_id = skill_api.seed_skill("skill-owner-id")
        response = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        )
        assert response.status_code == 200
        assert response.json() == []

    def test_unknown_skill_and_unknown_version_are_structured_404(
        self, skill_api, skill_owner, imported
    ):
        missing_skill = skill_api.client.get(
            "/api/skills/987654/versions", headers=skill_owner
        )
        assert missing_skill.status_code == 404
        assert missing_skill.json()["detail"]["code"] == "SKILL_NOT_FOUND"
        missing_version = skill_api.client.get(
            f"/api/skills/{imported['id']}/versions/99", headers=skill_owner
        )
        assert missing_version.status_code == 404
        assert missing_version.json()["detail"]["code"] == "VERSION_NOT_FOUND"

    def test_version_file_preview(self, skill_api, skill_owner, imported):
        skill_id = imported["id"]
        text = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1/files/scripts/fill.py",
            headers=skill_owner,
        )
        assert text.status_code == 200, text.text
        assert text.json()["text"] == 'print("hi")\n'
        assert text.json()["truncated"] is False
        binary = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1/files/references/sample.bin",
            headers=skill_owner,
        ).json()
        assert binary["is_text"] is False
        assert binary["text"] is None
        missing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1/files/nope.txt",
            headers=skill_owner,
        )
        assert missing.status_code == 404
        assert missing.json()["detail"]["code"] == "FILE_NOT_FOUND"

    def test_old_version_preview_differs_from_current(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        _replace(skill_api, skill_owner, skill_id, _zip_v2())
        # v1 has the old file; the current skill no longer does.
        assert (
            skill_api.client.get(
                f"/api/skills/{skill_id}/versions/1/files/scripts/fill.py",
                headers=skill_owner,
            ).status_code
            == 200
        )
        assert (
            skill_api.client.get(
                f"/api/skills/{skill_id}/versions/2/files/scripts/fill.py",
                headers=skill_owner,
            ).status_code
            == 404
        )

    def test_version_download_is_the_standard_archive(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        _replace(skill_api, skill_owner, skill_id, _zip_v2())
        response = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1/download", headers=skill_owner
        )
        assert response.status_code == 200
        assert response.headers["content-type"] == "application/zip"
        assert 'filename="pdf-tools.zip"' in response.headers["content-disposition"]
        names = [name for name, _ in _listing(response.content)]
        assert set(names) == {
            "pdf-tools/SKILL.md",
            "pdf-tools/scripts/fill.py",
            "pdf-tools/references/sample.bin",
        }

    def test_version_download_unknown_version_is_404(
        self, skill_api, skill_owner, imported
    ):
        response = skill_api.client.get(
            f"/api/skills/{imported['id']}/versions/99/download", headers=skill_owner
        )
        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "VERSION_NOT_FOUND"


class TestPermissions:
    def test_other_user_gets_404_on_every_version_endpoint(
        self, skill_api, skill_owner, skill_other, imported
    ):
        skill_id = imported["id"]
        client = skill_api.client
        responses = [
            client.get(f"/api/skills/{skill_id}/versions", headers=skill_other),
            client.get(f"/api/skills/{skill_id}/versions/1", headers=skill_other),
            client.get(
                f"/api/skills/{skill_id}/versions/1/files/SKILL.md",
                headers=skill_other,
            ),
            client.get(
                f"/api/skills/{skill_id}/versions/1/download", headers=skill_other
            ),
            client.post(
                f"/api/skills/{skill_id}/versions/1/restore", headers=skill_other
            ),
        ]
        assert [r.status_code for r in responses] == [404] * 5
        assert skill_api.count_rows("skill_versions") == 1

    def test_anonymous_gets_404_on_reads_and_401_on_restore(self, skill_api, imported):
        skill_id = imported["id"]
        client = skill_api.client
        assert client.get(f"/api/skills/{skill_id}/versions").status_code == 404
        assert client.get(f"/api/skills/{skill_id}/versions/1").status_code == 404
        assert (
            client.get(f"/api/skills/{skill_id}/versions/1/files/SKILL.md").status_code
            == 404
        )
        assert (
            client.get(f"/api/skills/{skill_id}/versions/1/download").status_code == 404
        )
        assert (
            client.post(f"/api/skills/{skill_id}/versions/1/restore").status_code == 401
        )

    def test_admin_can_read_versions_but_not_restore(
        self, skill_api, skill_admin, imported
    ):
        skill_id = imported["id"]
        client = skill_api.client
        assert (
            client.get(
                f"/api/skills/{skill_id}/versions", headers=skill_admin
            ).status_code
            == 200
        )
        detail = client.get(f"/api/skills/{skill_id}/versions/1", headers=skill_admin)
        assert detail.status_code == 200
        assert detail.json()["can_restore"] is False
        assert (
            client.get(
                f"/api/skills/{skill_id}/versions/1/files/SKILL.md",
                headers=skill_admin,
            ).status_code
            == 200
        )
        assert (
            client.get(
                f"/api/skills/{skill_id}/versions/1/download", headers=skill_admin
            ).status_code
            == 200
        )
        restore = client.post(
            f"/api/skills/{skill_id}/versions/1/restore", headers=skill_admin
        )
        assert restore.status_code == 404
        assert skill_api.count_rows("skill_versions") == 1

    def test_owner_detail_reports_can_restore(self, skill_api, skill_owner, imported):
        body = skill_api.client.get(
            f"/api/skills/{imported['id']}/versions/1", headers=skill_owner
        ).json()
        assert body["can_restore"] is True


class TestVersionLimit:
    def test_replace_at_the_limit_is_rejected_and_changes_nothing(
        self, skill_api, skill_owner, imported, small_version_limit, skill_audit
    ):
        skill_id = imported["id"]
        # v1 exists; two more replaces reach the limit (3).
        assert _replace(skill_api, skill_owner, skill_id, _zip_v2()).status_code == 200
        assert (
            _replace(skill_api, skill_owner, skill_id, _zip_v2("1.1.0")).status_code
            == 200
        )
        before_detail = skill_api.client.get(
            f"/api/skills/{skill_id}", headers=skill_owner
        ).json()
        before_download = skill_api.client.get(
            f"/api/skills/{skill_id}/download", headers=skill_owner
        ).content
        skill_audit.clear()
        response = _replace(skill_api, skill_owner, skill_id, _zip_v2("9.9.9"))
        assert response.status_code == 409, response.text
        detail = response.json()["detail"]
        assert detail["code"] == "VERSION_LIMIT_REACHED"
        assert detail["limit"] == small_version_limit
        assert detail["current"] == small_version_limit
        assert "3" in detail["message"]
        assert "skill.replace" not in [e["action"] for e in skill_audit]
        after_detail = skill_api.client.get(
            f"/api/skills/{skill_id}", headers=skill_owner
        ).json()
        assert after_detail["latest_semantic_version"] == "1.1.0"
        assert after_detail["file_count"] == before_detail["file_count"]
        assert (
            skill_api.client.get(
                f"/api/skills/{skill_id}/download", headers=skill_owner
            ).content
            == before_download
        )
        assert skill_api.count_rows("skill_versions") == 3

    def test_restore_at_the_limit_is_rejected(
        self, skill_api, skill_owner, imported, small_version_limit
    ):
        skill_id = imported["id"]
        _replace(skill_api, skill_owner, skill_id, _zip_v2())
        _replace(skill_api, skill_owner, skill_id, _zip_v2("1.1.0"))
        response = _restore(skill_api, skill_owner, skill_id, 1)
        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "VERSION_LIMIT_REACHED"
        assert skill_api.count_rows("skill_versions") == 3

    def test_default_limit_is_fifty(self):
        assert get_skill_settings().max_versions == 50


class TestCascade:
    def test_permanent_delete_removes_versions_and_version_files(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        _replace(skill_api, skill_owner, skill_id, _zip_v2())
        assert skill_api.count_rows("skill_versions") == 2
        assert skill_api.count_rows("skill_version_files") == 5
        trash = skill_api.client.delete(f"/api/skills/{skill_id}", headers=skill_owner)
        assert trash.status_code == 204
        # In Trash, history stays with the skill.
        assert skill_api.count_rows("skill_versions") == 2

        from src.db.models import Prompt
        from src.db.session import SessionLocal

        session = SessionLocal()
        try:
            prompt = session.get(Prompt, skill_id)
            session.delete(prompt)  # ORM cascade, as permanent delete does
            session.commit()
        finally:
            session.close()
        assert skill_api.count_rows("skill_versions") == 0
        assert skill_api.count_rows("skill_version_files") == 0


class TestBackupFilter:
    def test_sqlite_backup_filter_drops_trashed_skills_versions(
        self, skill_api, skill_owner, skill_other, imported, test_db_engine, tmp_path
    ):
        """The SQLite dump filter removes version rows of trashed skills."""
        import sqlite3

        from src.services.backup_dump_strategy import SqliteDumpStrategy

        other_skill = _import(skill_api, skill_other, filename="other.zip")
        _replace(skill_api, skill_owner, imported["id"], _zip_v2())
        client = skill_api.client
        assert (
            client.delete(
                f"/api/skills/{other_skill['id']}", headers=skill_other
            ).status_code
            == 204
        )
        # Copy the in-memory test database into a file the filter can run on.
        mirror = tmp_path / "filtered.db"
        raw = test_db_engine.raw_connection().driver_connection
        with sqlite3.connect(str(mirror)) as dst:
            raw.backup(dst)
            dst.execute("PRAGMA foreign_keys=ON")
            SqliteDumpStrategy._filter_snapshot(dst)
            active_versions = dst.execute(
                "SELECT COUNT(*) FROM skill_versions WHERE prompt_id = ?",
                (imported["id"],),
            ).fetchone()[0]
            other_versions = dst.execute(
                "SELECT COUNT(*) FROM skill_versions WHERE prompt_id = ?",
                (other_skill["id"],),
            ).fetchone()[0]
            other_files = dst.execute(
                "SELECT COUNT(*) FROM skill_version_files vf "
                "JOIN skill_versions v ON v.id = vf.version_id "
                "WHERE v.prompt_id = ?",
                (other_skill["id"],),
            ).fetchone()[0]
            active_files = dst.execute(
                "SELECT COUNT(*) FROM skill_version_files vf "
                "JOIN skill_versions v ON v.id = vf.version_id "
                "WHERE v.prompt_id = ?",
                (imported["id"],),
            ).fetchone()[0]
        assert active_versions == 2
        assert active_files == 5
        assert other_versions == 0
        assert other_files == 0


class TestVersionMessageWriteEntries:  # AC-09
    """Optional change descriptions on import, replace and restore."""

    def test_import_with_message_stores_cleaned_text(self, skill_api, skill_owner):
        response = skill_api.import_zip(
            bf.valid_wrapped(),
            skill_owner,
            message="  First upload\r\nwith two lines  ",
        )
        assert response.status_code == 201, response.text
        skill_id = response.json()["skill"]["id"]
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["message"] == "First upload\nwith two lines"

    def test_import_without_message_keeps_the_default_template(
        self, skill_api, skill_owner, imported
    ):
        listing = skill_api.client.get(
            f"/api/skills/{imported['id']}/versions", headers=skill_owner
        ).json()
        assert listing[0]["message"] == "Import"

    def test_import_with_blank_message_keeps_the_default_template(
        self, skill_api, skill_owner
    ):
        response = skill_api.import_zip(
            bf.valid_wrapped(), skill_owner, message="   \r\n  "
        )
        assert response.status_code == 201, response.text
        skill_id = response.json()["skill"]["id"]
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["message"] == "Import"

    def test_replace_with_message_stores_cleaned_text_on_the_new_version(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        response = _replace(
            skill_api,
            skill_owner,
            skill_id,
            _zip_v2(),
            message="  Add notes\r\nand rename  ",
        )
        assert response.status_code == 200, response.text
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["version_number"] == 2
        assert listing[0]["message"] == "Add notes\nand rename"
        assert listing[1]["message"] == "Import"

    def test_replace_without_message_keeps_the_default_template(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        assert _replace(skill_api, skill_owner, skill_id, _zip_v2()).status_code == 200
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["message"] == "Replace files"

    def test_restore_with_json_message_uses_it_for_the_new_version(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        _replace(skill_api, skill_owner, skill_id, _zip_v2())
        response = _restore(
            skill_api, skill_owner, skill_id, 1, message="  Back to v1\r\nnow  "
        )
        assert response.status_code == 200, response.text
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["version_number"] == 3
        assert listing[0]["message"] == "Back to v1\nnow"

    @pytest.mark.parametrize("body", [None, {}])
    def test_restore_without_body_or_empty_object_keeps_the_default_template(
        self, skill_api, skill_owner, imported, body
    ):
        skill_id = imported["id"]
        _replace(skill_api, skill_owner, skill_id, _zip_v2())
        response = skill_api.client.post(
            f"/api/skills/{skill_id}/versions/1/restore",
            headers=skill_owner,
            json=body,
        )
        assert response.status_code == 200, response.text
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["message"] == "Restore version 1"

    def test_restore_with_blank_message_keeps_the_default_template(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        _replace(skill_api, skill_owner, skill_id, _zip_v2())
        response = _restore(skill_api, skill_owner, skill_id, 1, message="   ")
        assert response.status_code == 200, response.text
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["message"] == "Restore version 1"

    def test_lazy_backfill_keeps_import_message_while_replace_gets_custom(
        self, skill_api, skill_owner
    ):
        skill_id = skill_api.seed_skill("skill-owner-id")
        response = _replace(
            skill_api, skill_owner, skill_id, _zip_v2(), message="Custom replace"
        )
        assert response.status_code == 200, response.text
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert [entry["message"] for entry in listing] == [
            "Custom replace",
            "Import",
        ]


class TestVersionMessageCleaningAndLimits:  # AC-09
    """Cleaning rules (strip, CRLF→LF, 2000-char cap) at the HTTP boundary."""

    def test_import_message_is_trimmed_and_newlines_normalised(
        self, skill_api, skill_owner
    ):
        response = skill_api.import_zip(
            bf.valid_wrapped(), skill_owner, message="\t a\r\nb\rc \n"
        )
        assert response.status_code == 201, response.text
        skill_id = response.json()["skill"]["id"]
        detail = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        ).json()
        assert detail["message"] == "a\nb\nc"

    def test_two_thousand_character_message_is_accepted_everywhere(
        self, skill_api, skill_owner
    ):
        limit_message = "x" * 2000
        imported = _import(skill_api, skill_owner)
        skill_id = imported["id"]
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["message"] == "Import"

        # import (a second skill, so the identifier does not clash)
        other_archive = bf.build_zip(
            [
                (
                    "other-tools/SKILL.md",
                    b"---\nname: other-tools\ndescription: another skill.\n---\nbody\n",
                )
            ]
        )
        response = skill_api.import_zip(
            other_archive, skill_owner, filename="other.zip", message=limit_message
        )
        assert response.status_code == 201, response.text
        other_id = response.json()["skill"]["id"]
        assert (
            skill_api.client.get(
                f"/api/skills/{other_id}/versions", headers=skill_owner
            ).json()[0]["message"]
            == limit_message
        )
        # replace
        replaced = _replace(
            skill_api, skill_owner, skill_id, _zip_v2(), message=limit_message
        )
        assert replaced.status_code == 200, replaced.text
        # restore
        restored = _restore(skill_api, skill_owner, skill_id, 1, message=limit_message)
        assert restored.status_code == 200, restored.text
        # patch
        patched = _patch_message(skill_api, skill_owner, skill_id, 1, limit_message)
        assert patched.status_code == 200, patched.text
        assert patched.json()["message"] == limit_message

    @pytest.mark.parametrize("endpoint", ["import", "replace", "restore", "patch"])
    def test_message_over_two_thousand_characters_is_a_422_with_a_clear_message(
        self, skill_api, skill_owner, imported, endpoint
    ):
        skill_id = imported["id"]
        too_long = "x" * 2001
        if endpoint == "import":
            response = skill_api.import_zip(
                bf.valid_wrapped(), skill_owner, filename="long.zip", message=too_long
            )
        elif endpoint == "replace":
            response = _replace(
                skill_api, skill_owner, skill_id, _zip_v2(), message=too_long
            )
        elif endpoint == "restore":
            response = _restore(skill_api, skill_owner, skill_id, 1, message=too_long)
        else:
            response = _patch_message(skill_api, skill_owner, skill_id, 1, too_long)
        assert response.status_code == 422, response.text
        assert "message exceeds 2000 characters" in response.text
        assert skill_api.count_rows("skill_versions") == 1

    def test_over_long_replace_leaves_the_skill_and_history_unchanged(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        before = skill_api.client.get(
            f"/api/skills/{skill_id}/download", headers=skill_owner
        ).content
        response = _replace(
            skill_api, skill_owner, skill_id, _zip_v2(), message="x" * 2001
        )
        assert response.status_code == 422
        assert skill_api.count_rows("skill_versions") == 1
        assert (
            skill_api.client.get(
                f"/api/skills/{skill_id}/download", headers=skill_owner
            ).content
            == before
        )

    def test_over_long_restore_leaves_the_skill_unchanged(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        before = skill_api.client.get(
            f"/api/skills/{skill_id}/download", headers=skill_owner
        ).content
        response = _restore(skill_api, skill_owner, skill_id, 1, message="x" * 2001)
        assert response.status_code == 422
        assert skill_api.count_rows("skill_versions") == 1
        assert (
            skill_api.client.get(
                f"/api/skills/{skill_id}/download", headers=skill_owner
            ).content
            == before
        )

    def test_message_with_html_is_stored_as_plain_text(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        payload = "<script>alert('x')</script> **bold** [link](http://e)"
        response = _patch_message(skill_api, skill_owner, skill_id, 1, payload)
        assert response.status_code == 200, response.text
        assert response.json()["message"] == payload
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["message"] == payload


class TestVersionMessagePatch:  # AC-09
    """PATCH /api/skills/{id}/versions/{n} only edits the message."""

    def test_patch_returns_version_detail_with_the_new_message(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        response = _patch_message(
            skill_api, skill_owner, skill_id, 1, "  Edited\r\nmessage  "
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["version_number"] == 1
        assert body["message"] == "Edited\nmessage"
        assert body["files"] == imported["files"]
        assert body["skill_md"] == bf.SKILL_MD_VALID
        assert body["can_restore"] is True
        assert body["is_current"] is True

    def test_patch_only_changes_the_message(self, skill_api, skill_owner, imported):
        skill_id = imported["id"]
        before = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        ).json()
        response = _patch_message(skill_api, skill_owner, skill_id, 1, "New wording")
        assert response.status_code == 200, response.text
        after = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        ).json()
        assert after["message"] == "New wording"
        for key in (
            "version_number",
            "version_id",
            "parent_version_number",
            "semantic_version",
            "author",
            "created_at",
            "file_count",
            "total_bytes",
            "title",
            "source_archive_name",
            "description",
            "skill_identifier",
            "category_id",
            "note",
            "tags",
            "favorite",
            "format_warnings",
            "files_updated_at",
            "skill_md",
            "files",
        ):
            assert after[key] == before[key], key
        assert skill_api.count_rows("skill_versions") == 1
        assert skill_api.count_rows("skill_version_files") == 3

    def test_patch_does_not_create_a_version(self, skill_api, skill_owner, imported):
        skill_id = imported["id"]
        _patch_message(skill_api, skill_owner, skill_id, 1, "Just the label")
        assert skill_api.count_rows("skill_versions") == 1

    def test_patch_shows_in_the_version_list_and_keeps_file_download(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        before = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1/download", headers=skill_owner
        ).content
        assert (
            _patch_message(skill_api, skill_owner, skill_id, 1, "Renamed").status_code
            == 200
        )
        after = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1/download", headers=skill_owner
        ).content
        assert _listing(after) == _listing(before)
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["message"] == "Renamed"

    def test_patch_blank_message_clears_it_to_null(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        response = _patch_message(skill_api, skill_owner, skill_id, 1, "   ")
        assert response.status_code == 200, response.text
        assert response.json()["message"] is None
        listing = skill_api.client.get(
            f"/api/skills/{skill_id}/versions", headers=skill_owner
        ).json()
        assert listing[0]["message"] is None

    def test_patch_empty_string_clears_it_to_null(
        self, skill_api, skill_owner, imported
    ):
        skill_id = imported["id"]
        response = _patch_message(skill_api, skill_owner, skill_id, 1, "")
        assert response.status_code == 200, response.text
        assert response.json()["message"] is None

    def test_patch_writes_an_audit_event(
        self, skill_api, skill_owner, imported, skill_audit
    ):
        skill_id = imported["id"]
        skill_audit.clear()
        assert (
            _patch_message(skill_api, skill_owner, skill_id, 1, "Audited").status_code
            == 200
        )
        events = [
            e for e in skill_audit if e["action"] == "skill.version.message.update"
        ]
        assert len(events) == 1
        event = events[0]
        assert event["resource_id"] == str(skill_id)
        assert event["skill_id"] == skill_id
        assert event["version_number"] == 1
        assert event["actor"] == "skill_owner"

    @pytest.mark.parametrize(
        "payload",
        [{"message": "x", "files": []}, {"message": "x", "version_number": 2}],
    )
    def test_patch_rejects_any_field_other_than_message(
        self, skill_api, skill_owner, imported, payload
    ):
        skill_id = imported["id"]
        response = skill_api.client.patch(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner, json=payload
        )
        assert response.status_code == 422, response.text
        detail = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        ).json()
        assert detail["message"] == "Import"

    def test_patch_missing_message_is_a_422(self, skill_api, skill_owner, imported):
        skill_id = imported["id"]
        response = skill_api.client.patch(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner, json={}
        )
        assert response.status_code == 422, response.text

    def test_patch_unknown_version_is_a_structured_404(
        self, skill_api, skill_owner, imported
    ):
        response = _patch_message(skill_api, skill_owner, imported["id"], 99, "x")
        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "VERSION_NOT_FOUND"

    def test_patch_unknown_skill_is_a_structured_404(self, skill_api, skill_owner):
        response = _patch_message(skill_api, skill_owner, 987654, 1, "x")
        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "SKILL_NOT_FOUND"

    def test_patch_other_user_gets_404_and_changes_nothing(
        self, skill_api, skill_owner, skill_other, imported
    ):
        skill_id = imported["id"]
        response = _patch_message(skill_api, skill_other, skill_id, 1, "Hacked")
        assert response.status_code == 404
        detail = skill_api.client.get(
            f"/api/skills/{skill_id}/versions/1", headers=skill_owner
        ).json()
        assert detail["message"] == "Import"

    def test_patch_admin_non_owner_gets_404(self, skill_api, skill_admin, imported):
        response = _patch_message(skill_api, skill_admin, imported["id"], 1, "Hacked")
        assert response.status_code == 404

    def test_patch_anonymous_is_401(self, skill_api, imported):
        response = skill_api.client.patch(
            f"/api/skills/{imported['id']}/versions/1", json={"message": "x"}
        )
        assert response.status_code == 401
        detail = skill_api.client.get(
            f"/api/skills/{imported['id']}/versions/1", headers={}
        )
        assert detail.status_code == 404

    def test_patch_of_a_trashed_skill_is_404(self, skill_api, skill_owner, imported):
        skill_id = imported["id"]
        skill_api.client.delete(f"/api/skills/{skill_id}", headers=skill_owner)
        response = _patch_message(skill_api, skill_owner, skill_id, 1, "x")
        assert response.status_code == 404
