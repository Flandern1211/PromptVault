# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at https://mozilla.org/MPL/2.0/.

"""Pydantic response models for authentication API.

This module defines response schemas for all authentication endpoints,
implementing consistent response structures, proper serialization, and
OpenAPI documentation support.

All response models include:
    - Field descriptions for OpenAPI documentation
    - Example values for API documentation
    - Type hints for all fields
    - Proper datetime serialization
"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_serializer


class UserResponse(BaseModel):
    """Response model for user information.

    This model matches the User database model and is used in
    authentication responses to provide user details.

    Attributes:
        id: User's unique identifier (UUID)
        username: User's username
        email: User's email address
        display_name: User's display name (optional)
        role: User's role (viewer/editor/admin)
        is_active: Account active status
        email_verified: Email verification status
        created_at: Account creation timestamp
        updated_at: Account last update timestamp
        last_login: Last login timestamp (optional)

    Example:
        >>> user = UserResponse(
        ...     id="550e8400-e29b-41d4-a716-446655440000",
        ...     username="alice",
        ...     email="alice@example.com",
        ...     display_name="Alice Smith",
        ...     role="viewer",
        ...     is_active=True,
        ...     email_verified=False,
        ...     created_at=datetime.now(),
        ...     updated_at=datetime.now()
        ... )
    """

    id: str = Field(
        ...,
        description="User's unique identifier (UUID)",
        examples=["550e8400-e29b-41d4-a716-446655440000"],
    )
    username: str = Field(
        ...,
        description="User's username",
        examples=["alice", "bob_smith"],
    )
    email: str = Field(
        ...,
        description="User's email address",
        examples=["alice@example.com"],
    )
    display_name: str | None = Field(
        default=None,
        description="User's display name",
        examples=["Alice Smith", "Bob Johnson"],
    )
    role: str = Field(
        ...,
        description="User's role (viewer, editor, admin)",
        examples=["viewer", "editor", "admin"],
    )
    is_active: bool = Field(
        ...,
        description="Account active status",
        examples=[True],
    )
    email_verified: bool = Field(
        ...,
        description="Email verification status",
        examples=[False, True],
    )
    created_at: datetime = Field(
        ...,
        description="Account creation timestamp",
        examples=["2025-12-02T10:30:00Z"],
    )
    updated_at: datetime = Field(
        ...,
        description="Account last update timestamp",
        examples=["2025-12-02T10:30:00Z"],
    )
    last_login: datetime | None = Field(
        None,
        description="Last login timestamp",
        examples=["2025-12-02T10:30:00Z", None],
    )
    totp_enabled: bool = Field(
        default=False,
        description="Whether two-factor authentication (TOTP) is enabled",
        examples=[False, True],
    )

    theme: Literal["system", "light", "dark"] = "system"

    model_config = ConfigDict(
        from_attributes=True,  # Allow creation from ORM models
    )

    @field_serializer("created_at", "updated_at", "last_login", when_used="json")
    def _serialize_datetime(self, value: datetime | None) -> str | None:
        return value.isoformat() if value else None


class TokenResponse(BaseModel):
    """Response model for authentication token pairs.

    This model is returned by login, register, and refresh token endpoints.

    Attributes:
        access_token: JWT access token for API authentication
        refresh_token: JWT refresh token for obtaining new access tokens
        token_type: Token type (always "Bearer")
        expires_in: Access token expiration time in seconds
        user: User information

    Example:
        >>> response = TokenResponse(
        ...     access_token="eyJ0eXAiOiJKV1QiLCJhbGc...",
        ...     refresh_token="eyJ0eXAiOiJKV1QiLCJhbGc...",
        ...     token_type="Bearer",
        ...     expires_in=900,
        ...     user=user_response
        ... )
    """

    access_token: str = Field(
        ...,
        description="JWT access token for API authentication",
        examples=[
            "eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJzdWIiOiI1NTBlODQwMC1lMjliLTQxZDQtYTcxNi00NDY2NTU0NDAwMDAiLCJleHAiOjE3MDEzNDU2MDAsImlhdCI6MTcwMTM0NDcwMCwidXNlcm5hbWUiOiJhbGljZSIsImVtYWlsIjoiYWxpY2VAZXhhbXBsZS5jb20iLCJyb2xlIjoidmlld2VyIn0..."
        ],
    )
    refresh_token: str = Field(
        ...,
        description="JWT refresh token for obtaining new access tokens",
        examples=[
            "eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJzdWIiOiI1NTBlODQwMC1lMjliLTQxZDQtYTcxNi00NDY2NTU0NDAwMDAiLCJleHAiOjE3MDE5NDk1MDAsImlhdCI6MTcwMTM0NDcwMCwiZmFtaWx5X2lkIjoiNzUwZTg0MDAtZTI5Yi00MWQ0LWE3MTYtNDQ2NjU1NDQwMDAwIiwianRpIjoiODUwZTg0MDAtZTI5Yi00MWQ0LWE3MTYtNDQ2NjU1NDQwMDAwIn0..."
        ],
    )
    token_type: str = Field(
        default="Bearer",
        description="Token type (always 'Bearer')",
        examples=["Bearer"],
    )
    expires_in: int = Field(
        ...,
        description="Access token expiration time in seconds",
        examples=[900],  # 15 minutes
    )
    user: UserResponse = Field(
        ...,
        description="User information",
    )
    password_change_required: bool = False
    enrollment_required: bool = Field(
        default=False,
        description=(
            "True when an admin-configured role policy requires 2FA and this "
            "account is not yet enrolled (contract §7). Clients must route the "
            "user into the mandatory-enrollment interstitial before allowing "
            "access to other functionality."
        ),
        examples=[False],
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "access_token": "eyJ0eXAiOiJKV1QiLCJhbGc...",
                "refresh_token": "eyJ0eXAiOiJKV1QiLCJhbGc...",
                "token_type": "Bearer",
                "expires_in": 900,
                "user": {
                    "id": "550e8400-e29b-41d4-a716-446655440000",
                    "username": "alice",
                    "email": "alice@example.com",
                    "role": "viewer",
                    "is_active": True,
                    "email_verified": False,
                    "created_at": "2025-12-02T10:30:00Z",
                    "updated_at": "2025-12-02T10:30:00Z",
                },
                "enrollment_required": False,
            }
        }
    )


class SessionResponse(BaseModel):
    """Response model for user session information.

    Attributes:
        id: Session unique identifier (UUID)
        family_id: Token family identifier (for rotation tracking)
        created_at: Session creation timestamp
        last_used_at: Last token refresh timestamp
        expires_at: Session expiration timestamp
        ip_address: Client IP address
        user_agent: Client user agent string
        is_revoked: Session revocation status

    Example:
        >>> session = SessionResponse(
        ...     id="650e8400-e29b-41d4-a716-446655440000",
        ...     family_id="750e8400-e29b-41d4-a716-446655440000",
        ...     created_at=datetime.now(),
        ...     last_used_at=datetime.now(),
        ...     expires_at=datetime.now(),
        ...     ip_address="192.168.1.1",
        ...     user_agent="Mozilla/5.0...",
        ...     is_revoked=False
        ... )
    """

    id: str = Field(
        ...,
        description="Session unique identifier (UUID)",
        examples=["650e8400-e29b-41d4-a716-446655440000"],
    )
    family_id: str = Field(
        ...,
        description="Token family identifier (for rotation tracking)",
        examples=["750e8400-e29b-41d4-a716-446655440000"],
    )
    created_at: datetime = Field(
        ...,
        description="Session creation timestamp",
        examples=["2025-12-02T10:30:00Z"],
    )
    last_used_at: datetime | None = Field(
        default=None,
        description="Last token refresh timestamp",
        examples=["2025-12-02T11:45:00Z"],
    )
    expires_at: datetime = Field(
        ...,
        description="Session expiration timestamp",
        examples=["2025-12-09T10:30:00Z"],
    )
    ip_address: str | None = Field(
        default=None,
        description="Client IP address",
        examples=["192.168.1.1", "2001:0db8:85a3:0000:0000:8a2e:0370:7334"],
    )
    user_agent: str | None = Field(
        default=None,
        description="Client user agent string",
        examples=["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"],
    )
    is_revoked: bool = Field(
        ...,
        description="Session revocation status",
        examples=[False, True],
    )
    is_current: bool = Field(
        ...,
        description="Whether this is the current session",
        examples=[True, False],
    )
    device: str | None = Field(
        default=None,
        description="Parsed device type (Desktop, iPhone, etc.)",
        examples=["Desktop", "iPhone 12", "Samsung Galaxy S21"],
    )
    browser: str | None = Field(
        default=None,
        description="Parsed browser name and version",
        examples=["Chrome 91.0", "Safari 14.1.1", "Firefox 89.0"],
    )
    os: str | None = Field(
        default=None,
        description="Parsed operating system",
        examples=["Mac OS X 10.15.7", "Windows 10", "iOS 14.6"],
    )

    model_config = ConfigDict(
        from_attributes=True,
        json_encoders={datetime: lambda v: v.isoformat()},
    )


class MessageResponse(BaseModel):
    """Generic response model for success/info messages.

    Attributes:
        message: Human-readable message
        detail: Optional additional details

    Example:
        >>> response = MessageResponse(
        ...     message="Password changed successfully",
        ...     detail="All sessions remain active"
        ... )
    """

    message: str = Field(
        ...,
        description="Human-readable message",
        examples=["Operation completed successfully", "Password changed successfully"],
    )
    detail: str | None = Field(
        default=None,
        description="Optional additional details",
        examples=["All sessions remain active", "Check your email for reset link"],
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "message": "Operation completed successfully",
                "detail": "Additional information about the operation",
            }
        }
    )


class PasswordResetRequestResponse(BaseModel):
    """Response model for password reset request.

    Attributes:
        message: Success message
        email: Masked email address (e.g., u***@example.com)

    Security Note:
        Email is partially masked to prevent user enumeration attacks
        while still providing feedback to legitimate users.

    Example:
        >>> response = PasswordResetRequestResponse(
        ...     message="Password reset email sent",
        ...     email="a***@example.com"
        ... )
    """

    message: str = Field(
        ...,
        description="Success message",
        examples=["Password reset email sent"],
    )
    email: str = Field(
        ...,
        description="Masked email address (e.g., u***@example.com)",
        examples=["a***@example.com", "u***@domain.co.uk"],
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "message": "Password reset email sent",
                "email": "a***@example.com",
            }
        }
    )


class PasswordStrengthResponse(BaseModel):
    """Response model for password strength analysis.

    Attributes:
        level: Strength rating (weak/medium/strong/very_strong)
        entropy: Password entropy in bits
        feedback: List of improvement suggestions

    Example:
        >>> response = PasswordStrengthResponse(
        ...     level="strong",
        ...     entropy=68.4,
        ...     feedback=[]
        ... )
    """

    level: Literal["weak", "medium", "strong", "very_strong"] = Field(
        ...,
        description="Strength rating based on entropy",
        examples=["weak", "medium", "strong", "very_strong"],
    )
    entropy: float = Field(
        ...,
        description="Password entropy in bits (higher is better)",
        examples=[42.5, 68.4, 85.2],
    )
    feedback: list[str] = Field(
        default_factory=list,
        description="List of improvement suggestions (empty if strong)",
        examples=[
            [],
            [
                "Consider using a longer password (12+ characters)",
                "Add special characters for increased strength",
            ],
        ],
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {"level": "strong", "entropy": 68.4, "feedback": []}
        }
    )


class SessionListResponse(BaseModel):
    """Response model for list of user sessions.

    Attributes:
        sessions: List of active user sessions
        total: Total number of sessions

    Example:
        >>> response = SessionListResponse(
        ...     sessions=[session1, session2],
        ...     total=2
        ... )
    """

    sessions: list[SessionResponse] = Field(
        ...,
        description="List of active user sessions",
    )
    total: int = Field(
        ...,
        description="Total number of sessions",
        examples=[0, 1, 5],
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "sessions": [
                    {
                        "id": "650e8400-e29b-41d4-a716-446655440000",
                        "family_id": "750e8400-e29b-41d4-a716-446655440000",
                        "created_at": "2025-12-02T10:30:00Z",
                        "last_used_at": "2025-12-02T11:45:00Z",
                        "expires_at": "2025-12-09T10:30:00Z",
                        "ip_address": "192.168.1.1",
                        "user_agent": "Mozilla/5.0...",
                        "is_revoked": False,
                    }
                ],
                "total": 1,
            }
        }
    )


class RevokeSessionResponse(BaseModel):
    """Response model for session revocation.

    Attributes:
        message: Success message
        revoked_count: Number of sessions revoked

    Example:
        >>> response = RevokeSessionResponse(
        ...     message="Session revoked successfully",
        ...     revoked_count=1
        ... )
    """

    message: str = Field(
        ...,
        description="Success message",
        examples=["Session revoked successfully", "All sessions revoked"],
    )
    revoked_count: int = Field(
        ...,
        description="Number of sessions revoked",
        examples=[0, 1, 5],
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {"message": "Session revoked successfully", "revoked_count": 1}
        }
    )


class TotpEnrollResponse(BaseModel):
    """Response model for starting TOTP enrollment.

    Attributes:
        secret: Plaintext base32 TOTP secret (manual-entry fallback, FR-019)
        provisioning_uri: otpauth:// URI encoded in the QR code
        qr_svg: Inline SVG QR code for scanning with an authenticator app

    Security Note:
        The plaintext secret is returned only in this response; it is never
        retrievable again and never stored in plaintext server-side.

    Example:
        >>> response = TotpEnrollResponse(
        ...     secret="JBSWY3DPEHPK3PXP",
        ...     provisioning_uri="otpauth://totp/PromptVault:alice?secret=...&issuer=PromptVault",
        ...     qr_svg="<svg>...</svg>",
        ... )
    """

    secret: str = Field(
        ...,
        description="Plaintext base32 TOTP secret (manual-entry fallback)",
        examples=["JBSWY3DPEHPK3PXP"],
    )
    provisioning_uri: str = Field(
        ...,
        description="otpauth:// provisioning URI encoded in the QR code",
        examples=[
            "otpauth://totp/PromptVault:alice?secret=JBSWY3DPEHPK3PXP&issuer=PromptVault"
        ],
    )
    qr_svg: str = Field(
        ...,
        description="Inline SVG QR code markup for scanning with an authenticator app",
    )


class TotpConfirmResponse(BaseModel):
    """Response model for confirming TOTP enrollment (or regenerating recovery codes).

    Attributes:
        enabled: Whether 2FA is now active (True after successful confirm)
        recovery_codes: One-time list of plaintext recovery codes

    Security Note:
        recovery_codes are shown exactly once — they cannot be retrieved
        again after this response (FR-003).

    Example:
        >>> response = TotpConfirmResponse(
        ...     enabled=True,
        ...     recovery_codes=["ab12-cd34", "ef56-gh78"],
        ... )
    """

    enabled: bool = Field(
        default=True,
        description="Whether two-factor authentication is now active",
        examples=[True],
    )
    recovery_codes: list[str] = Field(
        ...,
        description="One-time list of plaintext recovery codes (shown only once)",
        examples=[["ab12-cd34", "ef56-gh78"]],
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "enabled": True,
                "recovery_codes": ["ab12-cd34", "ef56-gh78"],
            }
        }
    )


class TotpChallengeIssuedResponse(BaseModel):
    """Response model for the password step when 2FA is required (contract §5).

    Returned by POST /api/auth/login in place of TokenResponse when the
    account has ``totp_enabled=True`` — no access/refresh tokens are issued
    at this step (FR-005).

    Attributes:
        challenge_token: Short-lived JWT identifying the pending challenge
        expires_in: Challenge lifetime in seconds

    Example:
        >>> response = TotpChallengeIssuedResponse(
        ...     challenge_token="eyJhbGciOi...",
        ...     expires_in=120,
        ... )
    """

    challenge_token: str = Field(
        ...,
        description="Short-lived JWT identifying the pending 2FA challenge",
        examples=["eyJhbGciOi..."],
    )
    expires_in: int = Field(
        ...,
        description="Challenge lifetime in seconds",
        examples=[120],
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {"challenge_token": "eyJhbGciOi...", "expires_in": 120}
        }
    )


class TotpRolePolicyItem(BaseModel):
    """A single role's 2FA-required policy entry (contract §7).

    Attributes:
        role: Role name
        required: Whether members of this role must have 2FA enabled
    """

    role: Literal["viewer", "editor", "admin"] = Field(
        ..., description="Role name", examples=["admin"]
    )
    required: bool = Field(
        ...,
        description="Whether members of this role must have 2FA enabled",
        examples=[True],
    )


class TotpPolicyResponse(BaseModel):
    """Response model for GET/PUT /api/admin/2fa/policy (contract §7).

    Attributes:
        roles: Policy entry for every known role

    Example:
        >>> response = TotpPolicyResponse(
        ...     roles=[
        ...         {"role": "admin", "required": True},
        ...         {"role": "editor", "required": False},
        ...         {"role": "viewer", "required": False},
        ...     ]
        ... )
    """

    roles: list[TotpRolePolicyItem] = Field(
        ...,
        description="2FA-required policy for every role",
    )

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "roles": [
                    {"role": "admin", "required": True},
                    {"role": "editor", "required": False},
                    {"role": "viewer", "required": False},
                ]
            }
        }
    )


class UserStatsResponse(BaseModel):
    """Response model for user account statistics.

    Provides comprehensive statistics about a user's account including
    login history, session information, and security status.

    Attributes:
        user_id: User's unique identifier (UUID)
        username: User's username
        account_created_at: Account creation date
        last_login: Last successful login timestamp (nullable)
        password_changed_at: Last password change timestamp (nullable)
        active_sessions_count: Number of currently active sessions
        total_sessions_count: Total number of sessions (including revoked)
        failed_login_attempts: Current failed login counter
        is_locked: Whether account is currently locked out
        locked_until: Account lockout expiration time (if locked)
        days_since_creation: Number of days since account creation
        days_since_last_login: Days since last login (nullable)

    Example:
        >>> stats = UserStatsResponse(
        ...     user_id="550e8400-e29b-41d4-a716-446655440000",
        ...     username="alice",
        ...     account_created_at=datetime.now(),
        ...     last_login=datetime.now(),
        ...     password_changed_at=None,
        ...     active_sessions_count=2,
        ...     total_sessions_count=15,
        ...     failed_login_attempts=0,
        ...     is_locked=False,
        ...     locked_until=None,
        ...     days_since_creation=45,
        ...     days_since_last_login=2
        ... )
    """

    user_id: str = Field(
        ...,
        description="User's unique identifier (UUID)",
        examples=["550e8400-e29b-41d4-a716-446655440000"],
    )
    username: str = Field(
        ...,
        description="User's username",
        examples=["alice", "bob_smith"],
    )
    account_created_at: datetime = Field(
        ...,
        description="Account creation date and time",
    )
    last_login: datetime | None = Field(
        default=None,
        description="Last successful login date and time",
    )
    password_changed_at: datetime | None = Field(
        default=None,
        description="Last password change date and time",
    )
    active_sessions_count: int = Field(
        ...,
        ge=0,
        description="Number of currently active sessions",
        examples=[1, 2, 5],
    )
    total_sessions_count: int = Field(
        ...,
        ge=0,
        description="Total number of sessions (including revoked)",
        examples=[5, 15, 50],
    )
    failed_login_attempts: int = Field(
        default=0,
        ge=0,
        description="Current failed login attempts counter",
        examples=[0, 1, 3],
    )
    is_locked: bool = Field(
        default=False,
        description="Whether account is currently locked out",
    )
    locked_until: datetime | None = Field(
        default=None,
        description="Account lockout expiration time (if locked)",
    )
    days_since_creation: int = Field(
        ...,
        ge=0,
        description="Number of days since account creation",
        examples=[1, 45, 365],
    )
    days_since_last_login: int | None = Field(
        default=None,
        ge=0,
        description="Number of days since last login",
        examples=[0, 2, 30],
    )

    model_config = ConfigDict(
        from_attributes=True,
        json_schema_extra={
            "example": {
                "user_id": "550e8400-e29b-41d4-a716-446655440000",
                "username": "alice",
                "account_created_at": "2025-10-01T10:00:00Z",
                "last_login": "2025-12-04T15:30:00Z",
                "password_changed_at": None,
                "active_sessions_count": 2,
                "total_sessions_count": 12,
                "failed_login_attempts": 0,
                "is_locked": False,
                "locked_until": None,
                "days_since_creation": 66,
                "days_since_last_login": 2,
            }
        },
    )
