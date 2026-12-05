/**
 * Behavioral tests for LoginPage (Rescue App).
 *
 * Covers the cookies-policy promise: an unauthenticated visitor on the
 * login page can re-open the cookie banner from the page chrome.
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import { renderWithProviders, screen, userEvent } from '../test-utils';
import { COOKIE_CONSENT_STORAGE_KEY } from '@adopt-dont-shop/lib.legal';
import LoginPage from './LoginPage';

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return {
    ...actual,
    AuthLayout: ({
      title,
      subtitle,
      children,
      footer,
    }: {
      title: string;
      subtitle?: string;
      children: React.ReactNode;
      footer?: React.ReactNode;
    }) => (
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
        <div>{children}</div>
        {footer && <div>{footer}</div>}
      </div>
    ),
    LoginForm: ({
      showForgotPassword,
      onForgotPassword,
      helperText,
    }: {
      showForgotPassword?: boolean;
      onForgotPassword?: () => void;
      helperText?: React.ReactNode;
    }) => (
      <div data-testid="login-form">
        {helperText}
        {showForgotPassword && onForgotPassword && (
          <button onClick={onForgotPassword}>Forgot your password?</button>
        )}
      </div>
    ),
  };
});

describe('Rescue LoginPage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('clears the stored consent record when the "Manage cookies" link is clicked', async () => {
    window.localStorage.setItem(
      COOKIE_CONSENT_STORAGE_KEY,
      JSON.stringify({
        cookiesVersion: '2026-05-09-v1',
        analyticsConsent: true,
        acceptedAt: '2026-05-10T00:00:00.000Z',
      })
    );

    renderWithProviders(<LoginPage />);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Manage cookies' }));

    expect(window.localStorage.getItem(COOKIE_CONSENT_STORAGE_KEY)).toBeNull();
  });

  it('offers "Forgot your password?", leading to this app’s reset page', async () => {
    window.history.pushState({}, '', '/login');
    renderWithProviders(<LoginPage />);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Forgot your password?' }));

    expect(window.location.pathname).toBe('/forgot-password');
  });

  it('points new rescues to registration and invited staff to their email, without app jargon', () => {
    renderWithProviders(<LoginPage />);

    expect(screen.getByRole('link', { name: 'Register your rescue' })).toHaveAttribute(
      'href',
      '/register-rescue'
    );
    expect(screen.getByText(/open the link in your invitation email/i)).toBeInTheDocument();
    expect(screen.queryByText(/client app|admin app/i)).not.toBeInTheDocument();
  });
});
