# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Authentication password router.

Split out from the original ``auth.py`` god-file. Contains the change-password
and password-reset endpoints.
"""

import hashlib
import logging

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Request,
    Response,
    status,
)
from sqlalchemy.orm import Session

from src.config.auth_config import (
    AuthConfig,
    password_reset_link_emails_enabled,
)
from src.db import session as db_session
from src.db.models.user import User
from src.db.session import get_db
from src.services.auth.auth_service import AuthService
from src.services.auth.password_reset_service import PasswordResetService
from src.services.exceptions import (
    AccountLockedError,
    InvalidCredentialsError,
    PasswordPolicyError,
    RateLimitExceededError,
    TokenAlreadyUsedError,
    TokenExpiredError,
    TokenNotFoundError,
    UserNotFoundError,
)
from src.services.logging_service import logging_service
from src.web.dependencies.auth import (
    get_auth_config,
    get_client_ip,
    get_current_active_user,
)
from src.web.middleware.rate_limit import (
    limiter,
    password_reset_limit,
)
from src.web.models.auth_requests import (
    ChangePasswordRequest,
    PasswordResetConfirmRequest,
    PasswordResetRequestRequest,
)
from src.web.models.auth_responses import (
    MessageResponse,
    PasswordResetRequestResponse,
)
from src.web.routers.auth_shared import get_auth_service, get_password_reset_service

# Configure logger
logger = logging.getLogger(__name__)

# Create router with tags and prefix (matches the original auth router).
router = APIRouter(
    prefix="/auth",
    tags=["Authentication"],
    responses={
        401: {"description": "Authentication failed - Invalid credentials or token"},
        403: {"description": "Access forbidden - Insufficient permissions"},
        429: {"description": "Rate limit exceeded - Too many requests"},
        500: {"description": "Internal server error"},
    },
)


def _mask_email(email: str) -> str:
    """Mask an email address for display ("alice@x.com" -> "a***@x.com").

    Computed only from the submitted address, so the password-reset response
    is identical whether or not an account exists.
    """
    local, separator, domain = email.partition("@")
    if separator and local and domain and "@" not in domain:
        return f"{local[0]}***@{domain}"
    return "***@***"


@router.post(
    "/change-password",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
    summary="Change user password",
    description="""
    Change authenticated user's password.

    This endpoint:
    - Validates current password
    - Validates new password against policy
    - Verifies new password is different from old
    - Hashes new password with Argon2id
    - Updates password in database
    - Maintains active sessions (no forced logout)

    Password Validation:
    - Current password must be correct
    - New password must meet security policy
    - New password must differ from old password
    - Password confirmation must match

    Security Notes:
    - Requires valid access token
    - Current password verification prevents unauthorized changes
    - Other sessions are revoked after a password change. Replacing a temporary
      password revokes every session.
    - Consider forcing re-login for maximum security
    - Failed password verification counts toward login lockout
    """,
    responses={
        200: {
            "description": "Password changed successfully",
            "model": MessageResponse,
        },
        400: {
            "description": "Password policy violation or passwords don't match",
        },
        401: {
            "description": "Invalid current password or expired token",
        },
        423: {"description": "Account locked"},
    },
)
def change_password(
    request_data: ChangePasswordRequest,
    current_user: User = Depends(get_current_active_user),
    auth_service: AuthService = Depends(get_auth_service),
) -> MessageResponse:
    """Change user password.

    Args:
        request_data: Password change request with old and new passwords
        current_user: Authenticated active user (injected)
        auth_service: Authentication service instance (injected)

    Returns:
        MessageResponse: Success message

    Raises:
        HTTPException: 400 if policy violation, 401 if incorrect old password
    """
    try:
        # Call authentication service to change password
        auth_service.change_password(
            user_id=current_user.id,
            old_password=request_data.old_password,
            new_password=request_data.new_password,
            current_family_id=getattr(current_user, "family_id", None),
        )

        logging_service.log_audit_event(
            action="account.password_changed",
            resource_type="user",
            resource_id=current_user.id,
            actor=current_user.id,
        )

        logger.info(
            f"Password changed successfully for user: {current_user.username} (ID: {current_user.id})"
        )

        return MessageResponse(
            message="Password changed successfully",
            detail="Your password has been updated.",
        )

    except (InvalidCredentialsError, AccountLockedError) as e:
        logging_service.log_audit_event(
            action="account.password_change_failed",
            resource_type="user",
            resource_id=current_user.id,
            status="failure",
        )
        raise HTTPException(
            status_code=(
                status.HTTP_423_LOCKED
                if isinstance(e, AccountLockedError)
                else status.HTTP_401_UNAUTHORIZED
            ),
            detail=e.user_message,
        ) from e

    except PasswordPolicyError as e:
        logger.warning(
            f"Password change failed - policy violation for user: {current_user.username}"
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=e.user_message,
        ) from e

    except Exception as e:
        logger.error("Unexpected error during password change (%s)", type(e).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An unexpected error occurred while changing password. Please try again.",
        ) from e


# ============================================================================
# Password Reset Endpoints (Public)
# ============================================================================


def _reset_source_key(request: Request) -> str:
    return f"reset-source:{request.client.host if request.client else 'unknown'}"


def _reset_address_key(request: Request) -> str:
    return request.state.password_reset_address_key


def _reset_request_data(
    request: Request, request_data: PasswordResetRequestRequest
) -> PasswordResetRequestRequest:
    address = request_data.email.casefold()
    request.state.password_reset_address_key = (
        "reset-address:" + hashlib.sha256(address.encode()).hexdigest()
    )
    return request_data


def _deliver_reset(email: str, ip_address: str, config: AuthConfig) -> None:
    try:
        with db_session.SessionLocal() as session:
            service = get_password_reset_service(session=session, config=config)
            service.request_password_reset(email=email, ip_address=ip_address)
    except UserNotFoundError, RateLimitExceededError:
        return
    except Exception as exc:
        logger.error("Password reset request failed (%s)", type(exc).__name__)


@router.post(
    "/password-reset/request",
    response_model=PasswordResetRequestResponse,
    status_code=status.HTTP_200_OK,
    summary="Request password reset",
    description=(
        "Request password recovery guidance. Self-service email reset links are "
        "disabled in this build, so every valid request gets administrator or "
        "operator recovery guidance. Requests are limited by source and address."
    ),
)
@limiter.limit(
    password_reset_limit,
    key_func=_reset_source_key,
    additional_key_funcs=(_reset_address_key,),
)
def request_password_reset(
    request: Request,
    background_tasks: BackgroundTasks,
    response: Response,
    request_data: PasswordResetRequestRequest = Depends(_reset_request_data),
    ip_address: str = Depends(get_client_ip),
    config: AuthConfig = Depends(get_auth_config),
) -> PasswordResetRequestResponse:
    """Acknowledge every valid request before looking up the account."""
    masked_email = _mask_email(request_data.email)
    logger.info("Password reset requested for %s", masked_email)
    if not (
        config.auth_enabled
        and config.password_reset_email_enabled
        and password_reset_link_emails_enabled()
    ):
        return PasswordResetRequestResponse(
            message=(
                "Email recovery is disabled for this instance. "
                "Contact your administrator or support team to recover your account."
            ),
            email=masked_email,
        )

    background_tasks.add_task(_deliver_reset, request_data.email, ip_address, config)
    return PasswordResetRequestResponse(
        message="If an account exists with this email, a password reset link has been sent.",
        email=masked_email,
    )


@router.post(
    "/password-reset/confirm",
    response_model=MessageResponse,
    status_code=status.HTTP_200_OK,
    summary="Confirm password reset with token",
    description="""
    Reset password using token from email.

    This endpoint:
    - Validates reset token format
    - Verifies token exists in database
    - Checks token not expired (1 hour)
    - Checks token not already used
    - Validates new password against policy
    - Hashes new password with Argon2id
    - Updates user password
    - Marks token as used
    - Logs password reset event

    Token Validation:
    - Token must exist in database (hashed lookup)
    - Token must not be expired (1 hour lifetime)
    - Token must not be already used (single-use)
    - User account must exist and be active

    Password Validation:
    - Must meet password policy requirements
    - Must be different from old password
    - Confirmation must match

    Security Notes:
    - Token is hashed before database lookup (SHA-256)
    - Single-use enforcement prevents replay attacks
    - Time-limited tokens prevent long-term abuse
    - All active sessions are revoked
    - Password reset does not verify old password (by design)
    """,
    responses={
        200: {
            "description": "Password reset successful",
            "model": MessageResponse,
        },
        400: {
            "description": "Password policy violation",
        },
        401: {
            "description": "Invalid, expired, or already used token",
        },
    },
)
def confirm_password_reset(
    request_data: PasswordResetConfirmRequest,
    password_reset_service: PasswordResetService = Depends(get_password_reset_service),
    session: Session = Depends(get_db),
) -> MessageResponse:
    """Confirm password reset with token.

    Args:
        request_data: Reset token and new password
        password_reset_service: Password reset service instance (injected)
        session: Database session (injected)

    Returns:
        MessageResponse: Success message

    Raises:
        HTTPException: 400 if policy violation, 401 if invalid/expired token
    """
    try:
        # Reset password using token
        password_reset_service.reset_password(
            token=request_data.token,
            new_password=request_data.new_password,
        )

        # Commit the session to persist password and token changes
        session.commit()

        logger.info("Password reset successfully completed using token")

        return MessageResponse(
            message="Password reset successful",
            detail="Your password has been updated. You can now login with your new password.",
        )

    except (TokenExpiredError, TokenAlreadyUsedError, TokenNotFoundError) as e:
        logger.warning(f"Password reset failed - invalid token: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=e.user_message,
        ) from e

    except PasswordPolicyError as e:
        logger.warning("Password reset failed - policy violation")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=e.user_message,
        ) from e

    except UserNotFoundError as e:
        logger.error("Password reset failed - user not found (orphaned token)")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid password reset token. Please request a new one.",
        ) from e

    except Exception as e:
        logger.error("Unexpected error during password reset (%s)", type(e).__name__)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An unexpected error occurred during password reset. Please try again.",
        ) from e
