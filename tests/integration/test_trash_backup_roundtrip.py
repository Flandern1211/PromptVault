# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

import logging
import shutil
from datetime import UTC, datetime
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.config import Config

from alembic import command
from src.db.config import db_settings
from src.db.models import (
    Prompt,
    PromptShare,
    SkillFile,
    SkillPackage,
    SkillVersion,
    SkillVersionFile,
    User,
)
from src.db.repositories.prompt_repository import PromptRepository
from src.db.repositories.version_repository import VersionRepository
from src.services.backup_diff_service import extract_prompts_from_backup
from src.services.backup_dump_strategy import get_dump_strategy
from src.services.backup_scheduler_service import BackupSchedulerService
from src.services.exceptions import BackupError
from src.services.trash_service import TrashService


def test_backup_excludes_trashed_graph_and_preserves_binary_files(
    fts_dialect_matrix, monkeypatch, tmp_path
):
    session = fts_dialect_matrix
    sqlite = session.get_bind().dialect.name == "sqlite"
    if not sqlite and not all(shutil.which(command) for command in ("pg_dump", "psql")):
        pytest.skip("needs PostgreSQL client tools")
    url = session.get_bind().url.render_as_string(hide_password=False)
    monkeypatch.setattr(db_settings, "DATABASE_URL", url)
    owner = User(
        id="owner", username="owner", email="owner@example.com", password_hash="x"
    )
    active = Prompt(
        title="active",
        prompt="albatross\nsecond line\twith a tab",
        user=owner,
        item_type="skill",
    )
    hidden = Prompt(
        title="hidden", prompt="secretquetzal", user=owner, item_type="skill"
    )
    session.add_all([owner, active, hidden])
    session.flush()
    now = datetime.now(UTC)
    for skill in (active, hidden):
        session.add(
            SkillPackage(
                prompt_id=skill.id,
                skill_identifier=skill.title,
                total_bytes=4,
                file_count=1,
                source_archive_name="skills.zip",
                files_updated_at=now,
            )
        )
        session.add(
            SkillFile(
                prompt_id=skill.id,
                path="binary",
                path_folded="binary",
                size=4,
                sha256="0" * 64,
                is_text=False,
                content=b"\x00\xff\x01\x80",
            )
        )
        session.add(
            PromptShare(prompt_id=skill.id, grantee_user_id=owner.id, permission="read")
        )
        VersionRepository(session).append_main_version(
            skill, author="owner", message="Initial"
        )
        version = SkillVersion(
            prompt_id=skill.id,
            version_number=1,
            version_id=f"00000000-0000-0000-0000-00000000000{skill.id % 10}",
            title=skill.title,
            skill_identifier=skill.title,
            tags=[],
            favorite=False,
            file_count=1,
            total_bytes=4,
            format_warnings=[],
            source_archive_name="skills.zip",
            files_updated_at=now,
            prompt=skill.prompt,
            author="owner",
            message="Import",
            created_at=now,
        )
        session.add(version)
        session.flush()
        session.add(
            SkillVersionFile(
                version_id=version.id,
                path="binary",
                path_folded="binary",
                size=4,
                sha256="0" * 64,
                is_text=False,
                content=b"\x00\xff\x01\x80",
            )
        )
    active_id, hidden_id = active.id, hidden.id
    expected_body = active.prompt
    session.commit()
    TrashService(session).move([hidden_id], owner, None)
    session.commit()

    backup_type, strategy = get_dump_strategy()
    artifact = tmp_path / ("filtered.db" if sqlite else "filtered.sql")
    assert strategy.dump(str(artifact)) == 1
    assert b"secretquetzal" not in artifact.read_bytes()
    assert [
        (row["id"], row["prompt"])
        for row in extract_prompts_from_backup(str(artifact), backup_type)
    ] == [(active_id, expected_body)]
    assert session.get(Prompt, hidden_id).trashed_at is not None
    session.commit()
    session.close()

    if sqlite:
        engine = sa.create_engine(f"sqlite:///{artifact}")
    else:
        assert strategy.restore("filtered", str(artifact))
        engine = sa.create_engine(url)
    try:
        with engine.connect() as conn:
            for table in (
                "prompt_versions",
                "prompt_branches",
                "prompt_shares",
                "skill_files",
                "skill_versions",
                "skill_packages",
            ):
                assert (
                    conn.execute(sa.text(f"SELECT prompt_id FROM {table}")).scalar_one()
                    == active_id
                )
            # Version files follow their version: only the active skill's are kept.
            assert (
                conn.execute(
                    sa.text(
                        "SELECT COUNT(*) FROM skill_version_files vf "
                        "JOIN skill_versions v ON v.id = vf.version_id"
                    )
                ).scalar_one()
                == 1
            )
            assert (
                bytes(
                    conn.execute(
                        sa.text("SELECT content FROM skill_version_files")
                    ).scalar_one()
                )
                == b"\x00\xff\x01\x80"
            )
            assert (
                conn.execute(
                    sa.text("SELECT COUNT(*) FROM trash_operations")
                ).scalar_one()
                == 0
            )
            # The history of what was trashed travels with the backup.
            assert (
                conn.execute(
                    sa.text("SELECT COUNT(*) FROM trash_audit_events")
                ).scalar_one()
                == 1
            )
            assert (
                bytes(
                    conn.execute(
                        sa.text("SELECT content FROM skill_files")
                    ).scalar_one()
                )
                == b"\x00\xff\x01\x80"
            )
        with sa.orm.Session(engine) as restored:
            assert [
                prompt.id
                for prompt, _ in PromptRepository(restored)
                .search_page("albatross")
                .items
            ] == [active_id]
            assert PromptRepository(restored).search_page("secretquetzal").total == 0
    finally:
        engine.dispose()


