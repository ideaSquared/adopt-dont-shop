/**
 * Behavioral tests for LoginPage (Admin App)
 *
 * Tests admin-facing behavior:
 * - Page renders as the Admin Portal (not a generic login page)
 * - Page shows the correct subtitle for system administration
 * - Helper text clarifies this app is for admins only, not adopters/rescue staff
 * - Footer provides a link for requesting admin access
 * - Successful login navigates to the intended page
 * - Forgot password navigates to the forgot-password route
 */

import { vi, describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { renderWithProviders, screen } from '../test-utils';
import userEvent from '@testing-library/user-event';
import { COOKIE_CONSENT_STORAGE_KEY } from '@adopt-dont-shop/lib.legal';
import { LoginPage } from '../pages/LoginPage';

// ── Module mocks ──────────────────────────────────────────────────────────────

vi.mock('@adopt-dont-shop/lib.auth', async importOriginal => ({
  // Keep the real isSafeRedirectPath so the redirect guard is exercised end to end.
  ...(await importOriginal<typeof import('@adopt-dont-shop/lib.auth')>()),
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
      {subtitle && <p data-testid='subtitle'>{subtitle}</p>}
      <div data-testid='auth-content'>{children}</div>
      {footer && <div data-testid='auth-footer'>{footer}</div>}
    </div>
  ),
  LoginForm: ({
    onSuccess,
    showForgotPassword,
    onForgotPassword,
    helperText,
  }: {
    onSuccess: () => void;
    showForgotPassword?: boolean;
    onForgotPassword?: () => void;
    helperText?: React.ReactNode;
  }) => (
    <div>
      <button onClick={onSuccess}>Sign In</button>
      {showForgotPassword && onForgotPassword && (
        <button onClick={onForgotPassword}>Forgot Password</button>
      )}
      {helperText && <div data-testid='helper-text'>{helperText}</div>}
    </div>
  ),
  useAuth: vi.fn(() => ({ isAuthenticated: false, isLoading: false, user: null })),
}));

// Capture navigate calls to verify routing behaviour
const mockNavigate = vi.fn();
vi.mock('react-router', async importOriginal => {
  const actual = await importOriginal<typeof import('react-router')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useLocation: () => ({ state: null, pathname: '/login' }),
  };
});

beforeAll(() => {
  mockNavigate.mockClear();
});

afterAll(() => {
  vi.clearAllMocks();
});

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('Login page', () => {
  describe('page identity', () => {
    it('identifies itself as the Admin Portal', () => {
      renderWithProviders(<LoginPage />);
      expect(screen.getByText('Admin Portal')).toBeInTheDocument();
    });

    it('shows system administration as the subtitle', () => {
      renderWithProviders(<LoginPage />);
      expect(screen.getByText('System administration and management')).toBeInTheDocument();
    });
  });

  describe('access request prompt', () => {
    it('asks if the visitor needs an admin account', () => {
      renderWithProviders(<LoginPage />);
      expect(screen.getByText('Need an admin account?')).toBeInTheDocument();
    });

    it('provides a link to request admin access', () => {
      renderWithProviders(<LoginPage />);
      const link = screen.getByRole('link', { name: /request access/i });
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute('href', '/register');
    });
  });

  describe('audience guidance', () => {
    it('states this app is for administrators only', () => {
      renderWithProviders(<LoginPage />);
      expect(screen.getByText(/administrators only/i)).toBeInTheDocument();
    });

    it('mentions the Client App for pet adopters', () => {
      renderWithProviders(<LoginPage />);
      expect(screen.getByText(/client app/i)).toBeInTheDocument();
    });

    it('mentions the Rescue App for rescue staff', () => {
      renderWithProviders(<LoginPage />);
      expect(screen.getByText(/rescue app/i)).toBeInTheDocument();
    });
  });

  describe('links to the other apps', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('links Client App and Rescue App when their URLs are configured', () => {
      vi.stubEnv('VITE_CLIENT_APP_URL', 'https://adopt.example.org');
      vi.stubEnv('VITE_RESCUE_APP_URL', 'https://rescue.example.org');
      renderWithProviders(<LoginPage />);

      expect(screen.getByRole('link', { name: 'Client App' })).toHaveAttribute(
        'href',
        'https://adopt.example.org/'
      );
      expect(screen.getByRole('link', { name: 'Rescue App' })).toHaveAttribute(
        'href',
        'https://rescue.example.org/'
      );
    });

    it('keeps plain text, with no link, when a URL is not configured', () => {
      vi.stubEnv('VITE_CLIENT_APP_URL', '');
      vi.stubEnv('VITE_RESCUE_APP_URL', '');
      renderWithProviders(<LoginPage />);

      expect(screen.getByText(/client app/i)).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Client App' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Rescue App' })).not.toBeInTheDocument();
    });

    it('does not link a value that is not a web address', () => {
      vi.stubEnv('VITE_CLIENT_APP_URL', 'javascript:alert(1)');
      renderWithProviders(<LoginPage />);

      expect(screen.queryByRole('link', { name: 'Client App' })).not.toBeInTheDocument();
    });
  });

  describe('navigation', () => {
    it('navigates to the home page after successful login', async () => {
      const user = userEvent.setup();
      mockNavigate.mockClear();

      renderWithProviders(<LoginPage />);
      await user.click(screen.getByRole('button', { name: /sign in/i }));

      expect(mockNavigate).toHaveBeenCalledWith('/', { replace: true });
    });

    it('navigates to forgot-password when forgot password is clicked', async () => {
      const user = userEvent.setup();
      mockNavigate.mockClear();

      renderWithProviders(<LoginPage />);
      await user.click(screen.getByRole('button', { name: /forgot password/i }));

      expect(mockNavigate).toHaveBeenCalledWith('/forgot-password');
    });
  });

  describe('cookie preferences', () => {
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
  });
});
