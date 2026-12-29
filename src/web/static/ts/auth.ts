/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Authentication page logic (login/register)
 */

import '../css/tailwind-globals.css';
import { reportError } from '@/telemetry';
import { initI18n, t, updateStaticTranslations } from '@/utils/i18n';
import { clearAllErrors, hideElement, showElement, showError } from '@/utils/dom';
import { showNotification } from '@/utils/notifications';
import { announce } from '@/utils/a11y';
import { createFocusTrap } from '@/utils/keyboard-nav';
import { initSecondaryNav } from '@/utils/secondary-nav';
import { clearStoredTokens, refreshTokens } from '@/utils/api';
import { initProfileTwoFactor } from './profile-2fa';
import { returnPathFromSearch } from '@/utils/return-path';

const API_BASE = '/api/auth';

interface PasswordChecks {
  length: boolean;
  uppercase: boolean;
  lowercase: boolean;
  digit: boolean;
  special: boolean;
}

interface FormValidationError {
  inputId: string;
  message: string;
}

interface ErrorResponseShape {
  detail?: string;
  error?: string;
  details?: { retry_after_seconds?: number } | string[] | null;
}

function errorMessageFromResponse(data: ErrorResponseShape): string | undefined {
  return data.detail || data.error;
}

function retryAfterSecondsFromResponse(
  response: Response,
  data: ErrorResponseShape
): number | null {
  let headerValue: string | null = null;
  try {
    headerValue = response.headers?.get?.('Retry-After') ?? null;
  } catch {
    headerValue = null;
  }
  if (headerValue) {
    const parsed = Number(headerValue);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.ceil(parsed);
    }
  }

  const details = data.details;
  if (details && typeof details === 'object' && !Array.isArray(details)) {
    const parsed = Number(details.retry_after_seconds);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.ceil(parsed);
    }
  }
  return null;
}

function rateLimitErrorMessage(response: Response, data: ErrorResponseShape): string {
  const seconds = retryAfterSecondsFromResponse(response, data);
  if (seconds === null) {
    return (
      t('messages.rateLimitGeneric') || 'Too many requests. Please slow down and try again shortly.'
    );
  }
  if (seconds < 60) {
    return (
      t('auth.login.rateLimitedSeconds', { seconds }) ||
      `Too many login attempts. Please try again in ${seconds} sec.`
    );
  }
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (remainder === 0) {
    return (
      t('auth.login.rateLimitedMinutes', { minutes }) ||
      `Too many login attempts. Please try again in about ${minutes} min.`
    );
  }
  return (
    t('auth.login.rateLimitedMinutesSeconds', { minutes, seconds: remainder }) ||
    `Too many login attempts. Please try again in ${minutes} min ${remainder} sec.`
  );
}

const liveValidationState = new Map<string, boolean>();

function setLiveError(inputId: string, errorId: string, message: string): void {
  showError(document.getElementById(errorId), message);
  const input = document.getElementById(inputId);
  const hadError = liveValidationState.get(inputId) === true;
  input?.setAttribute('aria-invalid', 'true');
  liveValidationState.set(inputId, true);
  if (!hadError) {
    announce(message, { id: 'validation-announcer', politeness: 'polite' });
  }
}

function clearLiveError(inputId: string, errorId: string): void {
  showError(document.getElementById(errorId), '');
  const input = document.getElementById(inputId);
  const hadError = liveValidationState.get(inputId) === true;
  input?.setAttribute('aria-invalid', 'false');
  liveValidationState.set(inputId, false);
  if (hadError) {
    announce(t('validation.fieldValid') || 'Field is valid.', {
      id: 'validation-announcer',
      politeness: 'polite',
    });
  }
}

function attachRequiredLiveValidation(
  inputId: string,
  errorId: string,
  message: string | (() => string)
): void {
  const input = document.getElementById(inputId) as HTMLInputElement | null;
  if (!input) return;

  input.addEventListener('blur', () => {
    if (!input.value.trim()) {
      setLiveError(inputId, errorId, typeof message === 'function' ? message() : message);
    } else {
      clearLiveError(inputId, errorId);
    }
  });

  input.addEventListener('input', () => {
    if (liveValidationState.get(inputId) !== true) return;
    if (input.value.trim()) {
      clearLiveError(inputId, errorId);
    }
  });
}

function getInputValue(id: string): string {
  const input = document.getElementById(id) as HTMLInputElement | null;
  return input?.value ?? '';
}

