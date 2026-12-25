# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Interactive server-operator account recovery."""

import argparse
import getpass
import os
import sys
import warnings
from pathlib import Path

from src.config.auth_config import auth_settings
from src.db.repositories.password_reset_token_repository import (
    PasswordResetTokenRepository,
)
from src.db.repositories.user_repository import UserRepository
from src.db.session import SessionLocal
from src.services.auth.password_reset_service import PasswordResetService
from src.services.auth.password_service import PasswordService
from src.services.auth.totp_recovery_service import (
    notify_totp_reset,
    reset_account_totp,
)
from src.services.exceptions import PasswordPolicyError
from src.services.logging_service import logging_service


def operator_uid() -> int:
    """Return the POSIX operator uid, or -1 where the platform has none."""
    getuid = getattr(os, "getuid", None)
    return getuid() if getuid is not None else -1


def reset_password(args: argparse.Namespace) -> int:
    with SessionLocal() as session:
        users = UserRepository(session)
        user = users.get_by_username(args.username)
        if user is None:
            print("Account not found.", file=sys.stderr)
            return 1
        user_id = user.id
        # Release the read transaction while the operator enters the password.
        session.rollback()
        with warnings.catch_warnings():
            warnings.simplefilter("error", getpass.GetPassWarning)
            password = getpass.getpass("New password: ")
            if password != getpass.getpass("Confirm new password: "):
                print("Passwords do not match.", file=sys.stderr)
                return 1

        service = PasswordResetService(
            config=auth_settings,
            password_service=PasswordService(auth_settings),
            token_repository=PasswordResetTokenRepository(session),
            user_repository=users,
        )
        service.reset_locally(user_id, password, temporary=not args.permanent)
        session.commit()

    logging_service.log_audit_event(
        action="account.operator_password_reset",
        resource_type="user",
        resource_id=user_id,
        operator_uid=operator_uid(),
        temporary=not args.permanent,
    )
    print("Password reset. Existing sessions and reset links were revoked.")
    return 0


def reset_totp(args: argparse.Namespace) -> int:
    with SessionLocal() as session:
        users = UserRepository(session)
        target = users.get_by_username(args.username)
        if target is None:
            print("Account not found.", file=sys.stderr)
            return 1
        user_id = target.id
        users.lock_for_account_recovery(user_id)
        session.refresh(target)
        if target.username != args.username:
            print("Account not found.", file=sys.stderr)
            return 1
        verified_email = target.email if target.email_verified else None
        revoked_count = reset_account_totp(session, target)
        session.commit()
        logging_service.log_audit_event(
            action="2fa.operator_reset",
            resource_type="user",
            resource_id=user_id,
            operator_uid=operator_uid(),
            sessions_revoked=revoked_count,
        )
        notified = notify_totp_reset(auth_settings, verified_email)

    print("Two-factor authentication reset. Existing sessions and codes were revoked.")
    print(
        "If the account's role requires 2FA, it must be set up again at next sign-in."
    )
    if not notified:
        print("Notify the account owner through an existing trusted channel.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    password = commands.add_parser(
        "reset-password", help="Reset an existing account's password"
    )
    password.add_argument("username")
    password.add_argument(
        "--permanent",
        action="store_true",
        help="Use only when recovering your own account",
    )
    password.set_defaults(handler=reset_password)
    totp = commands.add_parser(
        "reset-2fa", help="Reset an existing account's two-factor authentication"
    )
    totp.add_argument("username")
    totp.set_defaults(handler=reset_totp)
    args = parser.parse_args()
    data_dir = Path(os.environ.get("PROMPTVAULT_DATA_DIR", "data"))
    logging_service.configure_logging(log_dir=str(data_dir / "logs"))
    try:
        return args.handler(args)
    except PasswordPolicyError as exc:
        print(exc.user_message, file=sys.stderr)
    except getpass.GetPassWarning:
        print("A terminal with hidden input is required.", file=sys.stderr)
    except EOFError, KeyboardInterrupt:
        print("Recovery cancelled.", file=sys.stderr)
    except Exception as exc:
        print(f"Account recovery failed ({type(exc).__name__}).", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
