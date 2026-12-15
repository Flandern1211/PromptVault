---
title: Two-Factor Authentication
sidebar_position: 5
---

# Two-Factor Authentication

Two-factor authentication (2FA) adds a second check when you sign in. After your password, PromptVault asks for a 6-digit code from an authenticator app, or for one of your recovery codes. 2FA is optional for most users. Administrators can require it for specific roles.

## Enabling 2FA {#enabling-2fa}

1. Open your profile (from the **Account** menu, or **Settings**, then **Profile**) and find the **Two-Factor Authentication** card. Select **Set up two-factor authentication**.
2. Scan the QR code with an authenticator app such as Google Authenticator, Authy, or 1Password. If you can't scan it, expand **Can't scan the code?** and type the **setup key** into the app by hand.
3. Enter the 6-digit code shown in your app, then select **Verify and enable**.
4. Save your recovery codes. PromptVault shows 10 codes only once. Copy them or download them as a text file, and store them somewhere safe.

2FA is not active until you complete step 3. If you start setup again before confirming, the new setup key replaces the old one.

## Signing In With 2FA {#signing-in-with-2fa}

1. Enter your password as usual.
2. On the **Two-factor authentication** screen, enter the 6-digit code from your app and select **Verify**.

The sign-in step expires after 2 minutes. If it expires, start again from the password step.

App codes change every 30 seconds. A code also works one step before or after the current time, so a phone clock that is a little out of sync still works.

## Signing In With a Recovery Code {#signing-in-with-a-recovery-code}

On the same screen, enter a recovery code instead of the app code. Recovery codes look like `xxxx-xxxx`. Each code works once. After you use it, it stops working for good.

Use a recovery code to get back in if you lose your phone. Then regenerate your codes.

## Regenerating Recovery Codes {#regenerating-recovery-codes}

From your profile, select **Regenerate recovery codes**. Enter your current password and a current app code or recovery code. PromptVault creates 10 new codes. Every earlier code stops working at once.

## Disabling 2FA {#disabling-2fa}

From your profile, select **Disable two-factor authentication**. Enter your current password and a current app code or recovery code. Disabling removes your 2FA setup and all remaining recovery codes. After that, you sign in with your password alone.

## Requiring 2FA for a Role {#requiring-2fa-for-a-role}

In the **Two-Factor Authentication Policy** section of the admin area (**Settings**, then **Admin**), choose which roles (viewer, editor, admin) must use 2FA. A change applies at each user's next sign-in. It does not end existing sessions.

- A user in a required role who has not set up 2FA is taken to a setup step right after signing in. They cannot use the rest of the application until setup is complete.
- A user in a required role who already has 2FA signs in with the normal code step.
- Removing a requirement does not remove anyone's existing 2FA setup.

## If You Lose Your Authenticator and Recovery Codes {#if-you-lose-your-authenticator-and-recovery-codes}

If you lose both your authenticator and all recovery codes, contact a PromptVault administrator. Administrators can use **Reset two-factor authentication** on the **Users** page for another account. Verify the account owner's identity first, for example in person or by calling a number already on file. Follow your organization's identity verification procedure. Treat contact details supplied in the recovery request as unverified, and keep passwords and codes private.

Confirm the username, then enter your own current password and, if you use 2FA, your current authenticator or recovery code. PromptVault limits attempts and records the administrator, target account, and action in the audit log. The reset removes the enrolled authenticator, any pending enrollment, recovery codes, and outstanding sign-in challenges. It also signs the user out of all sessions and invalidates their existing access tokens.

If SMTP recovery is configured, PromptVault attempts to send a notice to the account's verified email address. When the notice cannot be sent, notify the owner through an existing trusted channel.

The password and role policy stay in effect. If 2FA is optional, the user can sign in with their password and set up 2FA later. If 2FA is required, the user must confirm a new factor at the next sign-in before accessing the app, after any required temporary password change.

A server operator can recover a sole administrator from the deployment host with `python -m scripts.recover_account reset-2fa USERNAME` using the deployed configuration. This requires server access and records the operator's process UID and target account. It works without a web session or SMTP.

## Security Notes {#security-notes}

- Your 2FA setup is stored encrypted. Recovery codes are stored in a form that cannot be read back, so they cannot be shown again.
- Wrong codes count toward the same lock as wrong passwords. Too many wrong attempts lock the account for a short time.
- The audit log records enabling or disabling 2FA, regenerating recovery codes, and changes to a role's requirement.
- PromptVault limits how often setup, verification, disabling, and regeneration can be tried. If you see a message about too many attempts, wait a minute and try again.
- The server operator must set `TOTP_ENCRYPTION_KEY`. See [Configuration](../configuration/index.md).
