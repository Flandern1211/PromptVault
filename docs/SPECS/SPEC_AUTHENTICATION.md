---
id: spec-security-authentication
title: PromptVault Authentication & Authorization Specification
version: 2.1.0
date_created: 2025-11-29
last_updated: 2026-12-10
owner: medenor
tags: [security, authentication, authorization, jwt, rbac, 2fa, sharing, app]
status: published
dependencies: [spec-app, spec-database]
---

## Introduction

This specification defines the authentication and authorization subsystem for the PromptVault application.  
It describes the **requirements**, **constraints**, **security properties**, **interfaces**, and **acceptance criteria** necessary to provide a secure, multi-user environment with robust identity, session, and permission management.

The objective is to enable predictable, testable, AI-ready development while ensuring strong security guarantees (confidentiality, integrity, traceability).

This document is **self-contained**, technology-agnostic, and normative.

---

## 1. Purpose & Scope

### 1.1 Purpose

The purpose of this specification is to define:

- user account lifecycle management
- secure password handling
- token-based authentication
- session lifecycle
- two-factor authentication (2FA) and its administrator-enforced policy
- role-based access control (RBAC)
- authorization rules for all application entities, including access granted through sharing
- operational security and configuration expectations

### 1.2 Scope

**In scope**

- Registration, login, logout
- Password hashing and password policy
- JWT-based access and refresh tokens
- Token rotation and revocation
- Session management
- Time-based one-time-password (TOTP) two-factor authentication: enrollment, two-step login, recovery codes, disabling
- Administrator policy requiring 2FA per role
- Role-based access control (`viewer`, `editor`, `admin`)
- Ownership-based authorization on application data, extended by prompt share grants and grandfathered-public prompts (this specification states how those grants interact with authentication; the full per-operation matrix belongs to [SPEC_AUTHORIZATION](SPEC_AUTHORIZATION.md))
- Behaviour of unauthenticated requests when authentication is enabled
- Password reset mechanism
- Account self-deletion
- Admin-level user lifecycle actions (list, view, create, update role/status, deactivate/delete, session revocation)
- Optional authentication ("anonymous mode") for trusted, single-user deployments
- Minimal API contracts relevant to authentication
- Minimal JSON schemas for tokens
- High-level database entities (not full model definitions)

**Out of scope**

- Implementation details of the backend or frontend
- Migrations, code structure, handlers, templates
- UI flows, test details, deployment instructions
- Third-party auth (OAuth2, SSO) and second factors other than TOTP and recovery codes (SMS, email, WebAuthn)

---

## 2. Definitions

- **User**: An authenticated identity with `id`, `username`, `email`, `role`, and `is_active`.
- **Role**: Authorization label determining global permissions. (`viewer`, `editor`, `admin`)
- **JWT Access Token**: Short-lived credential that proves authentication.
- **JWT Refresh Token**: Longer-lived credential allowing renewal of access tokens.
- **Token Family**: A group of refresh tokens derived through rotation; reused tokens invalidate the entire family.
- **Session**: Server-side record identifying a long-lived authenticated presence.
- **Password Hash**: One-way cryptographic hash of user password, stored instead of plaintext.
- **Password Reset Token**: Time-limited secret issued for resetting account credentials.
- **Ownership Rule**: Non-admin users may only delete, favourite, share, or change the visibility of prompts they own. Editing a prompt's content additionally requires either ownership or an `edit` share grant (see §4.4).
- **RBAC**: Role-based access control. Permissions depend on assigned user role.
- **Share Grant**: An explicit permission (`read` or `edit`) given by a prompt's owner or an admin to another active user for one prompt.
- **Permission Level**: The effective level a user holds on one prompt: `owner`, `edit`, `read`, or none. Resolved per §4.4.
- **Legacy-Public Prompt**: A prompt that pre-dates private-by-default visibility and remains readable (never editable) by every authenticated user until its owner or an admin makes it private. The change is one-way.
- **Invisible Prompt**: A prompt on which the requester holds no permission level. Invisible prompts are indistinguishable from non-existent ones on read paths.
- **Unauthenticated Request**: A request carrying no credentials, as opposed to one carrying invalid or expired credentials.
- **TOTP**: Time-based one-time password (six digits) produced by an authenticator application from a per-user secret.
- **Recovery Code**: A single-use code, issued in a set when 2FA is enabled, accepted in place of a TOTP code.
- **Login Challenge**: A short-lived, single-use token issued after a correct password for a 2FA-enabled account; it is exchanged, together with a TOTP or recovery code, for the access and refresh tokens.
- **2FA Policy**: An administrator-set flag per role stating whether members of that role must have 2FA enabled.
- **Anonymous Mode**: Deployment mode (`AUTH_ENABLED=false`) in which authentication is disabled entirely; all mounted endpoints are publicly accessible and data operations run under a shared system user.
- **System User**: A default, shared user record that owns data created in anonymous mode, used to satisfy ownership bookkeeping when no authenticated user exists.

---

## 3. Requirements, Constraints & Guidelines

### 3.1 Functional Requirements

