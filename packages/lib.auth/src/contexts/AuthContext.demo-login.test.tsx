// @vitest-environment-options {"url": "https://staging-rescue.adoptdontshop.app/login"}
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type User } from '../types';

const mockAuthService = vi.hoisted(() => ({
  login: vi.fn(),
  logout: vi.fn(),
  isAuthenticated: vi.fn(),
  getProfile: vi.fn(),
  clearTokens: vi.fn(),
}));

vi.mock('../services/auth-service', () => ({
  authService: mockAuthService,
  AuthService: vi.fn(),
}));

vi.mock('@adopt-dont-shop/lib.api', () => ({
  apiService: {
    updateConfig: vi.fn(),
    clearCsrfToken: vi.fn(),
    setRefreshHandler: vi.fn(),
  },
}));

const mockToastError = vi.hoisted(() => vi.fn());
vi.mock('@adopt-dont-shop/lib.components', () => ({
  toast: { error: mockToastError, warning: vi.fn() },
}));

import { AuthProvider } from './AuthContext';
import { useAuth } from '../hooks/useAuth';

const EMAIL = 'demo-a1b2c3d4e5@example.com';

const owner: User = {
  userId: 'user-owner',
  email: EMAIL,
  firstName: 'Demo',
  lastName: 'Owner',
  emailVerified: true,
  userType: 'rescue_staff',
  status: 'active',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const SignedInAs = () => {
  const { user, isInitializing } = useAuth();
  if (isInitializing) {
    return <p>Loading</p>;
  }
  return <p>{user === null ? 'Signed out' : `Signed in as ${user.email}`}</p>;
};

const renderAt = (fragment: string) => {
  window.history.replaceState(null, '', `/login?redirect=%2Fpets${fragment}`);
  render(
    <AuthProvider allowedUserTypes={['rescue_staff']} appType="rescue">
      <SignedInAs />
    </AuthProvider>
  );
};

const demoFragment = `#${new URLSearchParams({ 'demo-email': EMAIL, 'demo-password': 'pw-1' })}`;

// The staging simulator opens an app with a demo account's login after the # (utils/demo-login.ts).
describe('signing in from a staging simulator link', () => {
  beforeEach(() => {
    let signedIn = false;
    mockAuthService.login.mockImplementation(async () => {
      signedIn = true;
    });
    mockAuthService.isAuthenticated.mockImplementation(() => signedIn);
    mockAuthService.getProfile.mockResolvedValue(owner);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('signs in as the demo account and takes its login out of the address', async () => {
    renderAt(demoFragment);

    expect(await screen.findByText(`Signed in as ${EMAIL}`)).toBeInTheDocument();
    expect(mockAuthService.login).toHaveBeenCalledWith({ email: EMAIL, password: 'pw-1' });
    expect(window.location.href).toBe(
      'https://staging-rescue.adoptdontshop.app/login?redirect=%2Fpets'
    );
  });

  it('says why when the sign-in is refused, and stays signed out', async () => {
    mockAuthService.login.mockRejectedValue(new Error('Invalid credentials'));
    renderAt(demoFragment);

    expect(await screen.findByText('Signed out')).toBeInTheDocument();
    expect(mockToastError).toHaveBeenCalledWith(
      `Could not sign in as ${EMAIL}: Invalid credentials`
    );
    expect(window.location.hash).toBe('');
  });

  it('does nothing without a demo login in the address', async () => {
    renderAt('');

    expect(await screen.findByText('Signed out')).toBeInTheDocument();
    expect(mockAuthService.login).not.toHaveBeenCalled();
  });
});
