# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Persist endpoint observability counters and collection metadata."""

import sqlalchemy as sa

from alembic import op

revision = "57a329b71e60"
down_revision = "8c4ed2ab920f"
branch_labels = None
depends_on = None


def endpoint_key():
    return (
        sa.Column("minute", sa.BigInteger(), primary_key=True),
        sa.Column("method", sa.String(16), primary_key=True),
        sa.Column("route", sa.String(512), primary_key=True),
    )


def upgrade() -> None:
    # Metadata-created databases can be stamped to an older revision during
    # a legacy restore. Preserve any metrics tables that already exist.
    op.create_table(
        "endpoint_minutes",
        *endpoint_key(),
        sa.Column("total", sa.BigInteger(), nullable=False),
        sa.Column("client_errors", sa.BigInteger(), nullable=False),
        sa.Column("server_errors", sa.BigInteger(), nullable=False),
        if_not_exists=True,
    )
    op.create_table(
        "endpoint_histograms",
        *endpoint_key(),
        sa.Column("bucket", sa.Integer(), primary_key=True),
        sa.Column("count", sa.BigInteger(), nullable=False),
        if_not_exists=True,
    )
    op.create_table(
        "endpoint_collection",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("activation", sa.BigInteger(), nullable=False),
        sa.Column("gap", sa.BigInteger()),
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_table("endpoint_collection")
    op.drop_table("endpoint_histograms")
    op.drop_table("endpoint_minutes")