- **REQ-AUTH-001**: The system must support user registration with `username`, `email`, and `password`.
  - Registration and admin user creation enforce case-insensitive username uniqueness and return HTTP 409 for duplicates. The database enforces the same rule on PostgreSQL and SQLite. An upgrade lists any conflicting usernames and stops until an administrator renames or removes accounts to resolve every conflict.
- **REQ-AUTH-002**: The system must support user login and issue access & refresh tokens. Username login requires the exact stored casing. Email login continues to use the existing email lookup.
- **REQ-AUTH-003**: The system must validate access tokens on every protected endpoint.
- **REQ-AUTH-004**: The system must implement RBAC enforcing three roles: `viewer`, `editor`, `admin`.
- **REQ-AUTH-005**: The system must enforce ownership and sharing: a non-admin user may access a prompt only if they own it, hold a share grant on it, or it is a legacy-public prompt (read only); modifying a prompt requires the permission level stated in §4.4. Admins hold owner-level access to every prompt.
- **REQ-AUTH-006**: The system must implement password reset using time-limited secure tokens.
- **REQ-AUTH-007**: The system must allow users to view and update part of their profile (`GET/PATCH /api/auth/me`).
- **REQ-AUTH-008**: The system must support user session listing and revocation.
- **REQ-AUTH-009**: The system must allow an authenticated user to delete their own account (`DELETE /api/auth/me`).
  - The request must be re-authenticated with the current password and, when 2FA is enabled for the account, a valid TOTP or recovery code.
  - The request must be refused when the caller is the last remaining active admin.
  - On success all of the user's sessions are revoked, share grants naming the user as grantee are removed, and an audit event is recorded.
  - Prompts the user owned remain in place without an owner and stay manageable by admins; grants the user issued on them persist.
  - The route is not mounted in anonymous mode.
  - *Implementation status: target behaviour, not yet available in the current release; delivered by separate work.*
- **REQ-AUTH-010**: Admins must be able to list (with filtering and pagination), view, create, edit (role, active status, email-verified flag), deactivate, and delete user accounts, and to list and revoke any user's sessions or all sessions (see §4.2).
  - Deletion deactivates the account and revokes its sessions by default; permanent deletion requires an explicit request.
  - An admin cannot demote, deactivate, or delete their own account, and the system user cannot be deleted.
- **REQ-AUTH-011**: Admins MAY be offered the option to transfer a user's prompts and skills to another user when deleting that user.
  - If provided, the delete operation accepts an optional target user, which must be active and different from the deleted user; the transfer and the deletion happen in one transaction and are audited.
  - If not provided, or when no target is given, owned prompts remain without an owner and stay manageable by admins (see REQ-AUTH-009).
  - *Implementation status: optional and not currently provided.*
- **REQ-AUTH-012**: The system must support a global `AUTH_ENABLED` configuration toggle. When `AUTH_ENABLED=false`, the system must run in anonymous mode: the authentication, admin (users, sessions, 2FA policy), prompt-sharing, and user-search routes are unmounted (not merely bypassed), all remaining endpoints become publicly accessible without a token, and mutation endpoints must attribute writes to a shared system user rather than rejecting the request (see §4.3).
- **REQ-AUTH-013**: Any authenticated user must be able to enroll in TOTP 2FA: starting enrollment returns the secret, a provisioning URI, and a QR code once; confirming with a valid code activates 2FA and returns ten single-use recovery codes, shown only once. Restarting enrollment replaces any unconfirmed enrollment; enrolling while 2FA is already enabled is refused.
- **REQ-AUTH-014**: When a 2FA-enabled account submits a correct password, the system must issue a Login Challenge instead of tokens and must create no session. The challenge is exchanged for tokens by presenting a valid TOTP or unused recovery code. A challenge is single-use and expires after a short period.
- **REQ-AUTH-015**: Disabling 2FA and regenerating recovery codes must each require the current password plus a valid TOTP or recovery code. Regeneration invalidates all previously issued recovery codes.
- **REQ-AUTH-016**: Admins must be able to read and set, per role, whether 2FA is required. When a role requires 2FA, a user of that role without 2FA enabled receives an `enrollment_required` indication at login and is refused (HTTP 403, with a machine-readable marker) on every authenticated endpoint except those needed to enroll, view their own profile, and log out, until enrollment completes.
- **REQ-AUTH-017**: Tag and category management must be restricted to the `editor` and `admin` roles. Any signed-in user may read the tag and category lists and use tag suggestions and own-item bulk tag updates; reports and reassignments of uncategorized or untagged items are limited to the caller's own items unless the caller is an admin.

### 3.2 Security Requirements

- **SEC-AUTH-001**: Passwords must be stored as cryptographically secure one-way hashes.
- **SEC-AUTH-002**: Passwords must follow the policy:
  - minimum length: 12
  - at least one uppercase, one lowercase, one digit, one special character
