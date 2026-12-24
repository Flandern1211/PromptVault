# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Target-account recovery shared by administrators and server operators."""

import logging
import smtplib
from datetime import UTC, datetime
from email.headerregistry import Address
from email.message import EmailMessage

from sqlalchemy.orm import Session

from src.config.auth_config import AuthConfig
from src.db.models.user import User
from src.db.repositories.session_repository import SessionRepository
from src.db.repositories.totp_repository import TotpRepository
from src.db.repositories.user_repository import DEFAULT_USER_EMAIL
from src.services.auth.account_email import send_account_email

logger = logging.getLogger(__name__)


def reset_account_totp(session: Session, target: User) -> int:
    """Remove all second-factor state and revoke sessions in the caller's transaction.

    The caller holds the account recovery write lock and has refreshed the target.
    """
    totp = TotpRepository(session)
    totp.delete_credential(target.id)
    totp.delete_all_recovery_codes(target.id)
    totp.delete_user_login_challenges(target.id)
    target.totp_enabled = False
    target.totp_reset_at = datetime.now(UTC)
    return SessionRepository(session).revoke_all_user_sessions(target.id)


def notify_totp_reset(config: AuthConfig, verified_email: str | None) -> bool:
    """Attempt a post-commit notice to the account's existing verified email."""
    if not config.password_reset_email_enabled or verified_email in (
        None,
        DEFAULT_USER_EMAIL,
    ):
        return False

    try:
        message = EmailMessage()
        message["Subject"] = "Your PromptVault two-factor authentication was reset"
        message["From"] = Address(
            display_name=config.email_from_name,
            addr_spec=config.email_from_address,
        )
        message["To"] = Address(addr_spec=verified_email)
        message.set_content(
            "Two-factor authentication on your PromptVault account was reset. "
            "Your previous sign-ins and recovery codes are no longer valid. "
            "If your role requires two-factor authentication, set it up when "
            "you next sign in. Contact your administrator if you did not expect "
            "this change."
        )
        send_account_email(config, message)
        return True
    except (OSError, ValueError, smtplib.SMTPException) as exc:
        logger.warning("2FA reset email delivery failed (%s)", type(exc).__name__)
        return False