def test_manual_scheduled_and_pre_restore_backups_share_trash_filter(
    db_backup_service, scheduler_service
):
    source = sa.create_engine(db_settings.sqlalchemy_url)
    with sa.orm.Session(source) as session:
        active = Prompt(title="active", prompt="albatross")
        hidden = Prompt(title="hidden", prompt="secretquetzal")
        session.add_all([active, hidden])
        session.flush()
        hidden_id = hidden.id
        session.commit()
        TrashService(session).move([hidden_id], None, None)
        session.commit()
    source.dispose()

    manual = db_backup_service.create_backup("manual")
    assert manual is not None
    scheduler: BackupSchedulerService = scheduler_service
    scheduler._run_scheduled_backup()
    assert db_backup_service.restore_backup(manual)
    artifacts = list(Path(db_backup_service.backups_dir).glob("*.db"))
    assert len(artifacts) == 3
    assert any("scheduled" in file.name for file in artifacts)
    assert any("pre_restore" in file.name for file in artifacts)
    for artifact in artifacts:
        rows = extract_prompts_from_backup(str(artifact), "sqlite_copy")
        assert [row["title"] for row in rows] == ["active"]
        assert b"secretquetzal" not in artifact.read_bytes()


def test_failed_backup_filter_keeps_partial_artifact_private(
    db_backup_service, monkeypatch
):
    class BrokenStrategy:
        def dump(self, path):
            Path(path).write_text("private staged contents", encoding="utf-8")
            raise RuntimeError("Injected filter failure")

    monkeypatch.setattr(
        "src.services.backup_creation_service.get_dump_strategy",
        lambda: ("sqlite_copy", BrokenStrategy()),
    )
    with pytest.raises(BackupError, match="Failed to create sqlite_copy backup"):
        db_backup_service.create_backup("broken")
    assert list(Path(db_backup_service.backups_dir).iterdir()) == []


@pytest.mark.parametrize("upgrade_fails", [False, True])
def test_postgres_legacy_backup_restores_under_new_trash_schema(
    postgres_db, monkeypatch, tmp_path, upgrade_fails
):
    if not all(shutil.which(executable) for executable in ("pg_dump", "psql")):
        pytest.skip("needs PostgreSQL client tools")
    session = postgres_db
    url = session.get_bind().url.render_as_string(hide_password=False)
    monkeypatch.setattr(db_settings, "DATABASE_URL", url)
    item = Prompt(title="Legacy", prompt="text")
    session.add(item)
    session.flush()
    item_id = item.id
    session.commit()
    cfg = Config("alembic.ini")
    command.stamp(cfg, "head")
    command.downgrade(cfg, "e5f6a7b8c9d0")
    _, strategy = get_dump_strategy()
    artifact = str(tmp_path / "legacy.sql")
    assert strategy.dump(artifact) == 1
    command.upgrade(cfg, "head")
    TrashService(session).move([item_id], None, None)
    session.commit()
    session.close()
    scratch = sa.text(
        "SELECT COUNT(*) FROM pg_database WHERE datname LIKE 'promptvault_restore_%'"
    )
    if upgrade_fails:

        def broken_upgrade(_url):
            raise RuntimeError("Injected migration failure")

        monkeypatch.setattr(
            "src.services.backup_dump_strategy._upgrade_legacy_snapshot",
            broken_upgrade,
        )
        with pytest.raises(BackupError):
            strategy.restore("legacy", artifact)
        # The live database keeps the current schema and its Trash contents.
        assert session.get(Prompt, item_id).trashed_at is not None
    else:
        assert strategy.restore("legacy", artifact)
        assert PromptRepository(session).get_by_id(item_id).title == "Legacy"
    assert session.execute(scratch).scalar_one() == 0


def test_backup_succeeds_without_hard_link_support(db_backup_service, monkeypatch):
    def unsupported(*_args):
        raise PermissionError("hard links are not supported")

    monkeypatch.setattr("src.services.backup_creation_service.os.link", unsupported)
    backup_id = db_backup_service.create_backup("nolink")
    artifacts = list(Path(db_backup_service.backups_dir).glob("*.db"))
    assert [artifact.stem for artifact in artifacts] == [backup_id]


def test_in_process_upgrade_leaves_application_logging_alone(tmp_path):
    existing = logging.getLogger("promptvault.test.existing")
    handlers, level = list(logging.root.handlers), logging.root.level
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'upgrade.db'}")
    try:
        with engine.begin() as connection:
            cfg = Config("alembic.ini")
            cfg.attributes["connection"] = connection
            command.current(cfg)
    finally:
        engine.dispose()
    assert not existing.disabled
    assert (logging.root.handlers, logging.root.level) == (handlers, level)