- **SEC-AUTH-003**: JWTs must be cryptographically signed using asymmetric signing (e.g., ES256).
- **SEC-AUTH-004**: Access tokens must be short-lived.
- **SEC-AUTH-005**: Refresh tokens must support rotation; reuse detection must revoke all tokens from that token family.
- **SEC-AUTH-006**: Login must be rate-limited.
- **SEC-AUTH-007**: Repeated failed authentications must cause account lockout for a defined duration.
- **SEC-AUTH-008**: Maximum concurrent sessions per user must be limited.
- **SEC-AUTH-009**: Sensitive information (passwords, hashes, reset tokens) must never appear in logs or API responses.
- **SEC-AUTH-010**: The system must protect against user enumeration in authentication and reset flows.
- **SEC-AUTH-011**: Anonymous mode (`AUTH_ENABLED=false`) must emit a loud, unambiguous startup warning (log and console) stating that authentication is disabled and that this mode must not be used in multi-user or network-exposed deployments.
- **SEC-AUTH-012**: TOTP secrets must be stored encrypted at rest with a server-held key and never be returned after enrollment; recovery codes must be shown once and stored so they cannot be read back.
- **SEC-AUTH-013**: Wrong codes submitted during the login challenge exchange, and failed re-authentication when disabling 2FA or regenerating recovery codes, must count toward the same account lockout counter as wrong passwords (SEC-AUTH-007). Failures must not reveal whether the password or the code was wrong.
- **SEC-AUTH-014**: When authentication is enabled, an Unauthenticated Request must never obtain prompt or skill content, metadata, or existence information; see §4.5.
- **SEC-AUTH-015**: An access token belonging to a locked-out account must be refused, even if it was issued before the lockout.
- **SEC-AUTH-016**: An access token belonging to a revoked session (sign-out, revocation or eviction) must be refused immediately on every operation. Other sessions of the same account are unaffected.

### 3.3 Constraints

- **CON-AUTH-001**: The system must use the central relational database for all auth-related storage.
- **CON-AUTH-002**: Cryptographic keys must not be embedded in source code.
- **CON-AUTH-003**: Rate limiting storage must be durable and isolated per deployment.
- **CON-AUTH-004**: Authentication design must remain compatible with the PromptVault architecture (SPEC_APP).
- **CON-AUTH-005**: Anonymous mode is intended only for trusted, single-user, non-network-exposed deployments; it must never be the default (`AUTH_ENABLED` defaults to `true`).

### 3.4 Guidelines

- **GUD-AUTH-001**: Enforce validation at both API and service layers.
- **GUD-AUTH-002**: Use consistent response structures for auth errors.
- **GUD-AUTH-003**: Follow minimal privilege principles for authorization.

### 3.5 Patterns

- **PAT-AUTH-001**: Token family pattern for refresh token rotation.
- **PAT-AUTH-002**: Application of RBAC followed by ownership and share-grant rules.
- **PAT-AUTH-003**: Existence hiding: on read paths an invisible prompt returns the same `404` response as a non-existent one.

---

## 4. Interfaces & Data Contracts

### 4.1 Minimal JWT Token Schemas

#### Access Token (minimal representation)

```json
{
  "sub": "<user_id>",
  "role": "editor",
  "type": "access",
  "exp": 1701361800
}
```

#### Refresh Token (minimal representation)

```json
{
  "sub": "<user_id>",
  "type": "refresh",
  "family": "<family_id>",
  "exp": 1702569600
}
```

---

### 4.2 API Contracts (Minimal)

All paths below are mounted only when `AUTH_ENABLED=true` (see §4.3).

#### Authentication

| Endpoint              | Method | Description                                                                                              | Auth Required       |
| --------------------- | ------ | -------------------------------------------------------------------------------------------------------- | ------------------- |
| `/api/auth/register`  | POST   | Create new user                                                                                          | No                  |
| `/api/auth/login`     | POST   | Issue access + refresh tokens, or a Login Challenge when the account has 2FA enabled (REQ-AUTH-014)      | No                  |
| `/api/auth/login/2fa` | POST   | Exchange a Login Challenge plus a TOTP or recovery code for access + refresh tokens                      | No (challenge)      |
| `/api/auth/refresh`   | POST   | Rotate refresh token                                                                                     | Yes (refresh token) |
| `/api/auth/logout`    | POST   | Revoke current session                                                                                   | Yes                 |

Login responses carry `enrollment_required: true` when the user's role requires 2FA and the user has not enrolled (REQ-AUTH-016).

`/api/auth/login/2fa` request: `challenge_token`, `code`. It returns `401` for a wrong code (counted toward lockout, SEC-AUTH-013) and `410` for an expired or already-used challenge, after which the client restarts from `/api/auth/login`.

#### User Profile

| Endpoint                    | Method | Description                                                       | Auth |
| --------------------------- | ------ | ----------------------------------------------------------------- | ---- |
| `/api/auth/me`              | GET    | Get profile                                                       | Yes  |
| `/api/auth/me`              | PATCH  | Update profile                                                    | Yes  |
| `/api/auth/me/stats`        | GET    | Get usage stats                                                   | Yes  |
| `/api/auth/change-password` | POST   | Change password and revoke other sessions                         | Yes  |
| `/api/auth/me`              | DELETE | Delete own account (REQ-AUTH-009) | Yes  |

A password change keeps the session that submitted it. Replacing a temporary password or confirming a password reset revokes every session for the account.

`DELETE /api/auth/me` request: current `password`, plus `code` (TOTP or recovery code) when 2FA is enabled. It returns `401` when re-authentication fails and a client error when the caller is the last active admin.

#### User Sessions

