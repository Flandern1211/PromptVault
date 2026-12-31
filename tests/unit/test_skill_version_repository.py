# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""SkillVersionRepository: append-only snapshots, deferred content, cascade."""

import hashlib
from datetime import UTC, datetime

import pytest
from sqlalchemy import event
from sqlalchemy.exc import IntegrityError

from src.db.models import Prompt, SkillVersion, SkillVersionFile
from src.db.repositories.skill_repository import SkillRepository
from src.db.repositories.skill_version_repository import SkillVersionRepository


class _Rec:
    def __init__(self, path: str, content: bytes, is_text: bool = True) -> None:
        self.path = path
        self.content = content
        self.size = len(content)
        self.sha256 = hashlib.sha256(content).hexdigest()
        self.is_text = is_text


def _skill(session, user, title="A skill", body="skill body text") -> Prompt:
    prompt = Prompt(
        title=title, prompt=body, item_type="skill", user_id=user.id, favorite=False
    )
    session.add(prompt)
    session.flush()
    return prompt


def _version_fields(**overrides):
    now = datetime(2026, 12, 17, tzinfo=UTC)
    fields = {
        "title": "A skill",
        "description": "d",
        "skill_identifier": "a-skill",
        "category_id": None,
        "note": "",
        "tags": ["x"],
        "favorite": False,
        "file_count": 1,
        "total_bytes": 1,
        "format_warnings": [],
        "source_archive_name": "a.zip",
        "files_updated_at": now,
        "prompt_text": "body",
        "semantic_version": None,
        "author": "alice",
        "message": "Import",
        "created_at": now,
    }
    fields.update(overrides)
    return fields


@pytest.fixture
def version_repo(test_db_session):
    return SkillVersionRepository(test_db_session)


@pytest.fixture
def files_repo(test_db_session):
    return SkillRepository(test_db_session)


class TestCreateVersion:
    def test_numbers_start_at_one_and_increment_with_parent_links(
        self, test_db_session, version_repo, test_user
    ):
        prompt = _skill(test_db_session, test_user)
        first = version_repo.create_version(prompt.id, **_version_fields())
        second = version_repo.create_version(prompt.id, **_version_fields())
        third = version_repo.create_version(prompt.id, **_version_fields())
        assert (first.version_number, second.version_number) == (1, 2)
        assert third.version_number == 3
        assert first.parent_version_number is None
        assert second.parent_version_number == 1
        assert third.parent_version_number == 2
        assert len({first.version_id, second.version_id, third.version_id}) == 3

    def test_duplicate_version_number_is_rejected(
        self, test_db_session, version_repo, test_user
    ):
        prompt = _skill(test_db_session, test_user)
        version_repo.create_version(prompt.id, **_version_fields())
        with pytest.raises(IntegrityError):
            test_db_session.add(
                SkillVersion(
                    prompt_id=prompt.id,
                    version_number=1,
                    version_id="00000000-0000-0000-0000-000000000001",
                    title="dup",
                    skill_identifier="a-skill",
                    tags=[],
                    favorite=False,
                    file_count=0,
                    total_bytes=0,
                    format_warnings=[],
                    source_archive_name="a.zip",
                    files_updated_at=datetime.now(UTC),
                    prompt="",
                    author="alice",
                    created_at=datetime.now(UTC),
                )
            )
            test_db_session.flush()
        test_db_session.rollback()

    def test_latest_and_list_versions_are_newest_first(
        self, test_db_session, version_repo, test_user
    ):
        prompt = _skill(test_db_session, test_user)
        assert version_repo.get_latest(prompt.id) is None
        version_repo.create_version(prompt.id, **_version_fields(title="one"))
        second = version_repo.create_version(prompt.id, **_version_fields(title="two"))
        assert version_repo.get_latest(prompt.id).id == second.id
        assert [v.version_number for v in version_repo.list_versions(prompt.id)] == [
            2,
            1,
        ]
        assert version_repo.count_versions(prompt.id) == 2

    def test_versions_are_scoped_to_their_skill(
        self, test_db_session, version_repo, test_user
    ):
        first = _skill(test_db_session, test_user, title="one")
        second = _skill(test_db_session, test_user, title="two")
        version_repo.create_version(first.id, **_version_fields())
        version_repo.create_version(second.id, **_version_fields())
        assert version_repo.get_version(first.id, 1) is not None
        assert version_repo.get_version(first.id, 2) is None
        assert version_repo.get_latest(first.id).version_number == 1
        assert version_repo.get_latest(second.id).version_number == 1