function getCheckboxValue(id: string): boolean {
  const input = document.getElementById(id) as HTMLInputElement | null;
  return input?.checked ?? false;
}

function checkPasswordStrength(password: string): { strength: number; checks: PasswordChecks } {
  let strength = 0;
  const checks: PasswordChecks = {
    length: password.length >= 12,
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    digit: /[0-9]/.test(password),
    special: /[!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?]/.test(password),
  };

  Object.values(checks).forEach((met) => {
    if (met) strength += 1;
  });

  return { strength, checks };
}

function updatePolicyRequirements(checks: PasswordChecks): void {
  const policyMap: Record<keyof PasswordChecks, string> = {
    length: 'policy-length',
    uppercase: 'policy-uppercase',
    lowercase: 'policy-lowercase',
    digit: 'policy-digit',
    special: 'policy-special',
  };

  (Object.entries(checks) as Array<[keyof PasswordChecks, boolean]>).forEach(([check, met]) => {
    const element = document.getElementById(policyMap[check]);
    if (element) {
      const icon = element.querySelector('.policy-icon');
      if (met) {
        element.classList.remove('text-ink-2');
        element.classList.add('text-success');
        if (icon) {
          icon.textContent = '✓';
        }
      } else {
        element.classList.remove('text-success');
        element.classList.add('text-ink-2');
        if (icon) {
          icon.textContent = '○';
        }
      }
    }
  });
}

function updatePasswordStrength(password: string): void {
  const { strength, checks } = checkPasswordStrength(password);
  const strengthBar = document.getElementById('strength-bar-fill');
  const strengthText = document.getElementById('strength-text');

  if (!strengthBar || !strengthText) return;

  // Reset classes
  strengthBar.className = 'h-full transition-all duration-300';

  if (strength >= 5) {
    strengthBar.classList.add('bg-success');
    strengthBar.style.width = '100%';
    strengthText.textContent = t('auth.register.strengthStrong') || 'Strong password';
    strengthText.className = 'text-xs mt-1 text-success font-medium';
  } else if (strength >= 3) {
    strengthBar.classList.add('bg-warning');
    strengthBar.style.width = '66%';
    strengthText.textContent = t('auth.register.strengthMedium') || 'Medium password';
    strengthText.className = 'text-xs mt-1 text-warning font-medium';
  } else if (password.length > 0) {
    strengthBar.classList.add('bg-danger');
    strengthBar.style.width = '33%';
    strengthText.textContent = t('auth.register.strengthWeak') || 'Weak password';
    strengthText.className = 'text-xs mt-1 text-danger font-medium';
  } else {
    strengthBar.style.width = '0%';
    strengthText.textContent = '';
  }

  updatePolicyRequirements(checks);
}

function setupPasswordToggle(toggleButtonId: string, passwordInputId: string): void {
  const toggleButton = document.getElementById(toggleButtonId);
  const passwordInput = document.getElementById(passwordInputId) as HTMLInputElement | null;

  if (toggleButton && passwordInput) {
    toggleButton.addEventListener('click', (event) => {
      event.preventDefault();
      const isPasswordVisible = passwordInput.type === 'password';
      passwordInput.type = isPasswordVisible ? 'text' : 'password';
      // Update aria-pressed state
      toggleButton.setAttribute('aria-pressed', isPasswordVisible ? 'true' : 'false');
      // CRITICAL: Keep focus on toggle button after state change (WCAG 2.1 AA)
      toggleButton.focus();
    });
  }
}

function resetFormAccessibilityState(
  form: HTMLFormElement | null,
  inputIds: string[],
  summaryId: string
): void {
  if (form) {
    inputIds.forEach((inputId) => {
      const input = form.querySelector<HTMLElement>(`#${inputId}`);
      if (input) {
        input.setAttribute('aria-invalid', 'false');
      }
    });
  }

  const summary = document.getElementById(summaryId);
  if (summary) {
    summary.textContent = '';
    summary.style.display = 'none';
  }
}

function addFieldError(
  errors: FormValidationError[],
  inputId: string,
  errorId: string,
  message: string
): void {
  showError(document.getElementById(errorId), message);
  const input = document.getElementById(inputId);
  if (input) {
    const existing =
      input
        .getAttribute('aria-describedby')
        ?.split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean) ?? [];
    const next = Array.from(new Set([...existing, errorId]));
    input.setAttribute('aria-describedby', next.join(' '));
  }
  input?.setAttribute('aria-invalid', 'true');
  errors.push({ inputId, message });
}