| Endpoint                         | Method | Description                                      | Auth |
| -------------------------------- | ------ | ------------------------------------------------ | ---- |
| `/api/auth/sessions`             | GET    | List own active sessions                         | Yes  |
| `/api/auth/sessions/{id}`        | DELETE | Revoke one own session (not the current one)     | Yes  |
| `/api/auth/sessions`             | DELETE | Revoke all own sessions except the current one   | Yes  |

#### Two-Factor Authentication

| Endpoint                                | Method | Description                                                                           | Auth |
| --------------------------------------- | ------ | ------------------------------------------------------------------------------------- | ---- |
| `/api/auth/2fa/enroll`                  | POST   | Start (or restart) enrollment; returns secret, provisioning URI and QR code           | Yes  |
| `/api/auth/2fa/verify`                  | POST   | Confirm enrollment with a TOTP code; enables 2FA and returns the recovery codes once  | Yes  |
| `/api/auth/2fa/disable`                 | POST   | Disable 2FA; request carries current `password` and `code`                            | Yes  |
| `/api/auth/2fa/recovery-codes/regenerate` | POST | Replace the recovery codes; request carries current `password` and `code`             | Yes  |

Enrollment confirmation tolerates one time-step of clock drift either side. `enroll` returns `409` when 2FA is already enabled; `verify` returns `400` when no enrollment is pending and `401` for a wrong code; `disable` and `regenerate` return `401` when re-authentication fails.

#### Password Reset

| Endpoint                           | Method | Description                   | Auth |
| ---------------------------------- | ------ | ----------------------------- | ---- |
| `/api/auth/password-reset/request` | POST   | Request a reset token         | No   |
| `/api/auth/password-reset/confirm` | POST   | Use token to set new password | No   |

#### Admin User Management

Every admin route requires the `admin` role. Role, active status and email-verified flag are changed through a single update operation; there are no separate role or status routes.

| Endpoint                                      | Method | Description                                                                                          | Role  |
| --------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------- | ----- |
| `/api/admin/users`                            | GET    | List users (filters: `role`, `is_active`, `search`; paginated, newest first)                         | admin |
| `/api/admin/users`                            | POST   | Create user                                                                                          | admin |
| `/api/admin/users/{id}`                       | GET    | Get one user's details                                                                               | admin |
| `/api/admin/users/{id}`                       | PUT    | Update `role`, `is_active` and/or `email_verified`; cannot change the password                       | admin |
| `/api/admin/users/{id}`                       | DELETE | Deactivate and revoke sessions (default); permanent delete with `hard_delete=true`; optional ownership transfer is a MAY (REQ-AUTH-011) | admin |
| `/api/admin/users/{id}/sessions`              | GET    | List a user's sessions                                                                               | admin |
| `/api/admin/users/{id}/sessions/{session_id}` | DELETE | Revoke one session of a user                                                                         | admin |
| `/api/admin/users/{id}/sessions`              | DELETE | Revoke all of a user's sessions                                                                      | admin |
| `/api/admin/sessions`                         | DELETE | Revoke every session of every user                                                                   | admin |
| `/api/admin/stats`                            | GET    | User and session statistics                                                                          | admin |

The admin user API returns `400` when an administrator tries to demote their own account (`PUT` with `role=viewer` or `role=editor`), deactivate it (`PUT` with `is_active=false`), or delete it. Deleting the system user also returns `400`.

#### Admin 2FA Policy

| Endpoint                | Method | Description                                                                                         | Role  |
| ----------------------- | ------ | --------------------------------------------------------------------------------------------------- | ----- |
| `/api/admin/2fa/policy` | GET    | Get the 2FA-required flag for every role; roles with no explicit setting report `required: false`   | admin |
| `/api/admin/2fa/policy` | PUT    | Set the flag for one role; request carries `role` and `required`; unknown roles return `422`        | admin |

Enforcement (REQ-AUTH-016) applies to every authenticated endpoint in both strict and anonymous-friendly variants. The endpoints exempt from it, so a user can complete enrollment, are: profile retrieval and update (the `/api/auth/me` path), logout, enrollment start and confirmation, the policy endpoint, and the profile pages. Refusals carry the header `X-TOTP-Enrollment-Required: true`. See §4.6 for the detailed rules.

---

### 4.3 Anonymous Mode (`AUTH_ENABLED=false`)

When the `AUTH_ENABLED` configuration flag is `false`:

- The following API routers are **not mounted**; requests to them return `404`, not `401`/`403`:
  - authentication: `/api/auth/*` (including login, 2FA, sessions, profile, password reset)
  - admin: `/api/admin/*` (users, sessions, statistics, 2FA policy)
  - prompt sharing: `/api/prompts/{id}/shares*`
  - user search: `/api/users/search`
- All other endpoints (prompts, versions, skills, trash, import/export, tags, categories, scheduler, backups) become publicly accessible without a bearer token. Role guards (admin, editor) are bypassed on them too.
- Prompt visibility is not scoped: every prompt is visible and editable, share grants and the legacy-public flag have no effect, and the favourites filter works without a user.
- Data-mutating endpoints resolve the acting user via a bypass dependency chain (`get_current_user_or_none` → `get_current_user_or_default`) that falls back to a shared **system user** so ownership and undo-history bookkeeping still function.
- The server emits a startup warning (log + console) when this mode is active (see SEC-AUTH-011).
- Templates receive an `auth_enabled` flag so the UI can hide login/account affordances.

