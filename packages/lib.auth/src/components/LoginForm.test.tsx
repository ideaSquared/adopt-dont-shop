import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ApiError,
  AuthenticationError,
  AuthorizationError,
  NetworkError,
} from '@adopt-dont-shop/lib.api';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AuthContext, type AuthContextType } from '../contexts/AuthContext';
import { authService } from '../services/auth-service';
import { WrongAppError } from '../errors';
import { LoginForm } from './LoginForm';

const buildAuthValue = (overrides: Partial<AuthContextType> = {}): AuthContextType => ({
  user: null,
  isAuthenticated: false,
  isLoading: false,
  isInitializing: false,
  login: vi.fn(),
  loginWithPasskey: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  updateProfile: vi.fn(),
  refreshUser: vi.fn(),
  ...overrides,
});

const renderLoginForm = (value: AuthContextType = buildAuthValue()) =>
  render(
    <AuthContext.Provider value={value}>
      <LoginForm />
    </AuthContext.Provider>
  );

describe('LoginForm autocomplete attributes', () => {
  it('marks the email field as the username for password managers', () => {
    renderLoginForm();

    const emailInput = screen.getByPlaceholderText(/enter your email/i);

    expect(emailInput).toHaveAttribute('autocomplete', 'username');
  });

  it('marks the password field as the current password so managers fill it', () => {
    renderLoginForm();

    const passwordInput = screen.getByPlaceholderText(/enter your password/i);

    expect(passwordInput).toHaveAttribute('autocomplete', 'current-password');
  });
});

describe('LoginForm 2FA token field [C2-2]', () => {
  // Step into the 2FA state by stubbing login to throw the well-known
  // "two-factor required" error the form keys on, then exercise the
  // hex backup-code path. The 16-char hex codes the backend issues must
  // survive a paste without being truncated to 8 chars.
  const enter2faMode = async () => {
    const user = userEvent.setup();
    const login = vi.fn().mockRejectedValue(new Error('Two-factor authentication code required'));

    renderLoginForm(buildAuthValue({ login }));

    await user.type(screen.getByPlaceholderText(/enter your email/i), 'a@b.com');
    await user.type(screen.getByPlaceholderText(/enter your password/i), 'password');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByPlaceholderText('000000')).toBeInTheDocument();
    });

    return { user };
  };

  it('preserves the full 16-char hex backup code the user pastes', async () => {
    const { user } = await enter2faMode();

    const token = screen.getByPlaceholderText('000000');
    const backupCode = '0123456789abcdef';

    await user.click(token);
    await user.paste(backupCode);

    expect(token).toHaveValue(backupCode);
  });
});

describe('LoginForm email-verification prompt [ADS-871]', () => {
  // Step into the verify-email state by stubbing login to throw the
  // well-known "email verification required" error the form keys on. The
  // form then shows the verify prompt with a resend action instead of a
  // session — mirroring the 2FA flow.
  const enterVerifyEmailMode = async () => {
    const user = userEvent.setup();
    const login = vi.fn().mockRejectedValue(new Error('Email verification required'));

    renderLoginForm(buildAuthValue({ login }));

    await user.type(screen.getByPlaceholderText(/enter your email/i), 'fresh@b.com');
    await user.type(screen.getByPlaceholderText(/enter your password/i), 'password');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByText(/please verify your email/i)).toBeInTheDocument();
    });

    return { user };
  };

  it('shows the verify-email prompt instead of logging in', async () => {
    await enterVerifyEmailMode();

    expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /resend verification email/i })).toBeInTheDocument();
  });

  it('resends the verification email for the entered address', async () => {
    const resendSpy = vi.spyOn(authService, 'resendVerification').mockResolvedValue();
    const { user } = await enterVerifyEmailMode();

    await user.click(screen.getByRole('button', { name: /resend verification email/i }));

    expect(resendSpy).toHaveBeenCalledWith('fresh@b.com');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /verification email sent/i })).toBeInTheDocument();
    });
    resendSpy.mockRestore();
  });
});

describe('LoginForm async error announcement [C2-7]', () => {
  it('exposes the form-level error in a role="alert" live region', async () => {
    const user = userEvent.setup();
    const login = vi.fn().mockRejectedValue(new AuthenticationError('unauthenticated'));

    renderLoginForm(buildAuthValue({ login }));

    await user.type(screen.getByPlaceholderText(/enter your email/i), 'a@b.com');
    await user.type(screen.getByPlaceholderText(/enter your password/i), 'wrong');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    const alert = await waitFor(() => screen.getByRole('alert'));
    expect(alert).toHaveTextContent(/email or password is incorrect/i);
    expect(alert).toHaveAttribute('aria-live', 'assertive');
  });
});