function renderErrorSummary(summaryId: string, errors: FormValidationError[]): void {
  if (errors.length === 0) {
    return;
  }

  const summary = document.getElementById(summaryId);
  if (!summary) {
    const firstInput = document.getElementById(errors[0]?.inputId ?? '');
    firstInput?.focus();
    return;
  }

  summary.textContent = '';

  const header = document.createElement('p');
  header.className = 'error-banner-header';
  header.textContent = t('validation.errorSummaryHeader') || 'Please correct the following errors:';
  summary.appendChild(header);

  const list = document.createElement('ul');
  list.className = 'error-banner-list';
  errors.forEach((error) => {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = `#${error.inputId}`;
    link.className = 'underline';
    link.textContent = error.message;
    link.addEventListener('click', (event) => {
      event.preventDefault();
      const target = document.getElementById(error.inputId) as HTMLElement | null;
      target?.focus();
    });
    item.appendChild(link);
    list.appendChild(item);
  });
  summary.appendChild(list);

  summary.style.display = 'block';

  // Per plan T-ACC023: focus the first invalid field after rendering the summary.
  const firstInput = document.getElementById(errors[0]?.inputId ?? '') as HTMLElement | null;
  if (firstInput) {
    firstInput.focus();
  } else {
    summary.focus();
  }
}

function showLoginFormError(message: string): void {
  const el = document.getElementById('login-error-summary');
  if (!el) return;
  el.textContent = message;
  showElement(el);
}

function clearLoginFormError(): void {
  const el = document.getElementById('login-error-summary');
  if (!el) return;
  el.textContent = '';
  hideElement(el);
}

function isAccountLockedDetail(detail: string | undefined): boolean {
  return typeof detail === 'string' && detail.toLowerCase().includes('locked');
}

function isAccountInactiveDetail(detail: string | undefined): boolean {
  if (typeof detail !== 'string') return false;
  const normalized = detail.toLowerCase();
  return normalized.includes('inactive') || normalized.includes('deactivated');
}

/**
 * Map a non-OK login response to a localized, user-friendly message.
 * Never surface raw backend `detail`/`error` strings: they are English
 * internals (or timestamps/identifiers) and leak server details.
 */
function loginFailureMessage(response: Response, data: ErrorResponseShape): string {
  const detail = errorMessageFromResponse(data);
  if (response.status === 429) {
    return rateLimitErrorMessage(response, data);
  }
  if (response.status === 401) {
    if (isAccountLockedDetail(detail)) {
      return (
        t('auth.login.accountLocked') ||
        'Your account is temporarily locked. Please try again later or reset your password.'
      );
    }
    if (isAccountInactiveDetail(detail)) {
      return t('auth.login.accountInactive') || 'Your account is inactive.';
    }
    return t('auth.login.invalidCredentials') || 'Incorrect username or password.';
  }
  if (response.status === 403) {
    return t('auth.login.accountInactive') || 'Your account is inactive. Please contact support.';
  }
  if (response.status >= 500) {
    return t('auth.login.serverError') || 'Server error. Please try again later.';
  }
  return t('auth.login.loginFailed') || 'Sign-in failed. Please check your input and try again.';
}

let pendingChallengeToken: string | null = null;
let pendingRememberMe = false;

function showTwoFactorChallengeStep(challengeToken: string, rememberMe: boolean): void {
  pendingChallengeToken = challengeToken;
  pendingRememberMe = rememberMe;

  const loginForm = document.getElementById('login-form');
  const challengeForm = document.getElementById('totp-challenge-form');
  hideElement(loginForm);
  showElement(challengeForm);

  const codeInput = document.getElementById('totp-challenge-code') as HTMLInputElement | null;
  codeInput?.focus();

  announce(t('auth.login.twoFactorTitle') || 'Two-factor authentication', {
    id: 'validation-announcer',
    politeness: 'polite',
  });
}

/**
 * Show or clear the inline error under the 2FA challenge code input.
 *
 * The error <p> starts with Tailwind's `hidden`, which outranks the
 * `validation-error-visible` class that showError() adds, so the `hidden`
 * class must be toggled explicitly or the message is never displayed (nor
 * announced: live regions inside display:none stay silent).
 */
