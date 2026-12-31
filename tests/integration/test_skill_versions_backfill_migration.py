# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Data migration f2a3b4c5d6e7: backfill version 1 for pre-versioning skills.

Builds a production-shaped database with ``Base.metadata.create_all`` (the
current schema), stamps it at the previous head, seeds legacy skills, then
runs ``upgrade`` to the new head and asserts:

- a skill with no history gets exactly one version 1 with complete files and
  package metadata;
- a skill that already had a version is left untouched;
- a skill missing its ``skill_packages`` row is backfilled with safe defaults;
- re-running the migration does not duplicate rows.

Runs on SQLite always and on PostgreSQL when ``TEST_DATABASE_URL`` (or
``DATABASE_URL``) points at one.
"""

import json
import os
import tempfile
import uuid
from datetime import UTC, datetime

import pytest
import sqlalchemy as sa
from alembic.config import Config
from sqlalchemy.orm import Session

from alembic import command

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PG_URL = os.environ.get("TEST_DATABASE_URL") or os.environ.get("DATABASE_URL", "")
PG_AVAILABLE = PG_URL.startswith("postgresql")
REV_MERGED_HEAD = "b5e6f7a8c9d0"
REV_BACKFILL = "f2a3b4c5d6e7"

_USER_ID = "11111111-1111-1111-1111-111111111111"
_SKILL_MD = b"""---
name: legacy-skill
description: A legacy skill.
metadata:
  version: 1.2.3
