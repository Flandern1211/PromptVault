# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""``scripts/migrate_json_to_db.py`` against SPEC_DATABASE REQ-MIG-* and ERR-* (#239).

The script creates a ``system`` user when none exists. That user is built
without an e-mail address or password hash, which the current schema refuses
(#281), so most tests seed a valid ``system`` user first and exercise the rest
of the script. ``test_runs_on_an_empty_database`` pins the defect itself.
"""

import importlib.util
import json
from pathlib import Path

import pytest

from src.db.models import Category, Prompt, PromptBranch, PromptVersion, Tag, User

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "migrate_json_to_db.py"

SOURCE = {
    "prompts": {
        "7": {
            "data": {
                "title": "Seven",
                "prompt": "Body 7",
                "category": "Writing",
                "tags": ["alpha", "beta"],
                "note": "a note",
                "favorite": True,
            },
            "versions": [
                {
                    "version_id": "11111111-1111-1111-1111-111111111111",
                    "timestamp": "2024-01-01T10:00:00Z",
                    "author": "me",
                    "message": "first",
                    "data": {"title": "Seven", "prompt": "Body 7", "tags": ["alpha"]},
                }
            ],
            "branches": {"main": "11111111-1111-1111-1111-111111111111"},
        },
        "12": {"data": {"title": "Twelve", "prompt": "Body 12", "tags": []}},
    }
}


@pytest.fixture(scope="module")
def script():
    spec = importlib.util.spec_from_file_location("migrate_json_to_db", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def migrate(script, patched_db_session, tmp_path, monkeypatch):
    """Run the script's ``migrate_data`` on a JSON payload, in the test database."""
    from contextlib import contextmanager

    @contextmanager
    def session_scope():
        session = patched_db_session()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    monkeypatch.setattr(script, "get_db_session", session_scope)

    def run(payload: dict, dry_run: bool = False):
        source = tmp_path / "prompts.json"
        source.write_text(json.dumps(payload))
        return script.migrate_data(str(source), dry_run=dry_run)

    return run


@pytest.fixture
def seeded_system_user(test_db_session):
    test_db_session.add(
        User(
            id="system-user-id",
            username="system",
            email="system@example.com",
            password_hash="!",
            role="admin",
        )
    )
    test_db_session.commit()


def _ids(session) -> list[int]:
    session.expire_all()
    return sorted(p.id for p in session.query(Prompt).all())


@pytest.mark.xfail(
    strict=True,
    reason="#281: the script creates its system user without e-mail or password hash",
)
def test_runs_on_an_empty_database(migrate, test_db_session):
    stats = migrate(SOURCE)

    assert stats.errors == []
    assert _ids(test_db_session) == [7, 12]


@pytest.mark.usefixtures("seeded_system_user")
class TestMigration:
    def test_prompt_ids_are_preserved_with_their_relations(
        self, migrate, test_db_session
    ):
        stats = migrate(SOURCE)

        assert stats.errors == []
        assert _ids(test_db_session) == [7, 12]
        seven = test_db_session.get(Prompt, 7)
        assert (seven.title, seven.favorite, seven.note) == ("Seven", True, "a note")
        assert seven.category.name == "Writing"
        assert sorted(t.name for t in seven.tags) == ["alpha", "beta"]
        assert test_db_session.query(PromptVersion).filter_by(prompt_id=7).count() == 1
        assert test_db_session.query(PromptBranch).filter_by(prompt_id=7).count() == 1

    def test_dry_run_changes_nothing(self, migrate, test_db_session):
        stats = migrate(SOURCE, dry_run=True)

        assert stats.prompts_migrated == 2
        assert _ids(test_db_session) == []
        assert test_db_session.query(Category).count() == 0
        assert test_db_session.query(Tag).count() == 0

    def test_a_bad_record_is_skipped_and_the_rest_migrate(
        self, migrate, test_db_session
    ):
        payload = {
            "prompts": {
                "not-a-number": {"data": {"title": "Bad id"}},
                **SOURCE["prompts"],
            }
        }

        stats = migrate(payload)

        assert len(stats.errors) == 1
        assert "not-a-number" in stats.errors[0]
        assert _ids(test_db_session) == [7, 12]

    @pytest.mark.xfail(strict=True, reason="#281: a second run is not idempotent")
    def test_running_twice_creates_no_duplicates(self, migrate, test_db_session):
        migrate(SOURCE)
        second = migrate(SOURCE)

        assert _ids(test_db_session) == [7, 12]
        assert test_db_session.query(PromptVersion).filter_by(prompt_id=7).count() == 1
        assert test_db_session.query(PromptBranch).filter_by(prompt_id=7).count() == 1
        assert second.errors == []