function setChallengeError(message: string): void {
  const errorEl = document.getElementById('totp-challenge-code-error');
  const codeInput = document.getElementById('totp-challenge-code');
  showError(errorEl, message);
  if (message) {
    showElement(errorEl);
    codeInput?.setAttribute('aria-invalid', 'true');
  } else {
    hideElement(errorEl);
    codeInput?.setAttribute('aria-invalid', 'false');
  }
}

function resetToPasswordStep(): void {
  pendingChallengeToken = null;
  pendingRememberMe = false;

  const loginForm = document.getElementById('login-form');
  const challengeForm = document.getElementById('totp-challenge-form') as HTMLFormElement | null;
  showElement(loginForm);
  hideElement(challengeForm);
  challengeForm?.reset();
  setChallengeError('');
}

function showEnrollmentRequiredInterstitial(): void {
  const modal = document.getElementById('totp-enrollment-required-modal');
  if (!modal) return;

  showElement(modal);
  // The dialog is mandatory and modal: move focus into it and keep Tab inside
  // so keyboard users cannot reach the login form hidden behind it (FR-019).
  const focusTrap = createFocusTrap(modal);
  focusTrap.activate();
  initProfileTwoFactor(false, () => {
    focusTrap.deactivate();
    hideElement(modal);
    showNotification(
      t('auth.login.enrollmentRequired.success') || 'Two-factor authentication is now enabled.',
      'success'
    );
    window.location.href = returnPathFromSearch(window.location.search);
  });

  announce(t('auth.login.enrollmentRequired.title') || 'Two-factor authentication required', {
    id: 'validation-announcer',
    politeness: 'assertive',
  });
}

function storeAuthTokens(accessToken: string, refreshToken: string, rememberMe: boolean): void {
  const preferredStorage = rememberMe ? localStorage : sessionStorage;
  const secondaryStorage = rememberMe ? sessionStorage : localStorage;

  preferredStorage.setItem('access_token', accessToken);
  preferredStorage.setItem('refresh_token', refreshToken);

  secondaryStorage.removeItem('access_token');
  secondaryStorage.removeItem('refresh_token');
}