describe('LoginForm failed sign-in messages', () => {
  const failSignInWith = async (failure: Error) => {
    const user = userEvent.setup();
    const login = vi.fn().mockRejectedValue(failure);

    renderLoginForm(buildAuthValue({ login }));

    await user.type(screen.getByPlaceholderText(/enter your email/i), 'a@b.com');
    await user.type(screen.getByPlaceholderText(/enter your password/i), 'wrong');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    return waitFor(() => screen.getByRole('alert'));
  };

  const RAW_GATEWAY_CODES = [
    'unauthenticated',
    'forbidden',
    'rate_limited',
    'internal_error',
    'request_failed',
  ];

  it.each([
    [
      'wrong credentials (401)',
      new AuthenticationError('unauthenticated'),
      "Email or password is incorrect. If you've just signed up, check your inbox for the verification link.",
    ],
    [
      'too many attempts (429)',
      new ApiError('rate_limited', 429),
      'Too many sign-in attempts. Wait a few minutes and try again.',
    ],
    [
      'a blocked account (403)',
      new AuthorizationError('forbidden'),
      "This account can't sign in right now. Contact support if you think this is wrong.",
    ],
    [
      'a server error (500)',
      new ApiError('internal_error', 500),
      'Sign-in failed. Please try again.',
    ],
    ['a network failure', new NetworkError('Failed to fetch'), 'Sign-in failed. Please try again.'],
    ['an unrecognised failure', new Error('boom'), 'Sign-in failed. Please try again.'],
    [
      'an account that belongs to a different app',
      new WrongAppError(
        'This app is for admin and moderator users only. As a adopter, please use the Client App.'
      ),
      'This app is for admin and moderator users only. As a adopter, please use the Client App.',
    ],
  ])('shows a plain-English message for %s', async (_case, failure, expected) => {
    const alert = await failSignInWith(failure);

    expect(alert).toHaveTextContent(expected);
    RAW_GATEWAY_CODES.forEach((code) => {
      expect(alert).not.toHaveTextContent(code);
    });
  });
});

describe('LoginForm submit button', () => {
  it('stays enabled while the fields are empty, so the form can say what is missing', () => {
    renderLoginForm();

    expect(screen.getByRole('button', { name: /sign in/i })).toBeEnabled();
  });

  it('shows an error under each empty field on submit and does not try to log in', async () => {
    const user = userEvent.setup();
    const login = vi.fn();
    renderLoginForm(buildAuthValue({ login }));

    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(login).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText(/enter your email/i)).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    expect(screen.getByPlaceholderText(/enter your password/i)).toHaveAttribute(
      'aria-invalid',
      'true'
    );
  });

  it('is disabled while a sign-in is in progress', () => {
    renderLoginForm(buildAuthValue({ isLoading: true }));

    expect(screen.getByRole('button', { name: /signing in/i })).toBeDisabled();
  });
});

describe('LoginForm passkey sign-in', () => {
  const passkeyButton = () => screen.queryByRole('button', { name: 'Sign in with a passkey' });

  // What the form checks for: a browser with the WebAuthn API.
  const stubPasskeyBrowser = () => vi.stubGlobal('PublicKeyCredential', class {});

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is not offered by a browser without passkey support', () => {
    renderLoginForm();
    expect(passkeyButton()).not.toBeInTheDocument();
  });

  it('signs in without an email or password', async () => {
    stubPasskeyBrowser();
    const loginWithPasskey = vi.fn().mockResolvedValue(undefined);
    const onSuccess = vi.fn();
    render(
      <AuthContext.Provider value={buildAuthValue({ loginWithPasskey })}>
        <LoginForm onSuccess={onSuccess} />
      </AuthContext.Provider>
    );

    await userEvent.click(screen.getByRole('button', { name: 'Sign in with a passkey' }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  });

  it.each([
    [
      'cancelled prompt',
      Object.assign(new Error('x'), { name: 'NotAllowedError' }),
      /was cancelled/i,
    ],
    ['removed passkey', new AuthenticationError('invalid passkey'), /that passkey didn't work/i],
    ['wrong app', new WrongAppError('Please use the Rescue App.'), /use the Rescue App/],
  ])('explains a %s and keeps the password form', async (_case, failure, message) => {
    stubPasskeyBrowser();
    renderLoginForm(buildAuthValue({ loginWithPasskey: vi.fn().mockRejectedValue(failure) }));

    await userEvent.click(screen.getByRole('button', { name: 'Sign in with a passkey' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/enter your password/i)).toBeInTheDocument();
  });
});
