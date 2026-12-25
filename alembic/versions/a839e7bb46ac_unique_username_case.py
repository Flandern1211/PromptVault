# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Enforce case-insensitive username uniqueness."""

import sqlalchemy as sa

from alembic import op

revision = "a839e7bb46ac"
down_revision = "57a329b71e60"
branch_labels = None
depends_on = None

INDEX_NAME = "uq_users_username_lower"


def upgrade() -> None:
    connection = op.get_bind()
    if connection.dialect.name == "postgresql":
        connection.execute(sa.text("LOCK TABLE users IN SHARE MODE"))

    conflicts = (
        connection.execute(
            sa.text(
                "SELECT username FROM users "
                "WHERE lower(username) IN ("
                "SELECT lower(username) FROM users "
                "GROUP BY lower(username) HAVING count(*) > 1"
                ") ORDER BY lower(username), username"
            )
        )
        .scalars()
        .all()
    )
    if conflicts:
        names = ", ".join(repr(name) for name in conflicts)
        raise RuntimeError(
            f"Case-insensitive username conflicts: {names}. "
            "Rename or remove the conflicting accounts, then retry the upgrade."
        )

    op.create_index(
        INDEX_NAME,
        "users",
        [sa.text("lower(username)")],
        unique=True,
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_index(INDEX_NAME, table_name="users")
