import React, { createContext, ReactNode, useEffect, useRef, useState } from 'react';
import { apiService } from '@adopt-dont-shop/lib.api';
import { toast } from '@adopt-dont-shop/lib.components';
import { WrongAppError } from '../errors';
import { authService } from '../services/auth-service';
import { AuthResponse, LoginRequest, RegisterRequest, User, STORAGE_KEYS } from '../types';
import { readDemoLogin, withoutDemoLogin, type DemoLogin } from '../utils/demo-login';

const SESSION_EXPIRED_MESSAGE = 'Your session has expired. Please log in again.';

// ADS-914 follow-up: shown when a login just consumed the last remaining
// backup code (AuthResponse.backupCodesExhausted). Kept visible until the
// user dismisses it — losing self-service recovery access is worth
// interrupting them for, and a normal auto-dismissing toast could easily
// be missed right after signing in.
export const BACKUP_CODES_EXHAUSTED_MESSAGE =
  "You just used your last backup code to sign in. Regenerate backup codes in your security settings so you don't lose access to your account.";

export interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  // True only during initial session rehydration on mount. Stays false
  // during login/logout transitions so consumers can keep the login
  // form mounted across the in-flight request — otherwise the form
  // unmounts mid-await and its post-success navigate() never fires.
  isInitializing: boolean;
  login: (credentials: LoginRequest) => Promise<void>;
  loginWithPasskey: () => Promise<void>;
  register: (userData: RegisterRequest) => Promise<void>;
  logout: () => Promise<void>;
  updateProfile: (profileData: Partial<User>) => Promise<void>;
  refreshUser: () => Promise<void>;
  // Development only method
  setDevUser?: (user: User) => void;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export interface AuthProviderProps {
  children: ReactNode;
  /**
   * Allowed user types for this app instance
   * - 'adopter' for client app
   * - 'rescue_staff' for rescue app
   * - ['admin', 'moderator'] for admin app
   */
  allowedUserTypes: User['userType'][];
  /**
   * App identifier for error messages and redirects
   */
  appType: 'client' | 'rescue' | 'admin';
  /**
   * Optional analytics/logging callback
   */
  onAuthEvent?: (event: string, data?: Record<string, unknown>) => void;
  /**
   * Called as part of logout cleanup. Apps wire this up to clear their
   * React Query cache (`queryClient.clear()`) so a User A → User B login
   * on the same browser cannot serve stale cached data from User A's
   * session. The handler runs after tokens are cleared and before
   * isLoading flips back to false; fired regardless of whether the
   * backend logout call succeeded.
   */
  onLogout?: () => void;
}

/**
 * Shared AuthProvider for all apps
 * Handles authentication state, user management, and app-specific access control
 */