This mode does not alter RBAC, ownership, or visibility semantics for `AUTH_ENABLED=true` deployments.

---

### 4.4 RBAC Matrix (Minimal)

#### By role

The role decides what a user can do beyond their own prompts. Viewers can create, edit, and delete their own prompts; the `viewer` role limits taxonomy management and system-wide operations, not personal work.

| Action                                              | viewer | editor | admin |
| --------------------------------------------------- | ------ | ------ | ----- |
| Read own prompts                                    | ✓      | ✓      | ✓     |
| Create prompts (owned by the creator)               | ✓      | ✓      | ✓     |
| Edit own prompts                                    | ✓      | ✓      | ✓     |
| Delete own prompts (to Trash)                       | ✓      | ✓      | ✓     |
| Share own prompts                                   | ✓      | ✓      | ✓     |
| Read prompts shared with them or legacy-public      | ✓      | ✓      | ✓     |
| Edit prompts shared with them at `edit` level       | ✓      | ✓      | ✓     |
| Access others' prompts without a grant              | ✗      | ✗      | ✓     |
| Read tag and category lists; tag suggestions; bulk tag update of own items | ✓ | ✓ | ✓ |
| Manage tags and categories                          | ✗      | ✓      | ✓     |
| User management                                     | ✗      | ✗      | ✓     |
| System-wide operations (backups, scheduler, global session revocation, 2FA policy) | ✗ | ✗ | ✓ |

#### By permission level on one prompt

| Action                                              | read | edit | owner / admin |
| --------------------------------------------------- | ---- | ---- | ------------- |
| View the prompt and its versions                    | ✓    | ✓    | ✓             |
| Edit content, category, tags; revert to a version   | ✗    | ✓    | ✓             |
| Delete to Trash; toggle favourite                   | ✗    | ✗    | ✓             |
| Manage share grants; make a legacy-public prompt private | ✗ | ✗    | ✓             |

#### Effective permission resolution

When `AUTH_ENABLED=true`, a user's Permission Level on a prompt is the first match of:

1. Admin role: `owner`.
2. The user owns the prompt: `owner`.
3. A Share Grant naming the user: its level (`read` or `edit`).
4. The prompt is legacy-public: `read` (never `edit`).
5. Otherwise: none (the prompt is invisible).

An operation requiring a higher level than the user holds returns `403`. Read operations and share management on an invisible prompt return `404` (PAT-AUTH-003). Prompt listings and searches are scoped to the prompts the user owns, holds a grant on, or that are legacy-public; admins see all. A `shared-with-me` filter narrows to explicit grants only. Sharing is owner-or-admin only, including for `edit` grantees. Deactivating a user changes no share data; permanently deleting a user removes grants naming them as grantee.

The complete per-operation rules (bulk operations, trash visibility, skills, backups) are defined in [SPEC_AUTHORIZATION](SPEC_AUTHORIZATION.md); this matrix is its authentication-side summary.

---

### 4.5 Unauthenticated and Stale-Credential Requests (`AUTH_ENABLED=true`)

These rules were introduced in 1.19.0. The empty list and search result for Legacy-public prompts, and the refusal of revoked sessions, apply from 1.20.0.

| Request                                                                        | Unauthenticated Request                     | Invalid or expired credentials             |
| ------------------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------ |
| Prompt list and search                                                         | `200` with an empty result                  | `401`                                      |
| Prompt detail, copy-with-version                                               | `404` (as if absent, even if legacy-public) | `401`                                      |
| Version history, diff, version detail                                          | `404`                                       | `401`                                      |
| Skill reads                                                                    | `404`                                       | `401`                                      |
| Favourites filter                                                              | `401`                                       | `401`                                      |
| Create, edit, delete, favourite, share, revert                                 | `401`                                       | `401`                                      |
| Tag and category lists, suggestions, management; trash; import/export; backups | `401`                                       | `401`                                      |

- Legacy-public means readable by *signed-in* users only. It never makes a prompt readable to an Unauthenticated Request.
- On prompt list, search, detail, copy-with-version, version reads and skill reads, invalid or expired credentials return `401` with `WWW-Authenticate: Bearer error="invalid_token"` so clients can refresh and retry.
- A token of a revoked session counts as an invalid credential (SEC-AUTH-016).
- A locked-out account's tokens are refused (`401`), and a user subject to the 2FA enrollment requirement receives `403` (REQ-AUTH-016); neither silently degrades to anonymous access.
- Responses for an invisible prompt must be identical to those for a non-existent prompt and must not contain prompt content.
- Skills follow their own rule: readable by their owner and by admins only, and not affected by share grants or the legacy-public flag.

---

### 4.6 Two-Factor Authentication Behaviour

The routes are listed in §4.2 and the stored tables in the [data-model addendum](SPEC_DATA_MODEL_ADDENDUM.md) (§5.4 to §5.7).

#### Codes and secrets

