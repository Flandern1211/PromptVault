# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""SkillService called directly (no HTTP): audit ordering, ownership, rollback.

The commit-failure cases wrap ``get_db_session`` so the block raises after its
body ran, which rolls the transaction back. FR-025a: no success audit event may
exist for a change that was not stored.
"""

from contextlib import contextmanager
from types import SimpleNamespace

import pytest

from src.db.session import get_db_session as real_get_db_session
from src.services.skills import skill_service as skill_service_module
from src.services.skills.errors import SkillArchiveError
from src.services.skills.skill_service import (
    SkillLookupError,
    SkillService,
)


@pytest.fixture
def service() -> SkillService:
    return SkillService()


@pytest.fixture
def owner(skill_api, skill_owner) -> SimpleNamespace:
    return SimpleNamespace(id="skill-owner-id", username="skill_owner", role="user")


@pytest.fixture
def other(skill_api, skill_other) -> SimpleNamespace:
    return SimpleNamespace(id="skill-other-id", username="skill_other", role="user")


@pytest.fixture
def failing_commit(monkeypatch):
    """Make every ``get_db_session`` block fail after its body (rolls back)."""

    @contextmanager
    def _failing():
        with real_get_db_session() as session:
            yield session
            raise RuntimeError("commit failed")

    def _install() -> None:
        monkeypatch.setattr(skill_service_module, "get_db_session", _failing)

    return _install


def _actions(events: list[dict]) -> list[str]:
    return [event["action"] for event in events]


class TestImport:
    def test_success_audits_once_with_metadata_only(
        self, service, owner, skill_zip_valid_wrapped, skill_audit
    ):
        detail = service.import_skill(skill_zip_valid_wrapped, "s.zip", owner)

        assert _actions(skill_audit) == ["skill.import"]
        event = skill_audit[0]
        assert event["resource_id"] == str(detail["id"])
        assert event["actor"] == "skill_owner"
        assert event["file_count"] == len(detail["files"])
        assert "content" not in event

    def test_rejected_archive_audits_the_rejection_only(
        self, service, owner, make_skill_zip, skill_audit, skill_api
    ):
        bad = make_skill_zip([("notes.txt", "no skill file here")])

        with pytest.raises(SkillArchiveError) as caught:
            service.import_skill(bad, "bad.zip", owner)

        assert _actions(skill_audit) == ["skill.import.rejected"]
        assert skill_audit[0]["reason_code"] == caught.value.code
        assert skill_audit[0]["status"] == "failure"
        assert skill_api.count_rows("skill_packages") == 0

    def test_failed_commit_leaves_no_success_event_and_no_rows(
        self,
        service,
        owner,
        skill_zip_valid_wrapped,
        skill_audit,
        skill_api,
        failing_commit,
    ):
        failing_commit()

        with pytest.raises(RuntimeError):
            service.import_skill(skill_zip_valid_wrapped, "s.zip", owner)

        assert "skill.import" not in _actions(skill_audit)
        assert skill_api.count_rows("skill_packages") == 0
        assert skill_api.count_rows("skill_files") == 0


class TestReplace:
    def _imported(self, service, owner, archive) -> int:
        return service.import_skill(archive, "s.zip", owner)["id"]

    def test_success_audits_once(
        self, service, owner, skill_zip_valid_wrapped, skill_zip_valid_root, skill_audit
    ):
        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        skill_audit.clear()

        service.replace_skill_archive(skill_id, skill_zip_valid_root, "n.zip", owner)

        assert _actions(skill_audit) == ["skill.replace"]
        assert skill_audit[0]["resource_id"] == str(skill_id)

    def test_not_owner_is_a_404_and_audits_nothing(
        self,
        service,
        owner,
        other,
        skill_zip_valid_wrapped,
        skill_zip_valid_root,
        skill_audit,
    ):
        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        skill_audit.clear()

        with pytest.raises(SkillLookupError) as caught:
            service.replace_skill_archive(
                skill_id, skill_zip_valid_root, "n.zip", other
            )

        assert caught.value.code == "SKILL_NOT_FOUND"
        assert skill_audit == []

    def test_rejected_archive_audits_the_rejection_and_keeps_the_skill(
        self, service, owner, skill_zip_valid_wrapped, make_skill_zip, skill_audit
    ):
        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        skill_audit.clear()

        with pytest.raises(SkillArchiveError):
            service.replace_skill_archive(
                skill_id, make_skill_zip([("x.txt", "nope")]), "bad.zip", owner
            )

        assert _actions(skill_audit) == ["skill.replace.rejected"]
        assert service.get_skill_detail(skill_id, owner)["id"] == skill_id

    def test_failed_commit_leaves_no_success_event(
        self,
        service,
        owner,
        skill_zip_valid_wrapped,
        skill_zip_valid_root,
        skill_audit,
        failing_commit,
    ):
        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        skill_audit.clear()
        failing_commit()

        with pytest.raises(RuntimeError):
            service.replace_skill_archive(
                skill_id, skill_zip_valid_root, "n.zip", owner
            )

        assert skill_audit == []


class TestRestoreAndVersions:
    def _imported(self, service, owner, archive) -> int:
        return service.import_skill(archive, "s.zip", owner)["id"]

    def test_restore_audits_once_after_commit(
        self, service, owner, skill_zip_valid_wrapped, skill_zip_valid_root, skill_audit
    ):
        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        service.replace_skill_archive(skill_id, skill_zip_valid_root, "v2.zip", owner)
        skill_audit.clear()

        detail = service.restore_version(skill_id, 1, owner)

        assert detail["current_version_number"] == 3
        assert _actions(skill_audit) == ["skill.version.restore"]
        event = skill_audit[0]
        assert event["resource_id"] == str(skill_id)
        assert event["source_version"] == 1
        assert event["new_version"] == 3

    def test_restore_unknown_skill_or_version_raises_404_code(
        self, service, owner, skill_zip_valid_wrapped
    ):
        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        with pytest.raises(SkillLookupError) as missing_skill:
            service.restore_version(987654, 1, owner)
        assert missing_skill.value.code == "SKILL_NOT_FOUND"
        with pytest.raises(SkillLookupError) as missing_version:
            service.restore_version(skill_id, 9, owner)
        assert missing_version.value.code == "VERSION_NOT_FOUND"

    def test_failed_restore_commit_leaves_no_audit_event(
        self,
        service,
        owner,
        skill_zip_valid_wrapped,
        skill_audit,
        failing_commit,
    ):
        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        skill_audit.clear()
        failing_commit()

        with pytest.raises(RuntimeError):
            service.restore_version(skill_id, 1, owner)

        assert skill_audit == []

    def test_version_limit_error_is_raised_for_replace_and_restore(
        self,
        service,
        owner,
        skill_zip_valid_wrapped,
        skill_zip_valid_root,
        skill_audit,
        monkeypatch,
    ):
        from src.config.skill_config import get_skill_settings
        from src.services.skills.skill_service import SkillVersionLimitError

        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        monkeypatch.setenv("SKILL_MAX_VERSIONS", "1")
        get_skill_settings.cache_clear()
        try:
            limited = SkillService()
            skill_audit.clear()
            with pytest.raises(SkillVersionLimitError) as caught:
                limited.replace_skill_archive(
                    skill_id, skill_zip_valid_root, "v2.zip", owner
                )
            assert caught.value.code == "VERSION_LIMIT_REACHED"
            assert caught.value.http_status == 409
            assert caught.value.limit == 1
            with pytest.raises(SkillVersionLimitError):
                limited.restore_version(skill_id, 1, owner)
            assert skill_audit == []
        finally:
            monkeypatch.delenv("SKILL_MAX_VERSIONS")
            get_skill_settings.cache_clear()


class TestDelete:
    def _imported(self, service, owner, archive) -> int:
        return service.import_skill(archive, "s.zip", owner)["id"]

    def test_success_audits_once_after_commit(
        self, service, owner, skill_zip_valid_wrapped, skill_audit, skill_api
    ):
        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        skill_audit.clear()

        service.delete_skill(skill_id, owner)

        assert _actions(skill_audit) == ["skill.delete"]
        assert skill_audit[0]["resource_id"] == str(skill_id)
        assert skill_audit[0]["skill_identifier"]
        assert skill_audit[0]["lifecycle_action"] == "trash"
        assert skill_api.count_rows("skill_packages") == 1
        with pytest.raises(SkillLookupError):
            service.get_skill_detail(skill_id, owner)

    def test_not_owner_is_a_404_and_keeps_the_skill(
        self, service, owner, other, skill_zip_valid_wrapped, skill_audit, skill_api
    ):
        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        skill_audit.clear()

        with pytest.raises(SkillLookupError):
            service.delete_skill(skill_id, other)

        assert skill_audit == []
        assert skill_api.count_rows("skill_packages") == 1

    def test_failed_commit_leaves_no_event_and_keeps_the_skill(
        self,
        service,
        owner,
        skill_zip_valid_wrapped,
        skill_audit,
        skill_api,
        failing_commit,
    ):
        skill_id = self._imported(service, owner, skill_zip_valid_wrapped)
        skill_audit.clear()
        failing_commit()

        with pytest.raises(RuntimeError):
            service.delete_skill(skill_id, owner)

        assert skill_audit == []
        assert skill_api.count_rows("skill_packages") == 1