async function handleTwoFactorChallengeSubmit(event: Event): Promise<void> {
  event.preventDefault();
  setChallengeError('');

  const code = getInputValue('totp-challenge-code').trim();
  const challengeToken = pendingChallengeToken;

  if (!challengeToken) {
    resetToPasswordStep();
    return;
  }

  if (!code) {
    setChallengeError(
      t('auth.login.twoFactorCodeRequired') || 'Please enter your authentication code'
    );
    return;
  }

  const form = document.getElementById('totp-challenge-form') as HTMLFormElement | null;
  const submitButton = form?.querySelector('button[type="submit"]') as HTMLButtonElement | null;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = t('messages.loading') || 'Loading...';
  }

  try {
    const response = await fetch(`${API_BASE}/login/2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge_token: challengeToken, code }),
    });

    const data = (await response.json()) as {
      access_token?: string;
      refresh_token?: string;
      user?: { theme?: string };
    } & ErrorResponseShape;

    if (response.ok && data.access_token && data.refresh_token) {
      storeAuthTokens(data.access_token, data.refresh_token, pendingRememberMe);
      // Persist the account theme for the target page without repainting the current screen.
      if (data.user?.theme) window.storePromptVaultTheme?.(data.user.theme);
      showNotification(t('auth.login.twoFactorSuccess') || 'Login successful!', 'success');
      setTimeout(() => {
        window.location.href = returnPathFromSearch(window.location.search);
      }, 1000);
      return;
    }

    if (response.status === 429) {
      setChallengeError(rateLimitErrorMessage(response, data));
      const codeInput = document.getElementById('totp-challenge-code') as HTMLInputElement | null;
      codeInput?.focus();
      return;
    }

    if (response.status === 410) {
      showNotification(
        t('auth.login.twoFactorExpired') || 'Your session expired. Please log in again.',
        'error'
      );
      resetToPasswordStep();
      return;
    }

    setChallengeError(
      response.status >= 500
        ? t('auth.login.serverError') || 'Server error. Please try again later.'
        : t('auth.login.twoFactorInvalidCode') || 'Incorrect code. Please try again.'
    );
    const codeInput = document.getElementById('totp-challenge-code') as HTMLInputElement | null;
    codeInput?.focus();
  } catch (error) {
    reportError('auth', '2fa-challenge', error);
    setChallengeError(t('messages.error') || 'An error occurred');
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = t('auth.login.twoFactorVerifyButton') || 'Verify';
    }
  }
}

function setupTwoFactorChallengeForm(): void {
  const form = document.getElementById('totp-challenge-form');
  if (!form) return;

  form.addEventListener('submit', handleTwoFactorChallengeSubmit);
  document.getElementById('totp-challenge-back')?.addEventListener('click', () => {
    resetToPasswordStep();
  });
}

function clearLoginFieldError(inputId: string, errorId: string): void {
  showError(document.getElementById(errorId), '');
  liveValidationState.set(inputId, false);
  document.getElementById(inputId)?.setAttribute('aria-invalid', 'false');
}

async function handleLoginSubmit(event: Event): Promise<void> {
  event.preventDefault();
  clearAllErrors();
  const form = document.getElementById('login-form') as HTMLFormElement | null;
  clearLoginFormError();
  clearLoginFieldError('username-or-email', 'username-error');
  clearLoginFieldError('password', 'password-error');
  hideElement(document.getElementById('account-locked-message'));
  // Re-affirm what has been entered: never clear username/password on failure.
  const validationErrors: FormValidationError[] = [];

  const usernameOrEmail = getInputValue('username-or-email').trim();
  const password = getInputValue('password');
  const rememberMe = getCheckboxValue('remember-me');

  if (!usernameOrEmail) {
    addFieldError(
      validationErrors,
      'username-or-email',
      'username-error',
      t('auth.login.usernameRequired') || 'Username or email is required'
    );
  }

  if (!password) {
    addFieldError(
      validationErrors,
      'password',
      'password-error',
      t('auth.login.passwordRequired') || 'Please enter your password'
    );
  }

  if (validationErrors.length > 0) {
    (document.getElementById(validationErrors[0]?.inputId ?? '') as HTMLElement | null)?.focus();
    return;
  }

  const submitButton = form?.querySelector('button[type="submit"]') as HTMLButtonElement | null;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = t('messages.loading') || 'Loading...';
  }

  try {
    const response = await fetch(`${API_BASE}/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username_or_email: usernameOrEmail,
        password,
        remember_me: rememberMe,
      }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      user?: { theme?: string };
      challenge_token?: string;
      enrollment_required?: boolean;
    } & ErrorResponseShape;

    if (response.ok && data.challenge_token) {
      // 2FA-enabled account: no session yet, complete via the challenge step.
      showTwoFactorChallengeStep(data.challenge_token, rememberMe);
      return;
    }

    if (response.ok) {
      if (!data.access_token || !data.refresh_token) {
        showNotification(t('messages.error') || 'An error occurred', 'error');
        return;
      }
      storeAuthTokens(data.access_token, data.refresh_token, rememberMe);
      // Persist the account theme for the target page without repainting the current screen.
      if (data.user?.theme) window.storePromptVaultTheme?.(data.user.theme);

      if (data.enrollment_required) {
        // Admin-enforced 2FA policy (US4): a session exists, but the user
        // must complete enrollment before reaching the rest of the app.
        showEnrollmentRequiredInterstitial();
        return;
      }

      showNotification(t('auth.login.success') || 'Login successful!', 'success');

      setTimeout(() => {
        window.location.href = returnPathFromSearch(window.location.search);
      }, 1000);
    } else {
      showLoginFormError(loginFailureMessage(response, data));
    }
  } catch (error) {
    reportError('auth', 'login', error);
    showLoginFormError(
      t('auth.login.networkError') || 'Network error. Please check your connection and try again.'
    );
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = t('auth.login.loginButton') || 'Login';
    }
  }
}