- **REQ-AUTH-018**: TOTP codes use six digits, a 30-second time-step and HMAC-SHA-1. The secret is 160 random bits in base32. The provisioning URI uses the issuer `PromptVault` and the user's email (or username) as account name. The QR code is returned as inline SVG.
- **REQ-AUTH-019**: A TOTP code is accepted for the previous, current or next time-step, and only if its time-step is later than the last one accepted for that user. The check and the update of the last accepted step are one atomic operation, so concurrent requests cannot both use a code.
- **REQ-AUTH-020**: A set of recovery codes holds ten codes of the form `xxxx-xxxx` (lowercase letters and digits), generated with a cryptographically secure source and stored as Argon2id hashes. Input is trimmed and case-insensitive. Each code works once, even under concurrent requests. Only the latest set is valid. A recovery code is accepted wherever a code is requested, except at enrollment confirmation.
- **SEC-AUTH-016**: TOTP secrets are encrypted with AES-256-GCM using a random 12-byte nonce per encryption. The 32-byte key is derived from the `TOTP_ENCRYPTION_KEY` setting with HKDF-SHA256, salt `promptvault-totp-v1` and info `promptvault-totp-secret-encryption`. Ciphertext is stored in base64 and the nonce in hexadecimal. Without the setting, 2FA operations and the login of 2FA-enabled accounts fail, while other accounts are unaffected. There is no key rotation: changing the key makes existing secrets unreadable.

#### Enrollment, disabling and regeneration

| State | Meaning | Transitions |
| --- | --- | --- |
| Not enrolled | No credential | Start enrollment: pending |
| Pending | Unconfirmed secret; login is unchanged | Start again: new secret replaces it. Valid code: enabled |
| Enabled | Login requires a second factor | Disable: not enrolled; the secret and all recovery codes are deleted |

- `enroll` answers `201` with `secret`, `provisioning_uri` and `qr_svg`. Two simultaneous first-time starts yield one success and one `409`.
- `verify` answers `200` with `enabled` and `recovery_codes`; the accepted time-step counts as used. A wrong code changes nothing and does not count toward lockout.
- `disable` answers `204`; `regenerate` answers `200` with `enabled` and `recovery_codes`. A failed re-authentication that reaches the lockout threshold returns `423`.
- Enabling or disabling 2FA does not revoke existing sessions. No administrator operation resets another user's 2FA: a user who has lost both the authenticator and the recovery codes cannot sign in.

#### Login challenge

- **REQ-AUTH-021**: For a 2FA-enabled account, `/api/auth/login` answers a correct password with `challenge_token` and `expires_in` (120 seconds), and sets no cookies. The token is signed like the other JWTs, identifies the user and a single server-side challenge record, carries `typ: "2fa_challenge"` and the "remember me" choice, and MUST be rejected as an access or refresh token. A wrong code does not consume the challenge. A successful exchange consumes it atomically, then creates the session with the remembered lifetime. Expired records are purged when a new challenge is created.
- There are no remembered or trusted devices: every password login of a 2FA-enabled account requires a second factor. "Remember me" only lengthens the session. Refreshing tokens does not ask for a code again.

#### Lockout and rate limits

- A correct password on a 2FA-enabled account neither resets the failed-attempt counter nor updates the last-login time; both happen after a successful exchange.
- The threshold and duration are those of password lockout (by default 5 attempts and 15 minutes). The exchange returns `423` when the account is or becomes locked.
- Default rate limits are those of login (`auth_login_limit`, 10 per 5 minutes by default) for `/api/auth/login/2fa`, and 10 per minute for enrollment, confirmation, disabling and regeneration.

#### Administrator policy

- The policy is checked on every authenticated request, so a change applies to existing sessions at once. A user with 2FA enabled is never restricted. A user in a required role MAY disable 2FA, and is then restricted until enrolled again.
- Login of a non-enrolled user in a required role issues normal tokens with `enrollment_required: true`; the UI then opens the mandatory enrollment screen, which MUST be usable with a keyboard and a screen reader.
- The exempt paths are `/api/auth/me`, `/api/auth/logout`, `/api/auth/2fa/enroll`, `/api/auth/2fa/verify`, `/api/admin/2fa/policy` (still admin only), `/auth/profile` and `/profile`. A trailing slash or a deployment path prefix does not change the match. An administrator who is not enrolled can therefore lift the policy.

#### Audit events

The system records `2fa.enroll_started`, `2fa.enabled`, `2fa.disabled`, `2fa.disable_failed`, `2fa.recovery_codes_regenerated`, `2fa.recovery_codes_regenerate_failed`, `2fa.challenge_succeeded`, `2fa.recovery_code_used`, `2fa.challenge_failed` and `2fa.policy_updated`. Events never contain secrets or codes.

---

## 5. Acceptance Criteria

