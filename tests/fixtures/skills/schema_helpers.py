# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Schema helpers for tests that need the database as it was before skills."""

import sqlalchemy as sa

FEATURE_TABLES = {"skill_packages", "skill_files"}
SKILL_VERSION_TABLES = {"skill_versions", "skill_version_files"}


def pre_feature_metadata() -> sa.MetaData:
    """Copy of the ORM metadata without this feature's tables and column.

    alembic/env.py cannot replay the whole chain on SQLite (an older migration
    uses PostgreSQL-only DDL), so the pre-feature schema is built from a copy
    of the ORM metadata with the feature's objects removed.
    """
    copy = pre_trash_metadata()
    for name in FEATURE_TABLES | SKILL_VERSION_TABLES:
        if name in copy.tables:
            copy.remove(copy.tables[name])
    prompts = copy.tables["prompts"]
    for constraint in list(prompts.constraints):
        if getattr(constraint, "name", None) == "ck_prompts_item_type":
            prompts.constraints.discard(constraint)
    for index in list(prompts.indexes):
        if index.name == "idx_prompts_item_type":
            prompts.indexes.discard(index)
    prompts._columns.remove(prompts.c.item_type)
    return copy


def pre_trash_metadata() -> sa.MetaData:
    """Build the portable schema at the revision before Trash."""
    import src.db.models  # noqa: F401 -- populate Base.metadata
    from src.db.base import Base

    copy = sa.MetaData()
    for table in Base.metadata.sorted_tables:
        if table.name in {"trash_operations", "trash_audit_events"}:
            continue
        table.to_metadata(copy)
    users = copy.tables["users"]
    users._columns.remove(users.c.must_change_password)
    users._columns.remove(users.c.totp_reset_at)
    prompts = copy.tables["prompts"]
    for index in list(prompts.indexes):
        if index.name == "idx_prompts_trash_purge":
            prompts.indexes.discard(index)
    for fk in list(prompts.foreign_key_constraints):
        if fk.name == "fk_prompts_trash_operation_id":
            prompts.constraints.discard(fk)
            prompts.foreign_keys.difference_update(fk.elements)
    for name in ("trashed_at", "trash_operation_id"):
        if name in prompts.c:
            prompts._columns.remove(prompts.c[name])
    return copy