async function handleRegisterSubmit(event: Event): Promise<void> {
  event.preventDefault();
  clearAllErrors();
  const form = document.getElementById('register-form') as HTMLFormElement | null;
  resetFormAccessibilityState(
    form,
    ['username', 'email', 'password', 'confirm-password'],
    'register-error-summary'
  );

  const username = getInputValue('username').trim();
  const email = getInputValue('email').trim();
  const password = getInputValue('password');
  const confirmPassword = getInputValue('confirm-password');

  const validationErrors: FormValidationError[] = [];

  if (!username || username.length < 3 || username.length > 50) {
    addFieldError(
      validationErrors,
      'username',
      'username-error',
      t('auth.register.usernameInvalid') || 'Username must be 3-50 characters'
    );
  }

  if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
    addFieldError(
      validationErrors,
      'username',
      'username-error',
      t('auth.register.usernamePattern') ||
        'Username can only contain letters, numbers, underscore, and hyphen'
    );
  }

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    addFieldError(
      validationErrors,
      'email',
      'email-error',
      t('auth.register.emailInvalid') || 'Invalid email address'
    );
  }

  const { checks } = checkPasswordStrength(password);
  if (!Object.values(checks).every((value) => value)) {
    addFieldError(
      validationErrors,
      'password',
      'password-error',
      t('auth.register.passwordPolicy') || 'Password does not meet requirements'
    );
  }

  if (password !== confirmPassword) {
    addFieldError(
      validationErrors,
      'confirm-password',
      'confirm-password-error',
      t('auth.register.passwordMismatch') || 'Passwords do not match'
    );
  }

  if (validationErrors.length > 0) {
    renderErrorSummary('register-error-summary', validationErrors);
    return;
  }

  const submitButton = form?.querySelector('button[type="submit"]') as HTMLButtonElement | null;
  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = t('messages.loading') || 'Loading...';
  }

  try {
    const response = await fetch(`${API_BASE}/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        username,
        email,
        password,
        confirm_password: confirmPassword,
      }),
    });

    const data = (await response.json()) as {
      access_token?: string;
      refresh_token?: string;
      user?: { theme?: string };
    } & ErrorResponseShape;
    const errorMessage = errorMessageFromResponse(data);

    if (response.ok) {
      if (!data.access_token || !data.refresh_token) {
        showNotification(t('messages.error') || 'An error occurred', 'error');
        return;
      }
      localStorage.setItem('access_token', data.access_token);
      localStorage.setItem('refresh_token', data.refresh_token);
      // Persist the account theme for the target page without repainting the current screen.
      if (data.user?.theme) window.storePromptVaultTheme?.(data.user.theme);

      showNotification(t('auth.register.success') || 'Registration successful!', 'success');

      setTimeout(() => {
        window.location.href = returnPathFromSearch(window.location.search);
      }, 1000);
    } else if (errorMessage) {
      if (errorMessage.includes('username')) {
        addFieldError(validationErrors, 'username', 'username-error', errorMessage);
      } else if (errorMessage.includes('email')) {
        addFieldError(validationErrors, 'email', 'email-error', errorMessage);
      } else if (errorMessage.includes('password')) {
        addFieldError(validationErrors, 'password', 'password-error', errorMessage);
      } else {
        showNotification(errorMessage, 'error');
      }
      renderErrorSummary('register-error-summary', validationErrors);
    } else {
      showNotification(t('messages.error') || 'An error occurred', 'error');
    }
  } catch (error) {
    reportError('auth', 'register', error);
    showNotification(t('messages.error') || 'An error occurred', 'error');
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = t('auth.register.registerButton') || 'Register';
    }
  }
}

function setupLoginForm(): void {
  const form = document.getElementById('login-form');
  if (!form) return;

  setupPasswordToggle('toggle-password', 'password');
  form.addEventListener('submit', handleLoginSubmit);
  setupTwoFactorChallengeForm();

  // Live validation (T-ACC025): required fields.
  attachRequiredLiveValidation(
    'username-or-email',
    'username-error',
    () => t('auth.login.usernameRequired') || 'Username or email is required'
  );
  attachRequiredLiveValidation(
    'password',
    'password-error',
    () => t('auth.login.passwordRequired') || 'Please enter your password'
  );

  // Typing clears any stale form-level banner so it never outlives a retry.
  ['username-or-email', 'password'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', () => {
      clearLoginFormError();
      clearLoginFieldError(id, id === 'password' ? 'password-error' : 'username-error');
    });
  });
}

function setupRegisterForm(): void {
  const form = document.getElementById('register-form');
  if (!form) return;

  setupPasswordToggle('toggle-password', 'password');
  setupPasswordToggle('toggle-confirm-password', 'confirm-password');

  const passwordInput = document.getElementById('password') as HTMLInputElement | null;
  if (passwordInput) {
    passwordInput.addEventListener('input', () => {
      updatePasswordStrength(passwordInput.value);
    });
  }

  form.addEventListener('submit', handleRegisterSubmit);

  // Live validation (T-ACC025): required + password confirmation.
  attachRequiredLiveValidation(
    'username',
    'username-error',
    t('validation.required') || 'This field is required.'
  );
  attachRequiredLiveValidation(
    'email',
    'email-error',
    t('validation.required') || 'This field is required.'
  );
  attachRequiredLiveValidation(
    'password',
    'password-error',
    t('validation.required') || 'This field is required.'
  );
  attachRequiredLiveValidation(
    'confirm-password',
    'confirm-password-error',
    t('validation.required') || 'This field is required.'
  );

  const confirmPasswordInput = document.getElementById(
    'confirm-password'
  ) as HTMLInputElement | null;
  const passwordConfirmCheck = () => {
    const password = (document.getElementById('password') as HTMLInputElement | null)?.value ?? '';
    const confirm = confirmPasswordInput?.value ?? '';
    if (!confirm.trim()) {
      return;
    }
    if (password && confirm && password !== confirm) {
      setLiveError(
        'confirm-password',
        'confirm-password-error',
        t('auth.register.passwordMismatch') || 'Passwords do not match'
      );
    } else if (password && confirm) {
      clearLiveError('confirm-password', 'confirm-password-error');
    }
  };

  confirmPasswordInput?.addEventListener('input', passwordConfirmCheck);
  passwordInput?.addEventListener('input', passwordConfirmCheck);
}

/**
 * Check whether the browser has a stored access token indicating an active
 * session. Used to redirect already-authenticated users away from the login
 * page when it is restored from the back/forward cache (bfcache).
 *
 * Tokens are stored in localStorage (remember me) or sessionStorage by the
 * login/register flow.
 */
function hasStoredAccessToken(): boolean {
  return Boolean(localStorage.getItem('access_token') || sessionStorage.getItem('access_token'));
}

/**
 * Redirect already-authenticated users away from auth pages.
 *
 * When a user presses the browser "back" button after logging in, the login
 * page may be restored from the bfcache (or from the HTTP cache) without
 * hitting the server. Without this guard, the user would see the login form
 * again even though their session is still valid. The server-side redirect
 * handles fresh navigations; this complements it for client-side restoration.
 *
 * A stored access token alone does not mean the session is still valid: it
 * may have expired without ever being cleared (that normally only happens
 * via a 401 from apiFetch, which never runs if the user lands here directly).
 * If the server-side home() redirect rejected an expired cookie and sent the
 * user here, blindly trusting localStorage would redirect straight back to
 * "/", which the server would reject again — an infinite loop. So verify the
 * session by attempting a token refresh first, and clear stale tokens if it
 * fails instead of redirecting.
 */
async function redirectIfAuthenticated(): Promise<void> {
  if (!hasStoredAccessToken()) {
    return;
  }
  if (await refreshTokens()) {
    window.location.replace(returnPathFromSearch(window.location.search));
  } else {
    clearStoredTokens();
  }
}

/** Keep the return address when moving between the sign-in and register pages. */
function carryReturnPath(): void {
  const next = returnPathFromSearch(window.location.search);
  if (next === '/') return;
  document
    .querySelectorAll<HTMLAnchorElement>('a[href="/auth/login"], a[href="/auth/register"]')
    .forEach((link) => {
      link.href = `${link.getAttribute('href')}?next=${encodeURIComponent(next)}`;
    });
}

function initializeAuthPage(): void {
  // Guard against bfcache restoration showing the login page to an
  // already-authenticated user (fixes "previous page" history navigation).
  void redirectIfAuthenticated();
  window.addEventListener('pageshow', (event) => {
    // event.persisted is true when the page is restored from the bfcache.
    if (event.persisted) {
      void redirectIfAuthenticated();
    }
  });

  updateStaticTranslations();
  carryReturnPath();
  initSecondaryNav({ component: 'auth' });

  if (document.getElementById('login-form')) {
    setupLoginForm();
  } else if (document.getElementById('register-form')) {
    setupRegisterForm();
  }

  hideElement(document.getElementById('account-locked-message'));
}

// Exposed for tests / debugging in non-module contexts.
export const __internal = {
  showTwoFactorChallengeStep,
  resetToPasswordStep,
  handleTwoFactorChallengeSubmit,
  handleLoginSubmit,
  setupLoginForm,
  showEnrollmentRequiredInterstitial,
  rateLimitErrorMessage,
  loginFailureMessage,
  getPendingChallengeToken: () => pendingChallengeToken,
};

initI18n(() => {
  try {
    initializeAuthPage();
  } catch (error) {
    reportError('auth', 'initialize', error);
  }
});
