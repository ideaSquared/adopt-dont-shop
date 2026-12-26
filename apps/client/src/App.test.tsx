import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

// Capture the userId prop NotificationsProvider receives, so we can assert
// that App.tsx wires user.userId from useAuth() through to it. Mocking the
// provider keeps this test focused on the wiring, not the provider's internals
// (those have their own behaviour tests).
const notificationsProviderUserIdSpy = vi.fn<(userId: string | undefined) => void>();

vi.mock('@/contexts/NotificationsContext', () => ({
  NotificationsProvider: ({ children, userId }: { children: ReactNode; userId?: string }) => {
    notificationsProviderUserIdSpy(userId);
    return <>{children}</>;
  },
}));

// Stub the other context providers so App can render without their full deps.
vi.mock('@/services/libraryServices', () => ({
  permissionsService: { getUserPermissions: vi.fn().mockResolvedValue([]), clearCache: vi.fn() },
}));
vi.mock('@/contexts/ChatContext', () => ({
  ChatProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/contexts/FavoritesContext', () => ({
  FavoritesProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

// AppShell pulls in heavy navigation/chat dependencies; replace it with a
// minimal pass-through that renders the nested route via <Outlet />.
vi.mock('./components/layout/AppShell', async () => {
  const { Outlet } = await import('react-router');
  return { AppShell: () => <Outlet /> };
});
vi.mock('./components/layout/PublicAuthLayout', async () => {
  const { Outlet } = await import('react-router');
  return { PublicAuthLayout: () => <Outlet /> };
});
vi.mock('./components/layout/RefereeLayout', async () => {
  const { Outlet } = await import('react-router');
  return { RefereeLayout: () => <Outlet /> };
});

vi.mock('./components/dev/DevLoginPanel', () => ({
  DevLoginPanel: () => null,
}));

// ADS-497: replace the legal modal + cookie banner with sentinels so the
// App-level wiring tests don't pull in their network behaviour.
vi.mock('@adopt-dont-shop/lib.legal', () => ({
  LegalReacceptanceModal: () => <div data-testid='legal-reacceptance-modal-sentinel' />,
  CookieBanner: () => <div data-testid='cookie-banner-sentinel' />,
  attachStoredCookieConsent: vi.fn(),
}));

// Stable mock for useAuth that we can reconfigure per test.
const useAuthMock = vi.fn();
vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return {
    ...actual,
    useAuth: () => useAuthMock(),
    PermissionsProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
    // ADS-627 also stub the auth forms so the cookie-banner test's
    // `initialEntries: ['/login']` doesn't render the real LoginForm —
    // its relative `../hooks/useAuth` import bypasses the mock above
    // and demands an AuthProvider. Sibling test files (LoginPage.test,
    // RegisterPage.test) preload the LoginPage module, so when run
    // together the lazy <LoginPage /> resolves synchronously and the
    // form would otherwise crash this suite.
    LoginForm: () => null,
    RegisterForm: () => null,
  };
});

vi.mock('@/pages/FosterRequestPage', () => ({
  FosterRequestPage: () => <div data-testid='foster-request-page-sentinel' />,
}));

vi.mock('@/pages/ReferenceResponsePage', () => ({
  ReferenceResponsePage: () => <div data-testid='reference-response-page-sentinel' />,
}));

import App from './App';

const baseAuth = {
  isLoading: false,
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  updateProfile: vi.fn(),
  refreshUser: vi.fn(),
};

afterEach(() => {
  notificationsProviderUserIdSpy.mockClear();
  useAuthMock.mockReset();
});

const renderApp = (path = '/login') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );

describe('App notifications wiring', () => {
  it('passes undefined userId to NotificationsProvider when no user is authenticated', async () => {
    useAuthMock.mockReturnValue({ ...baseAuth, user: null, isAuthenticated: false });

    renderApp();

    await waitFor(() => {
      expect(notificationsProviderUserIdSpy).toHaveBeenCalled();
    });
    expect(notificationsProviderUserIdSpy).toHaveBeenLastCalledWith(undefined);
  });

  it('passes user.userId to NotificationsProvider when AuthProvider has an authenticated user', async () => {
    useAuthMock.mockReturnValue({
      ...baseAuth,
      user: {
        userId: 'user-abc',
        email: 'a@b.c',
        firstName: 'A',
        lastName: 'B',
        userType: 'adopter',
      },
      isAuthenticated: true,
    });

    renderApp();

    await waitFor(() => {
      expect(notificationsProviderUserIdSpy).toHaveBeenCalled();
    });
    expect(notificationsProviderUserIdSpy).toHaveBeenLastCalledWith('user-abc');
  });
});

describe('App placement request link', () => {
  // The path services/notifications links to (buildFosterRequestSentCreate).
  it('opens the foster reply page at /foster/requests/:requestId', async () => {
    useAuthMock.mockReturnValue({ ...baseAuth, user: null, isAuthenticated: false });

    renderApp('/foster/requests/req-1');

    expect(await screen.findByTestId('foster-request-page-sentinel')).toBeInTheDocument();
  });
});

describe('App referee link', () => {
  // The path services/applications emails (REFERENCE_RESPONSE_PATH).
  it('opens the reference form at /reference-response/:token without signing in', async () => {
    useAuthMock.mockReturnValue({ ...baseAuth, user: null, isAuthenticated: false });

    renderApp('/reference-response/token-1');

    expect(await screen.findByTestId('reference-response-page-sentinel')).toBeInTheDocument();
  });
});

describe('App [ADS-497 slice 5] cookie banner wiring', () => {
  it('mounts the CookieBanner alongside the LegalReacceptanceModal', async () => {
    useAuthMock.mockReturnValue({ ...baseAuth, user: null, isAuthenticated: false });

    renderApp();

    // ADS-669 lazy-loaded the legal UI; both sentinels mount under a
    // single Suspense boundary that resolves off one module load.
    expect(await screen.findByTestId('cookie-banner-sentinel')).toBeInTheDocument();
    expect(screen.getByTestId('legal-reacceptance-modal-sentinel')).toBeInTheDocument();
  });
});
