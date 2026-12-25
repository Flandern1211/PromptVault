# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Authentication service for PromptVault.

This module provides comprehensive authentication orchestration, integrating
password hashing, JWT token generation, user management, and session handling.
It implements secure authentication flows with protection against common attacks.

Security Features:
    - Account lockout after failed login attempts
    - Token family tracking for refresh token reuse detection
    - Session limit enforcement per user
    - Password policy validation
    - Email/username uniqueness checks
    - Account status verification (active, verified, not locked)
    - Automatic token rotation on refresh
    - Secure password change with verification

Authentication Flows:
    Registration:
        1. Validate password policy
        2. Check email/username uniqueness
        3. Hash password with Argon2id
        4. Create user account
        5. Generate initial token pair
        6. Create session with token family

    Login:
        1. Find user by username or email
        2. Check account status (active, not locked)
        3. Verify password
        4. Check session limits
        5. Generate token pair with new family
        6. Create session
        7. Update last_login timestamp
        8. Reset failed login counter

    Token Refresh:
        1. Validate refresh token (JWT signature, expiration)
        2. Find session by token family
        3. Detect token reuse (JTI mismatch = revoke family)
        4. Generate new token pair
        5. Update session with new JTI
        6. Return new tokens

    Logout:
        1. Validate refresh token
        2. Revoke session by family ID
        3. Clear token from client

Example:
    >>> from src.services.auth.auth_service import AuthService
    >>> from src.config.auth_config import auth_settings
    >>> from src.db.session import get_db
    >>>
    >>> # Initialize service
    >>> db = next(get_db())
    >>> auth_service = AuthService(db, auth_settings)
    >>>
    >>> # Register new user
    >>> result = auth_service.register(
    ...     username="alice",
    ...     email="alice@example.com",
    ...     password="SecureP@ssw0rd123",
    ...     ip_address="192.168.1.1",
    ...     user_agent="Mozilla/5.0..."
    ... )
    >>> result["access_token"]
    >>>
    >>> # Login existing user
    >>> result = auth_service.login(
    ...     username_or_email="alice",
    ...     password="SecureP@ssw0rd123",
    ...     ip_address="192.168.1.1",
    ...     user_agent="Mozilla/5.0..."
    ... )
    >>>
    >>> # Refresh tokens
    >>> result = auth_service.refresh_tokens(
    ...     refresh_token=result["refresh_token"],
    ...     ip_address="192.168.1.1",
    ...     user_agent="Mozilla/5.0..."
    ... )
    >>>
    >>> # Logout
    >>> auth_service.logout(refresh_token=result["refresh_token"])

Security Notes:
    - Failed login attempts trigger account lockout after threshold
    - Token reuse detection revokes entire token family (security breach)
    - Session limits prevent resource exhaustion
    - Password policies enforce strong passwords
    - All database operations are transactional
