# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Authentication profile router.

Split out from the original ``auth.py`` god-file. Contains the profile-update
and account-statistics endpoints. Route paths, methods, status codes, tags, and
behavior are unchanged.
"""

import logging

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from src.config.auth_config import AuthConfig
from src.db.models.user import User
from src.db.repositories.session_repository import SessionRepository
from src.db.repositories.user_repository import DEFAULT_USER_EMAIL, UserRepository
from src.db.session import get_db
from src.services.auth.auth_service import AuthService
from src.services.auth.lockout_service import LockoutService
from src.services.auth.password_service import PasswordService
from src.services.exceptions import (
    AccountLockedError,
    EmailAlreadyExistsError,
    InvalidCredentialsError,
    TotpReauthFailedError,
    UserNotFoundError,
)
from src.services.logging_service import logging_service
from src.web.dependencies.auth import get_auth_config, get_current_active_user
from src.web.middleware.rate_limit import expensive_limit, limiter
from src.web.models.auth_requests import DeleteAccountRequest, UpdateProfileRequest
from src.web.models.auth_responses import (
    UserResponse,
    UserStatsResponse,
)
from src.web.routers.auth_shared import get_auth_service, get_totp_service
from src.web.utils.theme import apply_theme_cookie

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


@router.patch(
    "/me",
    response_model=UserResponse,
    status_code=status.HTTP_200_OK,
    summary="Update user profile",
    description="""
    Update authenticated user's profile information.

    This endpoint:
    - Updates display name (1-200 characters)
    - Updates email address (must be unique)
    - Updates the theme preference (system, light or dark)
    - Validates at least one field is provided
    - Resets email verification if email changes
    - Prevents duplicate emails

    Profile Fields:
    - display_name: User's full name or display name
    - email: Email address (must be unique across all users)
    - theme: Appearance preference

    Security Notes:
    - Requires valid access token
    - Email must be unique (cannot be taken by another user)
    - Email verification is reset when email is changed
    - Consider requiring email re-verification after email change
    - User can only update their own profile
    """,
    responses={
        200: {
            "description": "Profile updated successfully",
            "model": UserResponse,
        },
        400: {
            "description": "Validation error (invalid email or no fields provided)",
        },
        401: {
            "description": "Invalid or expired access token",
        },
        409: {
            "description": "Email already in use by another user",
        },
    },
)
def update_profile(
    request_data: UpdateProfileRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_active_user),
    auth_service: AuthService = Depends(get_auth_service),
) -> UserResponse:
    """Update user profile.

    Args:
        request_data: Profile update request (display_name, email, theme)
        current_user: Authenticated active user (injected)
        auth_service: Authentication service instance (injected)

    Returns:
        UserResponse: Updated user profile

    Raises:
        HTTPException: 409 if email already in use, 400 for validation errors
    """
    try:
        updated_user = auth_service.update_user_profile(
            user_id=current_user.id,
            display_name=request_data.display_name,
            email=request_data.email,
            theme=request_data.theme,
        )

        logger.info(
            f"Profile updated for user: {current_user.username} (ID: {current_user.id})"
        )

        # Keep the theme cookie in sync so the next page renders the saved
        # preference before first paint, including after logout.
        apply_theme_cookie(response, updated_user.theme, request)

        return UserResponse.model_validate(updated_user)

    except EmailAlreadyExistsError as e:
        logger.warning(
            f"Profile update failed - email already exists: {request_data.email}"
        )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=e.user_message,
        ) from e

    except UserNotFoundError as e:
        logger.error(f"Profile update failed - user not found: {current_user.id}")
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=e.user_message,
        ) from e

    except Exception as e:
        logger.error(f"Unexpected error during profile update: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An unexpected error occurred while updating profile. Please try again.",
        ) from e


@router.get(
    "/me/stats",
    response_model=UserStatsResponse,
    status_code=status.HTTP_200_OK,
    summary="Get account statistics",
    description="""
    Get detailed statistics for authenticated user's account.

    This endpoint returns comprehensive account information including:

    Account Information:
    - Account creation date and age (in days)
    - Last login timestamp and days since
    - Password change history

    Session Information:
    - Number of currently active sessions
    - Total number of sessions (including revoked)
    - Helps identify suspicious activity

    Security Status:
    - Account lockout status
    - Failed login attempts counter
    - Lockout expiration time (if locked)

    Use Cases:
    - Users monitor account security
    - Identify unauthorized sessions
    - Track login activity
    - Security audit trail viewing

    Security Notes:
    - Requires valid access token
    - User can only view their own statistics
    - Helps detect compromised accounts
    - Useful for security-conscious users
    """,
    responses={
        200: {
            "description": "Statistics retrieved successfully",
            "model": UserStatsResponse,
        },
        401: {
            "description": "Invalid or expired access token",
        },
    },
)
def get_user_stats(
    current_user: User = Depends(get_current_active_user),
    auth_service: AuthService = Depends(get_auth_service),
) -> UserStatsResponse:
    """Get account statistics for current user.

    Args:
        current_user: Authenticated active user (injected)
        auth_service: Authentication service instance (injected)

    Returns:
        UserStatsResponse: Detailed account statistics

    Raises:
        HTTPException: 500 if unexpected error occurs
    """
    try:
        stats = auth_service.get_user_stats(user_id=current_user.id)

        logger.info(f"Stats retrieved for user: {current_user.username}")

        return UserStatsResponse(**stats)

    except UserNotFoundError as e:
        logger.error(f"Stats retrieval failed - user not found: {current_user.id}")
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=e.user_message,
        ) from e

    except Exception as e:
        logger.error(f"Error retrieving user stats: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An unexpected error occurred while retrieving statistics. Please try again.",
        ) from e


@router.delete(
    "/me",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete own account",
    description="""
    Permanently delete the authenticated user's own account (REQ-AUTH-009).

    - Re-authenticates with the current password, plus a current TOTP or
      recovery code when 2FA is enabled
    - Revokes all of the user's sessions
    - Removes grants naming the user as grantee
    - Prompts the user owned remain, ownerless, and stay manageable by admins
    - Refused (409) when the caller is the last active admin
    """,
    responses={
        204: {"description": "Account deleted"},
        400: {"description": "The system account cannot be deleted"},
        401: {"description": "Incorrect password or authentication code"},
        409: {"description": "Caller is the last active admin"},
    },
)
@limiter.limit(expensive_limit)
def delete_own_account(
    request: Request,
    response: Response,
    request_data: DeleteAccountRequest,
    current_user: User = Depends(get_current_active_user),
    config: AuthConfig = Depends(get_auth_config),
    session: Session = Depends(get_db),
) -> None:
    """Delete the current user's account after re-authentication."""
    user_id = current_user.id
    username = current_user.username

    def _audit_failure() -> None:
        logging_service.log_audit_event(
            action="account.self_delete_failed",
            resource_type="user",
            resource_id=user_id,
            status="failure",
        )

    if current_user.email == DEFAULT_USER_EMAIL:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot delete the system account",
        )

    try:
        if current_user.totp_enabled:
            # Built only for 2FA users: it needs TOTP_ENCRYPTION_KEY, which
            # deployments without 2FA may not configure.
            get_totp_service(session, config).reauthenticate(
                current_user, request_data.password, request_data.code
            )
        else:
            LockoutService(
                session, config, PasswordService(config), UserRepository(session)
            ).verify_login_password(current_user, request_data.password)
    except (TotpReauthFailedError, InvalidCredentialsError) as e:
        session.rollback()
        _audit_failure()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail=e.user_message
        ) from e
    except AccountLockedError as e:
        session.rollback()
        _audit_failure()
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED, detail=e.user_message
        ) from e

    try:
        user_repo = UserRepository(session)
        if (
            current_user.role == "admin"
            and user_repo.count_active_by_role("admin") <= 1
        ):
            _audit_failure()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="You are the last active admin. Promote another admin "
                "before deleting your account.",
            )

        SessionRepository(session).revoke_all_user_sessions(user_id)
        user_repo.delete(user_id)
        session.commit()
    except HTTPException:
        session.rollback()
        raise
    except Exception as e:
        session.rollback()
        logger.error(f"Unexpected error during account deletion: {e}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An unexpected error occurred while deleting the account. Please try again.",
        ) from e

    logging_service.log_audit_event(
        action="account.self_deleted",
        resource_type="user",
        resource_id=user_id,
    )
    logger.info(f"Account self-deleted: {username} (ID: {user_id})")
