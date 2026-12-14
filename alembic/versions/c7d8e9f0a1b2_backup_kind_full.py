# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Record scheduled backups as full backups.

Scheduled backups stored the schedule frequency (daily, weekly, monthly) in
``backups.backup_kind``, which only ever holds ``full`` or ``incremental``.
Every backup is a full dump, so those rows become ``full``.
"""

import sqlalchemy as sa

from alembic import op

revision = "c7d8e9f0a1b2"
down_revision = "bd44adabda3e"
branch_labels = None
depends_on = None

_FREQUENCIES = ("daily", "weekly", "monthly")


def upgrade() -> None:
    backups = sa.table("backups", sa.column("backup_kind", sa.String))
    op.execute(
        backups.update()
        .where(backups.c.backup_kind.in_(_FREQUENCIES))
        .values(backup_kind="full")
    )


def downgrade() -> None:
    # The original frequency cannot be recovered, and a full kind is valid.
    pass
