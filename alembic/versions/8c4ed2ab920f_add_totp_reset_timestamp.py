# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Store the latest assisted 2FA reset to keep legacy access tokens revoked."""

import sqlalchemy as sa

from alembic import op

revision = "8c4ed2ab920f"
down_revision = "d9ac708d0b32"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users", sa.Column("totp_reset_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("users", "totp_reset_at")