---
# Legacy skill
Old instructions.
"""


def _alembic_config(db_url: str) -> Config:
    cfg = Config(os.path.join(REPO_ROOT, "alembic.ini"))
    cfg.set_main_option("script_location", os.path.join(REPO_ROOT, "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    return cfg


def _scalar(engine, sql: str, **params):
    with engine.connect() as conn:
        return conn.execute(sa.text(sql), params).scalar()


def _json_list(value) -> list:
    if value is None:
        return []
    if isinstance(value, list):
        return value
    return json.loads(value)


def _seed(engine) -> dict[str, int]:
    """Insert one user and three skills straight through the ORM models."""
    from src.db.models import (
        Prompt,
        SkillFile,
        SkillPackage,
        SkillVersion,
        SkillVersionFile,
    )

    now = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "INSERT INTO users (id, username, email, password_hash, role) "
                "VALUES (:id, 'legacy-owner', 'legacy@example.com', 'x', 'user')"
            ),
            {"id": _USER_ID},
        )

    skill_md = _SKILL_MD
    extra = b"print('hi')\n"

    def make_skill(session: Session, title: str, identifier: str, *, package: bool):
        prompt = Prompt(
            title=title,
            prompt="# Legacy skill\nOld instructions.\n",
            note="legacy note",
            favorite=True,
            item_type="skill",
            user_id=_USER_ID,
            legacy_public=False,
            created_at=now,
            updated_at=now,
        )
        session.add(prompt)
        session.flush()
        if package:
            session.add(
                SkillPackage(
                    prompt_id=prompt.id,
                    skill_identifier=identifier,
                    description="A legacy skill.",
                    total_bytes=len(skill_md) + len(extra),
                    file_count=2,
                    format_warnings=["NO_WRAPPING_FOLDER"],
                    source_archive_name=f"{identifier}.zip",
                    files_updated_at=now,
                )
            )
            for path, content in (("SKILL.md", skill_md), ("scripts/run.py", extra)):
                session.add(
                    SkillFile(
                        prompt_id=prompt.id,
                        path=path,
                        path_folded=path.casefold(),
                        size=len(content),
                        sha256=uuid.uuid5(uuid.NAMESPACE_OID, path + title).hex,
                        is_text=True,
                        content=content,
                    )
                )
        return prompt.id

    with Session(engine) as session:
        backfilled_id = make_skill(
            session, "Backfilled skill", "backfilled", package=True
        )
        existing_id = make_skill(session, "Versioned skill", "versioned", package=True)
        no_package_id = make_skill(
            session, "No package skill", "no-package", package=False
        )

        # The "existing" skill already has version 1 with a distinct message; the
        # migration must not touch it.
        version = SkillVersion(
            prompt_id=existing_id,
            version_number=1,
            version_id=str(uuid.uuid4()),
            parent_version_number=None,
            semantic_version="9.9.9",
            title="Versioned skill",
            description="Old description",
            skill_identifier="versioned",
            category_id=None,
            note="",
            tags=[],
            favorite=False,
            file_count=1,
            total_bytes=5,
            format_warnings=[],
            source_archive_name="versioned.zip",
            files_updated_at=now,
            prompt="old body",
            author="legacy",
            message="Import",
            created_at=now,
        )
        session.add(version)
        session.flush()
        session.add(
            SkillVersionFile(
                version_id=version.id,
                path="SKILL.md",
                path_folded="skill.md",
                size=len(skill_md),
                sha256=uuid.uuid4().hex,
                is_text=True,
                content=skill_md,
            )
        )
        session.commit()

    return {
        "backfilled": backfilled_id,
        "existing": existing_id,
        "no_package": no_package_id,
    }


def _run_body(cfg: Config, db_url: str) -> None:
    from src.db.base import Base

    engine = sa.create_engine(db_url)
    try:
        Base.metadata.create_all(bind=engine)
        command.stamp(cfg, REV_MERGED_HEAD)
        ids = _seed(engine)

        command.upgrade(cfg, REV_BACKFILL)

        # --- backfilled skill -------------------------------------------
        backfilled_v1 = _scalar(
            engine,
            "SELECT version_number FROM skill_versions WHERE prompt_id = :p",
            p=ids["backfilled"],
        )
        assert backfilled_v1 == 1
        assert (
            _scalar(
                engine,
                "SELECT COUNT(*) FROM skill_versions WHERE prompt_id = :p",
                p=ids["backfilled"],
            )
            == 1
        )
        with engine.connect() as conn:
            row = (
                conn.execute(
                    sa.text(
                        "SELECT version_id, semantic_version, title, description, "
                        "skill_identifier, note, favorite, file_count, total_bytes, "
                        "format_warnings, source_archive_name, prompt, author, message "
                        "FROM skill_versions WHERE prompt_id = :p"
                    ),
                    {"p": ids["backfilled"]},
                )
                .mappings()
                .one()
            )
        assert row["semantic_version"] == "1.2.3"
        assert row["title"] == "Backfilled skill"
        assert row["description"] == "A legacy skill."
        assert row["skill_identifier"] == "backfilled"
        assert row["note"] == "legacy note"
        assert bool(row["favorite"]) is True
        assert row["file_count"] == 2
        assert row["total_bytes"] == len(_SKILL_MD) + len(b"print('hi')\n")
        assert _json_list(row["format_warnings"]) == ["NO_WRAPPING_FOLDER"]
        assert row["source_archive_name"] == "backfilled.zip"
        assert row["prompt"] == "# Legacy skill\nOld instructions.\n"
        assert row["author"] == "legacy-owner"
        assert row["message"] == "Initial version (backfill)"

        with engine.connect() as conn:
            files = (
                conn.execute(
                    sa.text(
                        "SELECT f.path, f.size, f.is_text, f.content, f.path_folded "
                        "FROM skill_version_files f JOIN skill_versions v "
                        "ON f.version_id = v.id WHERE v.prompt_id = :p"
                    ),
                    {"p": ids["backfilled"]},
                )
                .mappings()
                .all()
            )
        by_path = {f["path"]: f for f in files}
        assert set(by_path) == {"SKILL.md", "scripts/run.py"}
        assert bytes(by_path["SKILL.md"]["content"]) == _SKILL_MD
        assert bytes(by_path["scripts/run.py"]["content"]) == b"print('hi')\n"
        assert by_path["scripts/run.py"]["path_folded"] == "scripts/run.py"
        assert bool(by_path["SKILL.md"]["is_text"]) is True

        # --- existing skill is untouched --------------------------------
        with engine.connect() as conn:
            existing = (
                conn.execute(
                    sa.text(
                        "SELECT version_number, semantic_version, message, author "
                        "FROM skill_versions WHERE prompt_id = :p"
                    ),
                    {"p": ids["existing"]},
                )
                .mappings()
                .all()
            )
        assert len(existing) == 1
        assert existing[0]["version_number"] == 1
        assert existing[0]["semantic_version"] == "9.9.9"
        assert existing[0]["message"] == "Import"
        assert existing[0]["author"] == "legacy"

        # --- skill without a package still gets a version ---------------
        assert (
            _scalar(
                engine,
                "SELECT skill_identifier FROM skill_versions WHERE prompt_id = :p",
                p=ids["no_package"],
            )
            == "skill"
        )
        assert (
            _scalar(
                engine,
                "SELECT semantic_version FROM skill_versions WHERE prompt_id = :p",
                p=ids["no_package"],
            )
            is None
        )

        # --- re-running is idempotent -----------------------------------
        command.stamp(cfg, REV_MERGED_HEAD)
        command.upgrade(cfg, REV_BACKFILL)
        assert (
            _scalar(
                engine,
                "SELECT COUNT(*) FROM skill_versions WHERE prompt_id = :p",
                p=ids["backfilled"],
            )
            == 1
        )
        assert (
            _scalar(
                engine,
                "SELECT COUNT(*) FROM skill_versions WHERE prompt_id = :p",
                p=ids["existing"],
            )
            == 1
        )
    finally:
        engine.dispose()


def _run(db_url: str) -> None:
    from src.db.config import db_settings

    cfg = _alembic_config(db_url)
    original = db_settings.DATABASE_URL
    db_settings.DATABASE_URL = db_url
    try:
        _run_body(cfg, db_url)
    finally:
        db_settings.DATABASE_URL = original


def test_backfill_skill_versions_migration_sqlite():
    """Backfill, preserve existing history and stay idempotent on SQLite."""
    with tempfile.TemporaryDirectory() as tmp_dir:
        _run(f"sqlite:///{os.path.join(tmp_dir, 'backfill_migration.db')}")


@pytest.mark.skipif(not PG_AVAILABLE, reason="no PostgreSQL URL configured")
def test_backfill_skill_versions_migration_postgres():
    """Same checks against a throwaway PostgreSQL database."""
    from src.db.base import Base

    try:
        _run(PG_URL)
    finally:
        engine = sa.create_engine(PG_URL)
        try:
            Base.metadata.drop_all(bind=engine)
            with engine.begin() as conn:
                conn.execute(sa.text("DROP TABLE IF EXISTS alembic_version"))
        finally:
            engine.dispose()