- **AC-AUTH-001**: Users can register with valid credentials; invalid passwords are rejected.
- **AC-AUTH-002**: Login returns valid access & refresh tokens for correct credentials (for accounts without 2FA).
- **AC-AUTH-003**: Protected endpoints reject requests without valid access token.
- **AC-AUTH-004**: Token refresh returns a new access token and rotates the refresh token.
- **AC-AUTH-005**: Refresh token reuse revokes entire token family.
- **AC-AUTH-006**: Users can update their profile but cannot modify immutable fields (`id`, `role`, `email_verified`).
- **AC-AUTH-007**: A user who re-authenticates with their password (and a 2FA code when 2FA is enabled) can delete their account via `DELETE /api/auth/me`; all sessions are revoked, grants naming them as grantee are removed, and their prompts remain without an owner. The last remaining active admin is refused, and a wrong password or code leaves the account untouched.
- **AC-AUTH-008**: A non-admin user cannot read a prompt on which they hold no permission level (owned, granted, or legacy-public): the response is `404`, identical to that for a non-existent prompt. A user cannot modify a prompt beyond their permission level: a `read` grantee or a user who sees a legacy-public prompt cannot edit it, an `edit` grantee cannot delete it, toggle its favourite, or manage its shares (`403`). A user can edit prompts shared with them at `edit` level. Admins can read and manage every prompt.
- **AC-AUTH-009**: Admin users can manage user accounts as defined in §4.2: list with filters, view, create, update role/status/email-verified through the single update operation, deactivate (default) or permanently delete, and manage per-user and global sessions. An admin cannot deactivate or delete themselves, and the system user cannot be deleted.
- **AC-AUTH-010**: Password reset flow successfully generates, validates, and expires tokens.
- **AC-AUTH-011**: Authentication attempts beyond rate limits return appropriate errors.
- **AC-AUTH-012**: Locked accounts cannot authenticate until lockout expires.
- **AC-AUTH-013**: With `AUTH_ENABLED=false`, the authentication, admin, prompt-sharing, and user-search routes (`/api/auth/*`, `/api/admin/*`, `/api/prompts/{id}/shares*`, `/api/users/search`) return 404, all other endpoints are reachable without a token with writes attributed to the system user, and a startup warning is emitted.
- **AC-AUTH-014**: For a 2FA-enabled account, a correct password at login returns a Login Challenge and no tokens; exchanging it with a valid TOTP code or an unused recovery code returns tokens; a wrong code returns `401` and counts toward lockout; a used or expired challenge returns `410`; a recovery code works once.
- **AC-AUTH-015**: Enrollment returns the secret and QR code once; a wrong confirmation code does not enable 2FA; a correct code enables it and returns ten recovery codes that cannot be retrieved again; enrolling while enabled returns `409`.
- **AC-AUTH-016**: Disabling 2FA and regenerating recovery codes fail with `401` without the correct password and a valid code; after regeneration the old recovery codes no longer work.
- **AC-AUTH-017**: When an admin sets 2FA as required for a role, a non-enrolled user of that role gets `enrollment_required: true` at login and `403` with the `X-TOTP-Enrollment-Required` header on non-exempt endpoints; enrolled users and other roles are unaffected; unsetting the policy lifts the restriction. Only admins can read or set the policy.
- **AC-AUTH-018**: A `viewer` can create a prompt, which they own, and can edit and delete their own prompts. A `viewer` cannot manage tags or categories (`403`) but can read the lists.
- **AC-AUTH-019**: An `editor` or `admin` can manage tags and categories; an editor's orphan reports and reassignments cover only their own prompts, and an admin's cover all.
- **AC-AUTH-020**: With `AUTH_ENABLED=true`, an Unauthenticated Request receives an empty prompt list, `404` for prompt detail, copy-with-version and version routes (including for legacy-public prompts), and `401` for writes, the favourites filter, tag and category endpoints; and invalid or expired credentials on prompt list, search, detail, copy-with-version, version reads and skill reads return `401` with `WWW-Authenticate: Bearer error="invalid_token"`.
- **AC-AUTH-021**: Granting a user `read` access to a private prompt makes it visible to them and appears in their `shared-with-me` listing; revoking the grant ends that access immediately; granting is limited to the owner or an admin and rejects self-sharing, unknown users, and inactive users with a generic error.
- **AC-AUTH-022**: A token issued before an account lockout is refused (`401`) while the account is locked.
- **AC-AUTH-023**: A TOTP code that was accepted once is refused afterwards; a challenge token presented as a bearer token is refused; a correct password alone does not reset the failed-attempt counter of a 2FA-enabled account.

### 5.1 Traceability

| Requirement                                       | Acceptance criteria        | Verified by (test suite)                                   |
| ------------------------------------------------- | -------------------------- | ---------------------------------------------------------- |
| REQ-AUTH-001, 002, 003, 006, 007, 008             | AC-AUTH-001 to 006, 010    | authentication API and service suites                      |
| REQ-AUTH-004, 005, PAT-AUTH-003                   | AC-AUTH-008, 018, 021      | prompt access, sharing API, copy-with-version access; viewer edit/delete of own prompts: `test_authorization_matrix.py`  |
| REQ-AUTH-009                                      | AC-AUTH-007                | tests/contract/test_account_self_deletion.py; tests/journeys/delete-own-account.spec.ts |
| REQ-AUTH-010                                      | AC-AUTH-009                | admin API suite                                            |
| REQ-AUTH-011 (MAY)                                | none while not implemented | n/a                                                        |
| REQ-AUTH-012, SEC-AUTH-011                        | AC-AUTH-013                | optional-authentication suite                              |
| REQ-AUTH-013 to 016, SEC-AUTH-012, 013            | AC-AUTH-014 to 017         | TOTP endpoint contract, TOTP flow, enrollment-enforcement dependency suites |
| REQ-AUTH-017                                      | AC-AUTH-018, 019           | taxonomy access suite                                      |
| REQ-AUTH-018 to 021, SEC-AUTH-016                 | AC-AUTH-014, 015, 023      | TOTP service, endpoint contract and flow suites            |
| SEC-AUTH-006, 007, 015                            | AC-AUTH-011, 012, 022      | authentication security and dependency suites              |
| SEC-AUTH-014                                      | AC-AUTH-020                | taxonomy access, copy-with-version access, skills auth-mode suites |

