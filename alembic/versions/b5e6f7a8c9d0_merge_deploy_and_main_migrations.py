# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Merge the production skill-version and main username-uniqueness migrations.

The deploy/production line adds skill version history at ``a4c1e7d2b9f0`` while
main adds case-insensitive username uniqueness at ``a839e7bb46ac``. The changes
are independent, so this revision joins both branches without replaying or
removing either migration.

Revision ID: b5e6f7a8c9d0
Revises: a4c1e7d2b9f0, a839e7bb46ac
Create Date: 2026-12-25

"""

from typing import Sequence, Union

revision: str = "b5e6f7a8c9d0"
down_revision: Union[str, Sequence[str], None] = ("a4c1e7d2b9f0", "a839e7bb46ac")
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Join the two migration branches; no schema changes are required."""


def downgrade() -> None:
    """Remove the merge point; branch migrations remain available to Alembic."""