export const AuthProvider: React.FC<AuthProviderProps> = ({
  children,
  allowedUserTypes,
  appType,
  onAuthEvent,
  onLogout,
}) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isInitializing, setIsInitializing] = useState(true);
  // C2-5: keep the latest user reference accessible inside the stable
  // onUnauthorized callback registered with apiService. We only want
  // to surface the session-expired toast for users who were actually
  // signed in — a 401 returned to the login form is "bad credentials",
  // not session expiry, and that flow shows its own error.
  const sessionUserRef = useRef<User | null>(null);
  useEffect(() => {
    sessionUserRef.current = user;
  }, [user]);

  // A demo sign-in from the staging simulator (utils/demo-login.ts). Read during the first render,
  // before a child route's redirect can drop the fragment, and used once.
  const demoLoginRef = useRef<DemoLogin | null | undefined>(undefined);
  if (demoLoginRef.current === undefined) {
    demoLoginRef.current = readDemoLogin(window.location);
  }

  // Fire a single post-authentication signal so consuming apps can run
  // session-scoped setup (e.g. initialize notifications) for both fresh
  // logins and rehydrated sessions through one hook.
  const initializeForAuthenticatedUser = (authenticatedUser: User) => {
    onAuthEvent?.('auth_session_authenticated', {
      user_id: authenticatedUser.userId,
      user_type: authenticatedUser.userType,
      email: authenticatedUser.email,
    });
  };

  // Initialize auth state from localStorage
  useEffect(() => {
    const initializeAuth = async () => {
      const demoLogin = demoLoginRef.current;
      if (demoLogin) {
        demoLoginRef.current = null;
        window.history.replaceState(window.history.state, '', withoutDemoLogin(window.location));
        // Replaces any session this browser has; the rehydration below then picks the new one up.
        await authService.login(demoLogin).catch((error: unknown) => {
          toast.error(
            `Could not sign in as ${demoLogin.email}: ${error instanceof Error ? error.message : 'unknown error'}`
          );
        });
      }

      try {
        // In development mode, check for dev user first
        if (import.meta.env?.DEV) {
          const devUser = localStorage.getItem('dev_user');

          if (devUser) {
            const parsedUser = JSON.parse(devUser);

            // ADS-919: dev-mock auth state is driven entirely by the
            // presence of the `dev_user` key — there's no longer a mock
            // access token to mint. Real sessions authenticate via HttpOnly
            // cookies the gateway sets, which nothing in this dev path can
            // (or needs to) forge.
            setUser(parsedUser);
            initializeForAuthenticatedUser(parsedUser);
            setIsLoading(false);
            setIsInitializing(false);
            return;
          }
        }

        // ADS-919: the HttpOnly session (surfaced by the `hasSession` marker
        // cookie) is the source of truth on boot. Rehydrate from it via /me
        // rather than gating on the optional localStorage user cache — a
        // restored browser context or a fresh device can carry the session
        // cookie without that cache, and gating on it would strand a valid
        // session on the logged-out UI.
        if (authService.isAuthenticated()) {
          // Verify the session is still valid by fetching fresh user data
          const freshUser = await authService.getProfile();

          // Check if user type is allowed in this app
          if (freshUser && !allowedUserTypes.includes(freshUser.userType)) {
            // Clear auth data for unauthorized user types
            await authService.logout();
            setUser(null);
            setIsLoading(false);
            setIsInitializing(false);
            return;
          }

          setUser(freshUser);
          if (freshUser) {
            initializeForAuthenticatedUser(freshUser);
          }
        }
      } catch (error) {
        if (import.meta.env?.DEV) {
          console.error('Failed to initialize auth:', error);
        }
        // Clear invalid auth data only if we're not in dev mode with a dev user
        if (!import.meta.env?.DEV || !localStorage.getItem('dev_user')) {
          await authService.logout();
        }
      } finally {
        setIsLoading(false);
        setIsInitializing(false);
      }
    };

    initializeAuth();
  }, [allowedUserTypes]);

  // Register a 401 handler so any API call that gets Unauthorized automatically
  // clears local auth state without making an additional logout API call
  // (which would itself get a 401 and recurse).
  //
  // Also register a token-refresh handler so the api layer can recover
  // from short-lived access-token expiry mid-session without dropping
  // the user. Refresh tokens live in an httpOnly cookie so the call
  // works even when the in-memory token is gone. If the refresh itself
  // fails, the api layer falls through to onUnauthorized.
  useEffect(() => {
    apiService.updateConfig({
      onUnauthorized: () => {
        // C2-5: only surface the toast when the user was actually
        // signed in (using the ref so the latest value is read inside
        // this stable callback). Showing the toast on the unauthed
        // login screen would be confusing — the cause there is bad
        // credentials, not session expiry.
        if (sessionUserRef.current) {
          toast.error(SESSION_EXPIRED_MESSAGE);
        }
        authService.clearTokens();
        setUser(null);
      },
    });
    apiService.setRefreshHandler(() => authService.refreshToken());
    return () => {
      apiService.updateConfig({ onUnauthorized: undefined });
      apiService.setRefreshHandler(null);
    };
  }, []);

  // Cross-tab logout sync: when another tab removes the persisted user
  // record (logout, account deletion), drop local auth state here too
  // so this tab doesn't keep rendering the authenticated UI until its
  // next API call fails with 401. Only react to the user key — unrelated
  // storage writes (theme, feature flags, etc.) must not trigger a logout.
  // We don't navigate from here; route-level guards pick up the
  // user === null transition.
  //
  // ADS-919: there's no longer a token storage key to watch — the tokens
  // live in HttpOnly cookies, which don't fire `storage` events at all.
  useEffect(() => {
    const onStorageEvent = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEYS.USER || e.newValue !== null) {
        return;
      }
      authService.clearTokens();
      apiService.clearCsrfToken();
      setUser(null);
    };
    window.addEventListener('storage', onStorageEvent);
    return () => window.removeEventListener('storage', onStorageEvent);
  }, []);

  // `attempt` describes the sign-in in analytics events before the user is known.
  const signIn = async (
    authenticate: () => Promise<AuthResponse>,
    attempt: Record<string, unknown>
  ) => {
    setIsLoading(true);
    try {
      onAuthEvent?.('auth_login_attempted', attempt);

      const response = await authenticate();

      // Check if user type is allowed in this app
      if (response.user && !allowedUserTypes.includes(response.user.userType)) {
        // Clear any stored auth data
        await authService.logout();
        setUser(null);

        onAuthEvent?.('auth_wrong_app_access', {
          user_type: response.user.userType,
          expected_app: appType,
          email: response.user.email,
        });

        // Provide helpful redirect information
        let redirectApp = '';
        switch (response.user.userType) {
          case 'adopter':
            redirectApp = 'Client App';
            break;
          case 'rescue_staff':
            redirectApp = 'Rescue App';
            break;
          case 'admin':
          case 'moderator':
            redirectApp = 'Admin App';
            break;
          default:
            redirectApp = 'appropriate application';
        }

        throw new WrongAppError(
          `This app is for ${allowedUserTypes.join(' and ')} users only. As a ${response.user.userType}, please use the ${redirectApp}.`
        );
      }

      setUser(response.user);

      onAuthEvent?.('auth_login_successful', {
        user_id: response.user.userId,
        user_type: response.user.userType,
        email: response.user.email,
      });

      // Surface the exhaustion signal now, while we have it — it's only
      // present on this one login response, not on the persisted user.
      if (response.backupCodesExhausted) {
        toast.warning(BACKUP_CODES_EXHAUSTED_MESSAGE, { duration: Infinity });
      }

      initializeForAuthenticatedUser(response.user);
    } catch (error) {
      if (import.meta.env?.DEV) {
        console.error('Login error:', error);
      }
      setUser(null);

      onAuthEvent?.('auth_login_failed', {
        ...attempt,
        error_message: error instanceof Error ? error.message : 'Unknown error',
      });
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const login = (credentials: LoginRequest) =>
    signIn(() => authService.login(credentials), { email: credentials.email });

  const loginWithPasskey = () =>
    signIn(() => authService.loginWithPasskey(), { method: 'passkey' });

  const register = async (userData: RegisterRequest) => {
    setIsLoading(true);
    try {
      onAuthEvent?.('auth_registration_attempted', {
        email: userData.email,
        user_type: userData.userType || allowedUserTypes[0],
      });

      // Set userType based on app if not provided
      const registerData: RegisterRequest = {
        ...userData,
        userType: userData.userType || allowedUserTypes[0],
      };

      // ADS-538: register no longer returns auth tokens — the user must
      // verify their email and log in normally before the session
      // becomes valid. Deliberately do NOT call setUser() here.
      // The response is { message: string } only (no user object) to
      // prevent account enumeration, so we use the submitted form data
      // for the analytics event.
      await authService.register(registerData);

      onAuthEvent?.('auth_registration_successful', {
        email: registerData.email,
        user_type: registerData.userType,
      });
    } catch (error) {
      setUser(null);

      onAuthEvent?.('auth_registration_failed', {
        email: userData.email,
        error_message: error instanceof Error ? error.message : 'Unknown error',
      });

      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const logout = async () => {
    const currentUserId = user?.userId;
    const currentEmail = user?.email;

    setIsLoading(true);
    try {
      await authService.logout();
      setUser(null);

      if (currentUserId) {
        onAuthEvent?.('auth_logout_successful', {
          user_id: currentUserId,
          email: currentEmail || 'unknown',
        });
      }

      // Clear dev user data in development mode
      if (import.meta.env?.DEV) {
        localStorage.removeItem('dev_user');
      }
    } catch (error) {
      if (import.meta.env?.DEV) {
        console.error('Logout error:', error);
      }

      if (currentUserId) {
        onAuthEvent?.('auth_logout_failed', {
          user_id: currentUserId,
          error_message: error instanceof Error ? error.message : 'Unknown error',
        });
      }

      // Even if logout fails, clear local state
      setUser(null);
      if (import.meta.env?.DEV) {
        localStorage.removeItem('dev_user');
      }
    } finally {
      // Clear the per-session CSRF token cache so the next signed-in
      // user fetches a fresh one bound to their session cookie rather
      // than reusing the previous user's token.
      apiService.clearCsrfToken();

      // Fire onLogout regardless of API success so the host app's
      // React Query cache (which lives outside this provider) is
      // always wiped before the next user can sign in on this tab.
      try {
        onLogout?.();
      } catch (cleanupError) {
        if (import.meta.env?.DEV) {
          console.error('onLogout handler threw:', cleanupError);
        }
      }
      setIsLoading(false);
    }
  };

  const updateProfile = async (profileData: Partial<User>) => {
    if (!user) {
      throw new Error('No user logged in');
    }

    // In development mode, handle dev users differently
    if (import.meta.env?.DEV && localStorage.getItem('dev_user')) {
      const updatedUser = { ...user, ...profileData };
      setUser(updatedUser);
      localStorage.setItem('dev_user', JSON.stringify(updatedUser));
      return;
    }

    const updatedUser = await authService.updateProfile(profileData);
    setUser(updatedUser);
  };

  const refreshUser = async () => {
    // Don't refresh dev users
    if (import.meta.env?.DEV && localStorage.getItem('dev_user')) {
      return;
    }

    if (!authService.isAuthenticated()) {
      return;
    }

    try {
      const freshUser = await authService.getProfile();

      // Verify user type still allowed
      if (freshUser && allowedUserTypes.includes(freshUser.userType)) {
        setUser(freshUser);
      } else {
        await logout();
      }
    } catch (error) {
      if (import.meta.env?.DEV) {
        console.error('Failed to refresh user:', error);
      }
      // If refresh fails, logout user (but not dev users)
      if (!import.meta.env?.DEV || !localStorage.getItem('dev_user')) {
        await logout();
      }
    }
  };

  // Development only method to directly set user
  const setDevUser = (devUser: User) => {
    if (import.meta.env?.DEV) {
      setUser(devUser);
      // Store dev user in localStorage for persistence across refreshes.
      // ADS-919: no mock token to mint — dev auth state is driven entirely
      // by the presence of this key (see initializeAuth/refreshUser above).
      localStorage.setItem('dev_user', JSON.stringify(devUser));
    }
  };

  const value: AuthContextType = {
    user,
    isAuthenticated: !!user,
    isLoading,
    isInitializing,
    login,
    loginWithPasskey,
    register,
    logout,
    updateProfile,
    refreshUser,
    ...(import.meta.env?.DEV && { setDevUser }),
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};