---

## 6. Test Automation Strategy

Aligned with SPEC_APP.

### 6.1 Test Levels

- Unit tests for password hashing, validation, token generation, token parsing, lockout logic.
- Integration tests for registration, login, refresh, password reset, profile management, RBAC.
- Security tests for rate limiting, token reuse, enumeration protection.

### 6.2 Coverage Requirements

- Authentication subsystem: **≥ 90%**
- Token/crypto logic: **100%**

### 6.3 CI Integration

- Auth tests run on every PR.
- Coverage enforcement via CI pipeline.

---

## 7. Rationale & Context

- RBAC and ownership rules maintain a clear and minimal authorization model.
- JWTs enable scalable stateless access checks; sessions handle revocation and rotation.
- Strong hashing and password policy reduce credential compromise risks.
- Separation of roles maintains operational simplicity and security boundaries.
- A role limits system-wide and taxonomy powers, not personal work: any signed-in user, viewers included, can create and manage their own prompts.
- Share grants widen access to individual prompts without widening a role; hiding the existence of invisible prompts avoids leaking information through error codes.
- TOTP 2FA with recovery codes adds a second factor without external services; an administrator policy lets a deployment require it for chosen roles.

---

## 8. Dependencies & External Integrations

- SMTP service for password reset (abstracted).
- Authenticator application on the user's side for TOTP 2FA, and a server-held key to encrypt TOTP secrets.
- Cryptographic key store for signing tokens.
- Rate limiting storage backend (e.g., Redis).

---

## 9. Examples & Edge Cases

- Invalid login does not reveal whether username exists.
- Expired refresh token cannot be used to issue new tokens.
- Locked accounts return a consistent message without revealing lockout details.
- Admin user deletion deactivates the account by default; prompts it owned stay in place. Transferring them to another user is optional (REQ-AUTH-011).
- The last remaining active admin cannot delete their own account.
- A 2FA login challenge that is expired, or already used, returns `410`; the client restarts from the password step.
- A user whose role requires 2FA can still log in and reach the enrollment screen, but every other authenticated endpoint returns `403` until they enroll.
- A prompt that is invisible to the requester returns the same `404` as a prompt that does not exist.
- A request with a stale access token to a prompt read endpoint returns `401` (so the client can sign in again), whereas a request with no token at all returns an empty list or `404`.
- In anonymous mode, requests to `/api/auth/*`, `/api/admin/*`, `/api/prompts/{id}/shares*` or `/api/users/search` return 404 (route not mounted) rather than a 401/403 authentication error.

---

## 10. Validation Criteria

- Functional requirements in §3.1 are fully covered by automated tests.
- Security requirements in §3.2 validated by penetration testing and negative tests.
- RBAC enforcement is validated by test scenarios covering each role, each permission level (owner, `edit`, `read`, legacy-public, none) and unauthenticated access.
- Token expiration, rotation, and revocation must be reproducible across environments.

---

## 11. Versioning & Change Policy

- **VPOL-001**: This specification follows semantic versioning:
  - Major: incompatible changes to data contracts, invariants, or external behavior.
  - Minor: backward-compatible additions to functionality or interfaces.
  - Patch: backward-compatible bug fixes or clarifications.

- **VPOL-002**: A change is considered breaking if it:
  - Alters any existing field name, type, or semantics in the defined schemas.
  - Changes the behavior of existing operations in a way that violates any REQ, INV, or AC marked in this document.
  - Removes an existing operation or data field without providing a backward-compatible alternative.

- **VPOL-003**: When a breaking change is required:
  - The major version of this spec **MUST** be incremented.
  - Dependent specifications (e.g., application or API specs) **MUST** be updated to reference the new version and document the impact.

- **VPOL-004**: Backward-compatible changes (minor or patch) **SHOULD** be documented with clear notes, and any new optional fields or operations **MUST NOT** change behavior for clients that do not use them.

---

## 12. Related Specifications / Further Reading

- [SPEC_APP](SPEC_APP.md)
- [SPEC_DATABASE](SPEC_DATABASE.md)
- [SPEC_DATA_MODEL_ADDENDUM](SPEC_DATA_MODEL_ADDENDUM.md)
- [SECURITY](../SECURITY.md)
- [AUTHENTICATION_DEPLOYMENT](../AUTHENTICATION_DEPLOYMENT.md)
- [AUTHENTICATION_API](../AUTHENTICATION_API.md)
- [AUTHENTICATION_SECURITY](../AUTHENTICATION_SECURITY.md)
- [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
