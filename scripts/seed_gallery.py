# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Seed the disposable gallery database with its administrator account.

Everything else the screenshots show (prompts, categories, a skill, a backup,
other users) is created through the public API by ``capture_gallery.mjs``, so
the gallery exercises the same paths a real user would.
"""

import os

from src.config.auth_config import auth_settings
from src.db.models.user import User
from src.db.session import SessionLocal
from src.services.auth.password_service import PasswordService

with SessionLocal() as session:
    session.add(
        User(
            username=os.environ["GALLERY_ADMIN_USERNAME"],
            email="alice@example.com",
            password_hash=PasswordService(auth_settings).hash_password(
                os.environ["GALLERY_ADMIN_PASSWORD"]
            ),
            role="admin",
            is_active=True,
        )
    )
    session.commit()