class TestVersionFiles:
    def test_insert_list_and_get_without_content_until_asked(
        self, test_db_session, version_repo, test_user
    ):
        prompt = _skill(test_db_session, test_user)
        version = version_repo.create_version(prompt.id, **_version_fields())
        assert (
            version_repo.insert_files(
                version.id,
                [_Rec("b.txt", b"two"), _Rec("SKILL.md", b"one")],
            )
            == 2
        )
        listed = version_repo.list_files(version.id)
        assert [f.path for f in listed] == ["b.txt", "SKILL.md"]
        file = version_repo.get_file(version.id, "SKILL.md")
        assert bytes(file.content) == b"one"
        assert version_repo.get_file(version.id, "missing") is None

    def test_iter_file_contents_yields_in_path_order(
        self, test_db_session, version_repo, test_user
    ):
        prompt = _skill(test_db_session, test_user)
        version = version_repo.create_version(prompt.id, **_version_fields())
        version_repo.insert_files(
            version.id, [_Rec("b.txt", b"two"), _Rec("a.txt", b"one")]
        )
        assert list(version_repo.iter_file_contents(version.id)) == [
            ("a.txt", b"one"),
            ("b.txt", b"two"),
        ]

    def test_path_uniqueness_is_case_insensitive_per_version(
        self, test_db_session, version_repo, test_user
    ):
        prompt = _skill(test_db_session, test_user)
        first = version_repo.create_version(prompt.id, **_version_fields())
        second = version_repo.create_version(prompt.id, **_version_fields())
        version_repo.insert_files(first.id, [_Rec("README.md", b"a")])
        with pytest.raises(IntegrityError):
            version_repo.insert_files(first.id, [_Rec("readme.md", b"b")])
        test_db_session.rollback()
        # A later version may hold the same path name.
        version_repo.insert_files(second.id, [_Rec("README.md", b"c")])

    def test_listing_never_selects_the_content_column(
        self, test_db_session, version_repo, test_user
    ):
        prompt = _skill(test_db_session, test_user)
        version = version_repo.create_version(prompt.id, **_version_fields())
        version_repo.insert_files(version.id, [_Rec("a", b"1")])
        test_db_session.commit()
        statements: list[str] = []

        def _capture(conn, cursor, statement, *args):
            statements.append(statement)

        engine = test_db_session.get_bind()
        event.listen(engine, "before_cursor_execute", _capture)
        try:
            version_repo.list_files(version.id)
        finally:
            event.remove(engine, "before_cursor_execute", _capture)
        assert statements
        assert not any("skill_version_files.content" in s for s in statements)

    def test_copy_files_to_preserves_metadata_and_bytes(
        self, test_db_session, version_repo, files_repo, test_user
    ):
        prompt = _skill(test_db_session, test_user)
        files_repo.insert_files(
            prompt.id,
            [_Rec("a.txt", b"one"), _Rec("b.bin", b"\x00\xff", is_text=False)],
        )
        version = version_repo.create_version(prompt.id, **_version_fields())
        assert files_repo.copy_files_to(version.id, prompt.id) == 2
        copied = version_repo.get_file(version.id, "b.bin")
        assert bytes(copied.content) == b"\x00\xff"
        assert copied.sha256 == hashlib.sha256(b"\x00\xff").hexdigest()
        assert copied.is_text is False


class TestCascade:
    def test_deleting_the_prompt_removes_versions_and_version_files(
        self, test_db_session, version_repo, test_user
    ):
        prompt = _skill(test_db_session, test_user)
        version = version_repo.create_version(prompt.id, **_version_fields())
        version_repo.insert_files(version.id, [_Rec("a", b"1")])
        test_db_session.commit()
        test_db_session.expire_all()

        test_db_session.delete(test_db_session.get(Prompt, prompt.id))
        test_db_session.commit()
        assert test_db_session.query(SkillVersion).count() == 0
        assert test_db_session.query(SkillVersionFile).count() == 0

    def test_deleting_a_version_removes_only_its_files(
        self, test_db_session, version_repo, test_user
    ):
        prompt = _skill(test_db_session, test_user)
        first = version_repo.create_version(prompt.id, **_version_fields())
        second = version_repo.create_version(prompt.id, **_version_fields())
        version_repo.insert_files(first.id, [_Rec("a", b"1")])
        version_repo.insert_files(second.id, [_Rec("a", b"2")])
        test_db_session.flush()
        test_db_session.delete(first)
        test_db_session.flush()
        assert test_db_session.query(SkillVersionFile).count() == 1
        assert (
            version_repo.list_files(second.id)[0].sha256
            == hashlib.sha256(b"2").hexdigest()
        )


class TestLatestByPromptIds:
    def test_returns_only_the_latest_version_for_each_skill_with_history(
        self, test_db_session, version_repo, test_user
    ):
        with_history = _skill(test_db_session, test_user, title="With history")
        legacy = _skill(test_db_session, test_user, title="Legacy")
        version_repo.create_version(
            with_history.id, **_version_fields(semantic_version="1.0.0")
        )
        version_repo.create_version(
            with_history.id, **_version_fields(semantic_version="2.1.0")
        )
        test_db_session.flush()

        latest = version_repo.latest_by_prompt_ids([with_history.id, legacy.id])

        assert set(latest) == {with_history.id}
        assert latest[with_history.id].version_number == 2
        assert latest[with_history.id].semantic_version == "2.1.0"

    def test_empty_input_returns_empty_mapping(self, version_repo):
        assert version_repo.latest_by_prompt_ids([]) == {}