"""

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from jwt.exceptions import (
    ExpiredSignatureError,
)
from jwt.exceptions import (
    InvalidTokenError as JWTInvalidTokenError,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.config.auth_config import AuthConfig
from src.db.models.user import User
from src.db.repositories.password_reset_token_repository import (
    PasswordResetTokenRepository,
)
from src.db.repositories.session_repository import SessionRepository
from src.db.repositories.totp_repository import TotpRepository
from src.db.repositories.user_repository import UserRepository
from src.services.auth.jwt_service import JWTService
from src.services.auth.lockout_service import LockoutService
from src.services.auth.password_service import PasswordService
from src.services.auth.session_service import SessionService
from src.services.auth.totp_encryption_service import TotpEncryptionService
from src.services.auth.totp_policy_service import TotpPolicyService
from src.services.auth.totp_service import TotpChallengeResult, TotpService
from src.services.exceptions import (
    AccountInactiveError,
    AccountLockedError,
    EmailAlreadyExistsError,
    InvalidCredentialsError,
    InvalidTokenError,
    PasswordPolicyError,
    SessionNotFoundError,
    TokenReuseDetectedError,
    TotpCodeInvalidError,
    UsernameAlreadyExistsError,
    UserNotFoundError,
)

logger = logging.getLogger(__name__)


class AuthService:
    """Authentication service orchestrating complete auth flows.

    This service integrates password hashing, JWT token generation, user
    management, and session handling to provide secure authentication.

    Attributes:
        db: Database session for transactional operations
        config: Authentication configuration settings
        password_service: Password hashing and validation service
        jwt_service: JWT token generation and validation service
        user_repo: User repository for database operations
        session_repo: Session repository for token rotation tracking
    """

    def __init__(self, db: Session, config: AuthConfig):
        """Initialize authentication service.

        Args:
            db: SQLAlchemy database session
            config: Authentication configuration
        """
        self.db = db
        self.config = config
        self.password_service = PasswordService(config)
        self.jwt_service = JWTService(config)
        self.user_repo = UserRepository(db)
        self.session_repo = SessionRepository(db)
        self.lockout_service = LockoutService(
            db, config, self.password_service, self.user_repo
        )
        self.session_service = SessionService(db, config, self.session_repo)
        self._totp_service: TotpService | None = None
        self._totp_policy_service: TotpPolicyService | None = None

    @property
    def totp_service(self) -> TotpService:
        """Lazily construct the TOTP 2FA service.

        Deferred because TotpEncryptionService raises eagerly when
        ``totp_encryption_key`` is unset (US1 design) — AuthService must
        stay usable for accounts/deployments that never touch 2FA, so this
        is only built the first time 2FA is actually exercised
        (login() branching, exchange_2fa_challenge()).
        """
        if self._totp_service is None:
            self._totp_service = TotpService(
                TotpRepository(self.db),
                TotpEncryptionService(self.config),
                self.password_service,
                self.jwt_service,
                self.lockout_service,
            )
        return self._totp_service

    @property
    def totp_policy_service(self) -> TotpPolicyService:
        """Lazily construct the admin 2FA role-policy service.

        Deferred for the same reason as ``totp_service`` — AuthService must
        stay usable for deployments that never touch 2FA policy.
        """
        if self._totp_policy_service is None:
            self._totp_policy_service = TotpPolicyService(TotpRepository(self.db))
        return self._totp_policy_service

    def register(
        self,
        username: str,
        email: str,
        password: str,
        ip_address: str,
        user_agent: str,
        role: str = "viewer",
    ) -> dict[str, Any]:
        """Register new user and return authentication tokens.

        This method creates a new user account with secure password hashing,
        validates password policy, checks uniqueness constraints, and generates
        initial authentication tokens.

        Args:
            username: Unique username (max 100 chars)
            email: Unique email address
            password: Plain text password (will be hashed)
            ip_address: Client IP address for session tracking
            user_agent: Client user agent string for session tracking
            role: User role (default: "viewer")

        Returns:
            Dictionary containing:
                - access_token: JWT access token (15 min expiry)
                - refresh_token: JWT refresh token (7 day expiry)
                - token_type: "Bearer"
                - expires_in: Access token expiry in seconds
                - user: User information (id, username, email, role)

        Raises:
            PasswordPolicyError: If password doesn't meet policy requirements
            EmailAlreadyExistsError: If email is already registered
            UsernameAlreadyExistsError: If username is already taken

        Security:
            - Password is validated against policy before hashing
            - Password is hashed with Argon2id
            - Initial token family is created for refresh token rotation
            - Session is tracked with device info and IP address

        Example:
            >>> result = auth_service.register(
            ...     username="alice",
            ...     email="alice@example.com",
            ...     password="SecureP@ssw0rd123",
            ...     ip_address="192.168.1.1",
            ...     user_agent="Mozilla/5.0..."
            ... )
            >>> result["user"]["username"]
            'alice'
        """
        # Validate password policy
        is_valid, errors = self.password_service.validate_password_policy(password)
        if not is_valid:
            raise PasswordPolicyError(
                f"Password does not meet policy requirements: {', '.join(errors)}",
                errors=errors,
            )

        # Check email uniqueness
        if self.user_repo.email_exists(email):
            raise EmailAlreadyExistsError(
                f"Email '{email}' is already registered",
                context={"email": email},
            )

        # Check username uniqueness
        if self.user_repo.username_exists(username):
            raise UsernameAlreadyExistsError(
                f"Username '{username}' is already taken",
                context={"username": username},
            )

        # Hash password
        password_hash = self.password_service.hash_password(password)

        try:
            user = self.user_repo.create(
                username=username,
                email=email,
                password_hash=password_hash,
                role=role,
                is_active=True,
                email_verified=False,
            )
            self.db.commit()
        except IntegrityError as exc:
            self.db.rollback()
            if self.user_repo.username_exists(username):
                raise UsernameAlreadyExistsError(
                    f"Username '{username}' is already taken",
                    context={"username": username},
                ) from exc
            if self.user_repo.email_exists(email):
                raise EmailAlreadyExistsError(
                    f"Email '{email}' is already registered",
                    context={"email": email},
                ) from exc
            raise
        self.db.refresh(user)

        # Generate tokens and create session
        return self._generate_tokens_and_session(user, ip_address, user_agent)

    def login(
        self,
        username_or_email: str,
        password: str,
        ip_address: str,
        user_agent: str,
        remember_me: bool = False,
    ) -> dict[str, Any]:
        """Authenticate user and return tokens.

        This method authenticates a user by username or email, verifies their
        password, checks account status, enforces session limits, and generates
        authentication tokens.

        Args:
            username_or_email: Username or email address
            password: Plain text password to verify
            ip_address: Client IP address for session tracking
            user_agent: Client user agent string for session tracking
            remember_me: Whether to use extended refresh token lifetime

        Returns:
            Dictionary containing:
                - access_token: JWT access token
                - refresh_token: JWT refresh token
                - token_type: "Bearer"
                - expires_in: Access token expiry in seconds
                - user: User information

        Raises:
            InvalidCredentialsError: If username/email or password is incorrect
            AccountLockedError: If account is locked due to failed attempts
            AccountInactiveError: If account is deactivated

        Security:
            - Failed attempts increment counter and may trigger lockout
            - Account lockout is automatic after max attempts
            - Locked accounts show time until unlock
            - Successful login resets failed attempt counter
            - Session limits are enforced (oldest session removed if exceeded)

        Example:
            >>> result = auth_service.login(
            ...     username_or_email="alice",
            ...     password="SecureP@ssw0rd123",
            ...     ip_address="192.168.1.1",
            ...     user_agent="Mozilla/5.0..."
            ... )
        """
        # Find user by username or email
        user = self.user_repo.get_by_email_or_username(username_or_email)

        if not user:
            # SEC-AUTH-010: do the same Argon2 work as for an existing account,
            # so response time does not reveal whether the identifier exists.
            self.password_service.verify_dummy_password(password)
            raise InvalidCredentialsError(
                f"User not found: {username_or_email}",
                context={"identifier": username_or_email},
            )

        # SEC-AUTH-010: a caller who has not proved the password must get the
        # same answer as for an unknown account, so the lock and deactivation
        # states are only revealed after a correct password. Wrong passwords
        # against a locked or inactive account are not counted again.
        try:
            self.lockout_service.enforce_account_lockout(user)
            state_error: Exception | None = None
        except AccountLockedError as e:
            state_error = e
        if state_error is None and not user.is_active:
            state_error = AccountInactiveError(
                f"Account is not active: {user.id}",
                context={"user_id": user.id},
            )

        if state_error is not None:
            if not self.password_service.verify_password(password, user.password_hash):
                raise InvalidCredentialsError(
                    f"Wrong password for a {type(state_error).__name__} account",
                    context={"user_id": user.id},
                ) from state_error
            raise state_error

        # Verify password, handling failed-attempt tracking and lockout
        verified_hash = user.password_hash
        try:
            self.lockout_service.verify_login_password(user, password)
        except AccountLockedError as e:
            # The failing attempt itself locked the account (audit trail keeps
            # the reason); the caller still sees a plain credentials failure.
            raise InvalidCredentialsError(
                "Invalid password; account locked by this attempt",
                context=e.context,
            ) from e

        # A reset may have committed while Argon2 verified the old password.
        self.user_repo.lock_for_account_recovery(user.id)
        self.db.refresh(user)
        if user.password_hash != verified_hash:
            raise InvalidCredentialsError("Password changed during login")

        # Reset failed login attempts. For 2FA-enabled accounts the counter is
        # shared with second-factor failures (FR-010), so a correct password
        # must not clear it: it is reset only after the 2FA exchange succeeds.
        # Otherwise an attacker holding the password could re-login between
        # every wrong code and never reach the lockout threshold.
        if not user.totp_enabled:
            self.user_repo.reset_failed_login(user.id)
            # Update last login timestamp. For 2FA accounts this is deferred
            # until the second factor succeeds, so a password-only attacker
            # cannot make the victim's "last login" move.
            self.user_repo.update_last_login(user.id)

        # 2FA-enabled accounts get a short-lived challenge instead of tokens;
        # no session is created until the challenge is exchanged (FR-005).
        if user.totp_enabled:
            challenge = self.totp_service.issue_login_challenge(
                user, remember_me=remember_me
            )
            self.db.commit()
            return self._challenge_response(challenge)

        # Check session limits
        self.session_service.enforce_login_session_limit(user)

        # Generate tokens and create session
        result = self._generate_tokens_and_session(
            user,
            ip_address,
            user_agent,
            remember_me=remember_me,
        )

        # Admin-enforced 2FA policy (FR-014/FR-015, US4): a full session is
        # still issued, but the client must route the user into mandatory
        # enrollment before granting access to other functionality.
        if self.totp_policy_service.is_required_for(user.role or "viewer"):
            result["enrollment_required"] = True

        return result

    def exchange_2fa_challenge(
        self,
        challenge_token: str,
        code: str,
        ip_address: str,
        user_agent: str,
    ) -> dict[str, Any]:
        """Exchange a 2FA login challenge for full authentication tokens.

        Args:
            challenge_token: The challenge JWT issued by login()
            code: A 6-digit TOTP code or an ``xxxx-xxxx`` recovery code
            ip_address: Client IP address for session tracking
            user_agent: Client user agent string for session tracking

        Returns:
            Dictionary with the same shape as login()'s full-session response

        Raises:
            TotpChallengeExpiredError: Challenge is malformed, unknown,
                expired, or already consumed (410)
            TotpCodeInvalidError: The code is wrong (401); counts toward the
                shared lockout counter (FR-010)
            AccountLockedError: If this failure triggers an account lockout,
                or the account is already locked
            AccountInactiveError: If the account is deactivated

        Security:
            - Wrong codes increment the same failed-attempt counter as
              password failures and can trigger account lockout (FR-010)
            - The challenge is consumed atomically on success (single-use)
        """
        try:
            verification = self.totp_service.exchange_challenge(challenge_token, code)
        except TotpCodeInvalidError as e:
            # The challenge token was already signature-verified inside
            # exchange_challenge(); take the user id from the exception
            # context rather than re-decoding the token unverified.
            user_id = e.context.get("user_id")
            failing_user = self.user_repo.get_by_id(user_id) if user_id else None
            if failing_user is not None:
                self.lockout_service.enforce_account_lockout(failing_user)
                self.lockout_service.record_2fa_challenge_failure(failing_user)
            raise

        user = verification.user
        self.lockout_service.enforce_account_lockout(user)

        if not user.is_active:
            raise AccountInactiveError(
                f"Account is not active: {user.id}",
                context={"user_id": user.id},
            )

        self.session_service.enforce_login_session_limit(user)

        # Both factors verified: clear the shared failed-attempt counter
        # (deferred from login() for 2FA-enabled accounts).
        self.user_repo.reset_failed_login(user.id)
        self.user_repo.update_last_login(user.id)

        result = self._generate_tokens_and_session(
            user,
            ip_address,
            user_agent,
            remember_me=verification.remember_me,
        )
        result["used_recovery_code"] = verification.used_recovery_code
        result["remember_me"] = verification.remember_me
        return result

    def _challenge_response(self, challenge: TotpChallengeResult) -> dict[str, Any]:
        """Build the login() response shape for a 2FA challenge issuance.

        Args:
            challenge: The issued TotpChallengeResult

        Returns:
            Dictionary carrying the challenge token/TTL, distinguishable from
            a full-session response by the presence of "challenge_token"
        """
        return {
            "challenge_token": challenge.challenge_token,
            "expires_in": challenge.expires_in,
        }

    def refresh_tokens(
        self,
        refresh_token: str,
        ip_address: str,
        user_agent: str,
    ) -> dict[str, Any]:
        """Refresh access token using refresh token.

        This method implements secure token rotation with reuse detection.
        When a refresh token is used, a new token pair is generated and the
        session is updated with the new JTI. If token reuse is detected
        (old JTI used again), the entire token family is revoked.

        Args:
            refresh_token: Current refresh token
            ip_address: Client IP address
            user_agent: Client user agent

        Returns:
            Dictionary containing new token pair and user info

        Raises:
            InvalidTokenError: If token is invalid or expired
            SessionNotFoundError: If session not found or revoked
            TokenReuseDetectedError: If token reuse detected (revokes family)

        Security:
            - Token reuse detection prevents replay attacks
            - Entire token family revoked on reuse (security breach)
            - New JTI generated for each rotation
            - Session tracked with IP and user agent

        Token Rotation Flow:
            1. Validate refresh token JWT
            2. Find session by family_id
            3. Check if current JTI matches stored JTI
            4. If mismatch: REVOKE FAMILY (reuse detected)
            5. Generate new tokens with same family, new JTI
            6. Update session with new JTI
            7. Return new tokens

        Example:
            >>> result = auth_service.refresh_tokens(
            ...     refresh_token="eyJ0eXAiOiJKV1QiLCJhbGc...",
            ...     ip_address="192.168.1.1",
            ...     user_agent="Mozilla/5.0..."
            ... )
        """
        # Validate refresh token and extract identifying claims
        claims = self._validate_refresh_token(refresh_token)

        user_id = claims["sub"]
        family_id = claims["family_id"]
        token_jti = claims["jti"]

        # Find the active session, detecting reuse of a rotated-out token
        session = self._load_active_session_for_refresh(family_id, token_jti)

        # Get user and verify the account is still active
        user = self._get_active_user_for_refresh(user_id)

        # Compute remaining lifetime, revoking the session if already expired
        remaining_seconds = self._compute_refresh_remaining_seconds(session, family_id)

        # Generate new tokens with SAME family_id but NEW jti
        new_jti = str(uuid.uuid4())
        new_access_token = self.jwt_service.generate_access_token(
            user_id=user.id,
            username=user.username,
            email=user.email,
            role=user.role or "viewer",
            family_id=family_id,  # Same family for session identification
        )
        new_refresh_token = self.jwt_service.generate_refresh_token(
            user_id=user.id,
            family_id=family_id,  # Same family
            jti=new_jti,  # New JTI
            expires_in_seconds=remaining_seconds,
        )

        # Update session with new JTI
        self.session_repo.update_session_token(family_id, new_jti)

        # ENHANCED: Check and enforce maximum sessions limit
        self.session_service.enforce_refresh_session_limit(user, family_id)

        self.db.commit()

        # Fixed: Include all required UserResponse fields to prevent Pydantic validation error
        return {
            "access_token": new_access_token,
            "refresh_token": new_refresh_token,
            "token_type": "Bearer",
            "expires_in": self.config.jwt_access_token_expire_seconds,
            "remaining_seconds": remaining_seconds,  # For cookie max_age
            "password_change_required": user.must_change_password,
            "user": {
                "id": user.id,
                "username": user.username,
                "email": user.email,
                "role": user.role,
                "is_active": user.is_active,
                "email_verified": user.email_verified,
                "theme": user.theme,
                "created_at": user.created_at,
                "updated_at": user.updated_at,
            },
        }

    def _validate_refresh_token(self, refresh_token: str) -> dict[str, Any]:
        """Validate a refresh token JWT and return its decoded claims.

        Args:
            refresh_token: Current refresh token

        Returns:
            Decoded token claims

        Raises:
            InvalidTokenError: If the token is expired or otherwise invalid
        """
        try:
            return self.jwt_service.validate_refresh_token(refresh_token)
        except ExpiredSignatureError as e:
            raise InvalidTokenError(
                "Refresh token has expired",
                context={"reason": "expired"},
            ) from e
        except JWTInvalidTokenError as e:
            raise InvalidTokenError(
                f"Invalid refresh token: {str(e)}",
                context={"reason": "invalid_token"},
            ) from e

    def _load_active_session_for_refresh(self, family_id: str, token_jti: str):
        """Load the session for a refresh, detecting reuse of a rotated token.

        Locates the session by family ID, rejects missing or revoked sessions,
        and — critically — detects token reuse: if the presented JTI does not
        match the stored JTI an old token is being replayed, so the entire
        token family is revoked as a security breach.

        Args:
            family_id: Token family identifier from the refresh token
            token_jti: JTI claim from the presented refresh token

        Returns:
            The active session matching the family ID

        Raises:
            SessionNotFoundError: If the session is missing or revoked
            TokenReuseDetectedError: If token reuse is detected (revokes family)
        """
        # Find session by family ID
        session = self.session_repo.get_by_family_id(family_id)

        if not session:
            raise SessionNotFoundError(
                f"Session not found for family {family_id}",
                context={"family_id": family_id},
            )

        # Check if session is revoked
        if session.is_revoked:
            raise SessionNotFoundError(
                f"Session has been revoked: {family_id}",
                context={"family_id": family_id, "revoked": True},
            )

        # CRITICAL: Detect token reuse
        # If the JTI in the token doesn't match the stored JTI,
        # it means an old token is being reused (security breach)
        if session.refresh_token_jti != token_jti:
            # SECURITY BREACH: Revoke entire token family
            self.session_repo.revoke_token_family(family_id)
            self.db.commit()

            raise TokenReuseDetectedError(
                f"Token reuse detected for family {family_id}",
                context={
                    "family_id": family_id,
                    "expected_jti": session.refresh_token_jti,
                    "received_jti": token_jti,
                },
            )

        return session

    def _get_active_user_for_refresh(self, user_id: str) -> User:
        """Load the user for a refresh and verify the account is active.

        Args:
            user_id: User identifier from the refresh token

        Returns:
            The active User instance

        Raises:
            InvalidCredentialsError: If the user does not exist
            AccountInactiveError: If the account is deactivated
        """
        user = self.user_repo.get_by_id(user_id)
        if not user:
            raise InvalidCredentialsError(
                f"User not found: {user_id}",
                context={"user_id": user_id},
            )

        # Check account status
        if not user.is_active:
            raise AccountInactiveError(
                f"Account is not active: {user.id}",
                context={"user_id": user.id},
            )

        return user

    def _compute_refresh_remaining_seconds(self, session, family_id: str) -> int:
        """Compute a session's remaining lifetime, revoking it if expired.

        Args:
            session: The active session being refreshed
            family_id: Token family identifier (used for error context)

        Returns:
            The number of seconds remaining before the session expires

        Raises:
            SessionNotFoundError: If the session has already expired
        """
        session_expires_at = session.expires_at
        if session_expires_at.tzinfo is None:
            session_expires_at = session_expires_at.replace(tzinfo=UTC)

        now = datetime.now(UTC)
        remaining_seconds = int((session_expires_at - now).total_seconds())
        if remaining_seconds <= 0:
            self.session_repo.revoke_session(session.family_id)
            self.db.commit()
            raise SessionNotFoundError(
                f"Session expired for family {family_id}",
                context={"family_id": family_id, "expired": True},
            )

        return remaining_seconds

    def update_user_profile(
        self,
        user_id: str,
        display_name: str | None = None,
        email: str | None = None,
        theme: str | None = None,
    ) -> User:
        """Update the user email, display name or theme.

        Args:
            user_id: User's UUID
            display_name: New display name (optional)
            email: New email address (optional)

        Returns:
            Updated User instance

        Raises:
            UserNotFoundError: If user not found
            EmailAlreadyExistsError: If email already in use by another user

        Example:
            >>> user = auth_service.update_user_profile(
            ...     user_id="user-uuid",
            ...     display_name="New Name",
            ...     email="newemail@example.com"
            ... )
        """
        from datetime import datetime

        user = self.user_repo.get_by_id(user_id)
        if not user:
            raise UserNotFoundError(f"User not found: {user_id}")

        email_changed = email is not None and email != user.email
        if email_changed and email is not None:
            # Check uniqueness
            if self.user_repo.email_exists(email):
                raise EmailAlreadyExistsError(f"Email '{email}' is already in use")
            user.email = email
            # Reset email verification when email changes
            user.email_verified = False

        # Update display_name if provided
        if display_name is not None:
            user.display_name = display_name
        if theme is not None:
            user.theme = theme

        # Update timestamp
        user.updated_at = datetime.now(UTC)
        self.db.flush()
        if email_changed:
            # The user write locks the account before retiring links sent to
            # its former address, in the same order as password recovery.
            PasswordResetTokenRepository(self.db).invalidate_user_tokens(user.id)
        self.db.commit()
        self.db.refresh(user)

        return user

    def get_user_stats(self, user_id: str) -> dict[str, Any]:
        """Get account statistics for a user.

        Provides comprehensive statistics including:
        - Account creation and login dates
        - Session information (active and total count)
        - Security status (lockout, failed attempts)

        Args:
            user_id: User's UUID

        Returns:
            Dictionary with user statistics

        Raises:
            UserNotFoundError: If user not found

        Example:
            >>> stats = auth_service.get_user_stats("user-uuid")
            >>> stats['active_sessions_count']
        """
        from datetime import datetime

        user = self.user_repo.get_by_id(user_id)
        if not user:
            raise UserNotFoundError(f"User not found: {user_id}")

        # Count sessions
        active_sessions = self.session_repo.count_user_sessions(
            user_id, active_only=True
        )
        all_sessions = self.session_repo.count_user_sessions(user_id, active_only=False)

        # Calculate days since account creation
        now = datetime.now(UTC)
        assert user.created_at is not None, "created_at is set at row creation"
        created_at = user.created_at
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=UTC)
        days_since_creation = (now - created_at).days

        # Calculate days since last login
        days_since_last_login = None
        if user.last_login:
            last_login = user.last_login
            if last_login.tzinfo is None:
                last_login = last_login.replace(tzinfo=UTC)
            days_since_last_login = (now - last_login).days

        # Check if locked
        is_locked = False
        if user.locked_until:
            locked_until = user.locked_until
            if locked_until.tzinfo is None:
                locked_until = locked_until.replace(tzinfo=UTC)
            is_locked = now < locked_until

        return {
            "user_id": user.id,
            "username": user.username,
            "account_created_at": user.created_at,
            "last_login": user.last_login,
            "password_changed_at": user.password_changed_at,
            "active_sessions_count": active_sessions,
            "total_sessions_count": all_sessions,
            "failed_login_attempts": user.failed_login_attempts or 0,
            "is_locked": is_locked,
            "locked_until": user.locked_until if is_locked else None,
            "days_since_creation": days_since_creation,
            "days_since_last_login": days_since_last_login,
        }

    def logout(self, refresh_token: str) -> bool:
        """Revoke refresh token and end session.

        Args:
            refresh_token: Refresh token to revoke

        Returns:
            True if session was revoked, False if not found

        Raises:
            InvalidTokenError: If token is invalid

        Example:
            >>> auth_service.logout(refresh_token)
            True
        """
        try:
            claims = self.jwt_service.validate_refresh_token(refresh_token)
        except ExpiredSignatureError, JWTInvalidTokenError:
            # Even if token is expired, try to revoke it
            try:
                claims = self.jwt_service.decode_token_unsafe(refresh_token)
            except JWTInvalidTokenError as e:
                raise InvalidTokenError(
                    f"Cannot decode token for logout: {str(e)}",
                    context={"reason": "invalid_token"},
                ) from e

        family_id = claims.get("family_id")
        if not family_id:
            raise InvalidTokenError(
                "Token missing family_id claim",
                context={"reason": "missing_family_id"},
            )

        # Revoke session by family ID
        revoked = self.session_repo.revoke_session(family_id)
        self.db.commit()

        return revoked

    def change_password(
        self,
        user_id: str,
        old_password: str,
        new_password: str,
        *,
        current_family_id: str | None = None,
    ) -> bool:
        """Change user password with verification.

        Args:
            user_id: User's UUID
            old_password: Current password for verification
            new_password: New password to set
            current_family_id: Session family to preserve on a regular change

        Returns:
            True if password was changed successfully

        Raises:
            InvalidCredentialsError: If old password is incorrect
            PasswordPolicyError: If new password doesn't meet policy
            SessionNotFoundError: If user not found

        Security:
            - Old password must be verified
            - New password validated against policy
            - Password hash updated with timestamp
            - Other sessions are revoked, or all sessions for a temporary password

        Example:
            >>> auth_service.change_password(
            ...     user_id="123",
            ...     old_password="OldP@ssw0rd123",
            ...     new_password="NewP@ssw0rd456"
            ... )
            True
        """
        user = self.user_repo.get_by_id(user_id)
        if not user:
            raise SessionNotFoundError(
                f"User not found: {user_id}",
                context={"user_id": user_id},
            )

        self.user_repo.lock_for_account_recovery(user_id)
        self.db.refresh(user)
        temporary = user.must_change_password

        self.lockout_service.enforce_account_lockout(user)
        try:
            self.lockout_service.verify_login_password(user, old_password)
        except InvalidCredentialsError as e:
            raise InvalidCredentialsError(
                "Current password is incorrect",
                context=e.context,
            ) from e

        # Validate new password policy
        is_valid, errors = self.password_service.validate_password_policy(new_password)
        if not is_valid:
            raise PasswordPolicyError(
                f"New password does not meet policy: {', '.join(errors)}",
                errors=errors,
            )

        if user.must_change_password and old_password == new_password:
            raise PasswordPolicyError(
                "Choose a password different from the temporary password.",
                errors=["Choose a password different from the temporary password."],
            )

        # Hash and update password
        new_password_hash = self.password_service.hash_password(new_password)
        self.user_repo.update_password_hash(user_id, new_password_hash)
        if temporary or current_family_id is None:
            self.session_repo.revoke_all_user_sessions(user_id)
        else:
            self.session_repo.revoke_all_user_sessions(
                user_id, except_family_id=current_family_id
            )
        TotpRepository(self.db).delete_user_login_challenges(user_id)
        self.db.commit()

        return True

    def get_user_sessions(
        self, user_id: str, current_family_id: str | None = None
    ) -> list[dict[str, Any]]:
        """Get all active sessions for a user.

        Args:
            user_id: User's UUID
            current_family_id: Family ID of the current session (optional, to mark as current)

        Returns:
            List of session dictionaries with:
                - id: Session ID
                - family_id: Token family ID
                - user_agent: User agent string
                - ip_address: Client IP address
                - created_at: Session creation timestamp
                - last_used_at: Last token refresh timestamp
                - expires_at: Session expiration timestamp
                - is_revoked: Session revocation status
                - is_current: Whether this is the current session

        Example:
            >>> sessions = auth_service.get_user_sessions("123", "family-123")
            >>> [session["user_agent"] for session in sessions]
        """
        return self.session_service.get_user_sessions(user_id, current_family_id)

    def revoke_session(self, session_id: str, user_id: str) -> bool:
        """Revoke a specific user session.

        Args:
            session_id: Session UUID to revoke
            user_id: User's UUID (for authorization check)

        Returns:
            True if session was revoked, False if not found

        Raises:
            UnauthorizedError: If session doesn't belong to user

        Security:
            - Verifies session belongs to requesting user
            - Prevents users from revoking other users' sessions

        Example:
            >>> auth_service.revoke_session(
            ...     session_id="session-uuid",
            ...     user_id="user-uuid"
            ... )
            True
        """
        return self.session_service.revoke_session(session_id, user_id)

    def revoke_all_sessions(
        self, user_id: str, except_family_id: str | None = None
    ) -> int:
        """Revoke all user sessions except optionally current one.

        Args:
            user_id: User's UUID
            except_family_id: Optional family ID to keep active (current session)

        Returns:
            Number of sessions revoked

        Example:
            >>> # Revoke all sessions (force logout from all devices)
            >>> count = auth_service.revoke_all_sessions("user-uuid")
            >>> count
            >>>
            >>> # Revoke all OTHER sessions (keep current session)
            >>> count = auth_service.revoke_all_sessions(
            ...     "user-uuid",
            ...     except_family_id="current-family-id"
            ... )
        """
        return self.session_service.revoke_all_sessions(user_id, except_family_id)

    def _generate_tokens_and_session(
        self,
        user: User,
        ip_address: str,
        user_agent: str,
        remember_me: bool = False,
    ) -> dict[str, Any]:
        """Generate token pair and create session (internal helper).

        Args:
            user: User instance
            ip_address: Client IP address
            user_agent: Client user agent
            remember_me: Use extended refresh token lifetime when True

        Returns:
            Dictionary with tokens and user info
        """
        # Generate new token family ID
        family_id = str(uuid.uuid4())
        refresh_jti = str(uuid.uuid4())
        refresh_expiry_seconds = (
            self.config.jwt_refresh_token_remember_me_expire_seconds
            if remember_me
            else self.config.jwt_refresh_token_expire_seconds
        )

        # Generate tokens
        access_token = self.jwt_service.generate_access_token(
            user_id=user.id,
            username=user.username,
            email=user.email,
            role=user.role or "viewer",
            family_id=family_id,  # Include family_id for session identification
        )
        refresh_token = self.jwt_service.generate_refresh_token(
            user_id=user.id,
            family_id=family_id,
            jti=refresh_jti,
            expires_in_seconds=refresh_expiry_seconds,
        )

        # Create session
        expires_at = datetime.now(UTC) + timedelta(seconds=refresh_expiry_seconds)
        self.session_repo.create_session(
            user_id=user.id,
            family_id=family_id,
            refresh_token_jti=refresh_jti,
            expires_at=expires_at,
            device_info=user_agent,
            ip_address=ip_address,
        )
        password_change_required = user.must_change_password
        self.db.commit()

        # Fixed: Include all required UserResponse fields to prevent Pydantic validation error
        return {
            "access_token": access_token,
            "refresh_token": refresh_token,
            "token_type": "Bearer",
            "expires_in": self.config.jwt_access_token_expire_seconds,
            "password_change_required": password_change_required,
            "user": {
                "id": user.id,
                "username": user.username,
                "email": user.email,
                "role": user.role,
                "is_active": user.is_active,
                "email_verified": user.email_verified,
                "theme": user.theme,
                "created_at": user.created_at,
                "updated_at": user.updated_at,
            },
        }
