# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Seed the isolated E2E database with synthetic browser-test data."""

import hashlib
import os
from datetime import UTC, datetime, timedelta

from src.config.auth_config import auth_settings
from src.db.models.user import User
from src.db.repositories.password_reset_token_repository import (
    PasswordResetTokenRepository,
)
from src.db.repositories.user_repository import UserRepository
from src.db.session import SessionLocal
from src.services.auth.password_reset_service import PasswordResetService
from src.services.auth.password_service import PasswordService
from src.services.prompt_data_service_db import PromptDataService

with SessionLocal() as session:
    admin = User(
        username=os.environ["TEST_ADMIN_USERNAME"],
        email="e2e@example.invalid",
        password_hash=PasswordService(auth_settings).hash_password(
            os.environ["TEST_ADMIN_PASSWORD"]
        ),
        role="admin",
        is_active=True,
    )
    password_service = PasswordService(auth_settings)
    recovering = User(
        username="e2e_password_recovery",
        email="e2e-recovery@example.invalid",
        password_hash=password_service.hash_password("E2e-Initial-Password123!"),
        role="viewer",
        is_active=True,
    )
    email_recovery = User(
        username="e2e_email_recovery",
        email="e2e-email-recovery@example.invalid",
        password_hash=password_service.hash_password("E2e-Initial-Password123!"),
        role="viewer",
        is_active=True,
    )
    session.add_all((admin, recovering, email_recovery))
    session.flush()
    PasswordResetService(
        auth_settings,
        password_service,
        PasswordResetTokenRepository(session),
        UserRepository(session),
    ).reset_locally(recovering.id, "E2e-Temporary-Password123!", temporary=True)
    PasswordResetTokenRepository(session).create_token(
        user_id=email_recovery.id,
        token=hashlib.sha256(b"synthetic-e2e-recovery-link").hexdigest(),
        expires_at=datetime.now(UTC) + timedelta(hours=1),
    )
    session.commit()
    admin_id = admin.id

service = PromptDataService()
prompt = {
    "title": "E2E synthetic prompt",
    "prompt": "Initial content for browser tests.",
    "category": "E2E synthetic category",
    "tags": ["e2e-synthetic"],
}
prompt_id = service.add_new_prompt(prompt, user_id=admin_id)
prompt["prompt"] = "Updated content for browser tests."
if not service.update_prompt(prompt_id, prompt, commit_message="Second version"):
    raise RuntimeError("Failed to create the second synthetic prompt version")
