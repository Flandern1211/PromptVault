# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""SMTP transport for account recovery emails."""

import smtplib
import ssl
from email.message import EmailMessage

from src.config.auth_config import AuthConfig


def send_account_email(config: AuthConfig, message: EmailMessage) -> None:
    """Deliver one message using the configured account-recovery SMTP relay."""
    context = ssl.create_default_context()
    host, port = config.smtp_host, config.smtp_port
    if config.smtp_use_tls:
        connection = smtplib.SMTP(host, port, timeout=5)
    else:
        connection = smtplib.SMTP_SSL(host, port, timeout=5, context=context)
    try:
        if config.smtp_use_tls:
            connection.starttls(context=context)
        if config.smtp_username:
            connection.login(
                config.smtp_username,
                config.smtp_password.get_secret_value(),
            )
        connection.send_message(message)
    finally:
        connection.close()
