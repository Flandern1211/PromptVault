# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Skill identifier uniqueness on import and archive replacement (#303)."""

import pytest
from fixtures.skills import build_fixtures as bf

OTHER_ZIP = bf.build_zip(
    [
        (
            "other-skill/SKILL.md",
            "---\nname: other-skill\ndescription: Another one.\n---\n# Other\n",
        ),
    ]
)
SAME_IDENTIFIER_OTHER_CONTENT = bf.build_zip(
    [
        (
            "pdf-tools/SKILL.md",
            "---\nname: pdf-tools\ndescription: A different body.\n---\n# Different\n",
        ),
        ("pdf-tools/extra.txt", "extra"),
    ]
)


@pytest.fixture
def first(skill_api, skill_owner, skill_zip_valid_wrapped) -> dict:
    response = skill_api.import_zip(skill_zip_valid_wrapped, skill_owner)
    assert response.status_code == 201, response.text
    return response.json()["skill"]


def _skill_count(skill_api) -> int:
    return skill_api.count_rows("skill_packages")


class TestImport:
    def test_same_zip_twice_is_409(
        self, skill_api, skill_owner, skill_zip_valid_wrapped, first
    ):
        response = skill_api.import_zip(skill_zip_valid_wrapped, skill_owner)
        assert response.status_code == 409, response.text
        detail = response.json()["detail"]
        assert detail["code"] == "SKILL_IDENTIFIER_CONFLICT"
        assert detail["conflicting_skill_id"] == first["id"]
        assert detail["in_trash"] is False
        assert str(first["id"]) in detail["message"]
        assert first["title"] in detail["message"]

    def test_rejected_import_leaves_nothing_behind(
        self, skill_api, skill_owner, skill_zip_valid_wrapped, first
    ):
        files_before = skill_api.count_rows("skill_files")
        prompts_before = skill_api.count_rows("prompts")
        skill_api.import_zip(skill_zip_valid_wrapped, skill_owner)
        assert _skill_count(skill_api) == 1
        assert skill_api.count_rows("skill_files") == files_before
        assert skill_api.count_rows("prompts") == prompts_before

    def test_different_zip_with_same_identifier_is_409(
        self, skill_api, skill_owner, first
    ):
        response = skill_api.import_zip(SAME_IDENTIFIER_OTHER_CONTENT, skill_owner)
        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "SKILL_IDENTIFIER_CONFLICT"

    def test_different_identifier_is_allowed(self, skill_api, skill_owner, first):
        assert skill_api.import_zip(OTHER_ZIP, skill_owner).status_code == 201

    def test_other_owner_may_use_the_same_identifier(
        self, skill_api, skill_zip_valid_wrapped, first
    ):
        other = skill_api.make_user("conflict-other", "conflictother")
        response = skill_api.import_zip(skill_zip_valid_wrapped, other)
        assert response.status_code == 201, response.text

    def test_trashed_skill_still_reserves_the_identifier(
        self, skill_api, skill_owner, skill_zip_valid_wrapped, first
    ):
        assert (
            skill_api.client.delete(
                f"/api/skills/{first['id']}", headers=skill_owner
            ).status_code
            == 204
        )
        response = skill_api.import_zip(skill_zip_valid_wrapped, skill_owner)
        assert response.status_code == 409
        detail = response.json()["detail"]
        assert detail["in_trash"] is True
        assert detail["conflicting_skill_id"] == first["id"]
        assert "Trash" in detail["message"]

    def test_identifier_is_free_after_permanent_deletion(
        self, skill_api, skill_owner, skill_zip_valid_wrapped, first
    ):
        skill_api.client.delete(f"/api/skills/{first['id']}", headers=skill_owner)
        from src.db.models import Prompt
        from src.db.session import SessionLocal

        session = SessionLocal()
        try:
            session.delete(session.get(Prompt, first["id"]))
            session.commit()
        finally:
            session.close()
        assert (
            skill_api.import_zip(skill_zip_valid_wrapped, skill_owner).status_code
            == 201
        )

    def test_legacy_duplicates_are_preserved(self, skill_api, skill_owner, first):
        duplicate_id = skill_api.seed_skill(
            "conflict-dup-owner", identifier=first["skill_identifier"]
        )
        assert duplicate_id != first["id"]
        assert _skill_count(skill_api) == 2


class TestReplace:
    def test_replace_keeping_identifier_is_allowed(self, skill_api, skill_owner, first):
        response = skill_api.client.put(
            f"/api/skills/{first['id']}/archive",
            headers=skill_owner,
            files={
                "archive": (
                    "pdf-tools.zip",
                    SAME_IDENTIFIER_OTHER_CONTENT,
                    "application/zip",
                )
            },
        )
        assert response.status_code == 200, response.text

    def test_replace_to_taken_identifier_is_409_and_keeps_archive(
        self, skill_api, skill_owner, first
    ):
        other = skill_api.import_zip(OTHER_ZIP, skill_owner).json()["skill"]
        before = skill_api.client.get(
            f"/api/skills/{other['id']}/download", headers=skill_owner
        ).content
        response = skill_api.client.put(
            f"/api/skills/{other['id']}/archive",
            headers=skill_owner,
            files={
                "archive": (
                    "pdf-tools.zip",
                    SAME_IDENTIFIER_OTHER_CONTENT,
                    "application/zip",
                )
            },
        )
        assert response.status_code == 409, response.text
        assert response.json()["detail"]["code"] == "SKILL_IDENTIFIER_CONFLICT"
        after = skill_api.client.get(
            f"/api/skills/{other['id']}/download", headers=skill_owner
        ).content
        assert after == before

    def test_replace_to_free_identifier_is_allowed(self, skill_api, skill_owner, first):
        response = skill_api.client.put(
            f"/api/skills/{first['id']}/archive",
            headers=skill_owner,
            files={"archive": ("other.zip", OTHER_ZIP, "application/zip")},
        )
        assert response.status_code == 200, response.text
        assert response.json()["skill"]["skill_identifier"] == "other-skill"

    def test_legacy_duplicate_may_keep_its_identifier(
        self, skill_api, skill_owner, first
    ):
        owner_id = (
            skill_api.client.get(f"/api/skills/{first['id']}", headers=skill_owner)
            .json()
            .get("user_id")
        )
        duplicate_id = skill_api.seed_skill(
            owner_id or "", identifier=first["skill_identifier"]
        )
        response = skill_api.client.put(
            f"/api/skills/{duplicate_id}/archive",
            headers=skill_owner,
            files={
                "archive": (
                    "pdf-tools.zip",
                    SAME_IDENTIFIER_OTHER_CONTENT,
                    "application/zip",
                )
            },
        )
        assert response.status_code == 200, response.text
