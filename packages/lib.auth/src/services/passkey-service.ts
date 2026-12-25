import { apiService } from '@adopt-dont-shop/lib.api';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import type { AuthResponse } from '../types';

const PASSKEYS_URL = '/api/v1/auth/passkeys';

// A refused passkey, and a wrong password when adding one, answer 401. Opt out
// of the global 401 handling so they show in the form instead of refreshing or
// ending the session.
const INLINE_401 = { skipAuthHandling: true } as const;

export type Passkey = {
  passkeyId: string;
  name: string;
  /** Saved to a synced password manager rather than one device. */
  backedUp: boolean;
  createdAt: string;
  lastUsedAt?: string;
};

export type AddPasskeyRequest = {
  name?: string;
  password: string;
  twoFactorToken?: string;
};

/** Whether this browser can use passkeys at all. */
export const passkeysSupported = (): boolean => browserSupportsWebAuthn();

/** The user closed the browser's passkey prompt, or it timed out. */
export const isPasskeyPromptDismissed = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError');

/** This device already holds a passkey for the account. */
export const isPasskeyAlreadyAdded = (error: unknown): boolean =>
  error instanceof Error && error.name === 'InvalidStateError';

/**
 * Asks the browser for a passkey and signs in with it. The gateway sets the
 * session cookies on success, as for a password login.
 */
export const signInWithPasskey = async (): Promise<AuthResponse> => {
  const { options } = await apiService.post<{ options: PublicKeyCredentialRequestOptionsJSON }>(
    `${PASSKEYS_URL}/login/options`,
    {},
    INLINE_401
  );
  const credential = await startAuthentication({ optionsJSON: options });
  return apiService.post<AuthResponse>(`${PASSKEYS_URL}/login/verify`, { credential }, INLINE_401);
};

export const listPasskeys = async (): Promise<Passkey[]> => {
  const { passkeys } = await apiService.get<{ passkeys: Passkey[] }>(PASSKEYS_URL);
  return passkeys;
};

/**
 * Re-checks the password (and TOTP code), then has the browser create a
 * passkey. Refusals arrive as the thrown Error's message:
 * `credential_verification_failed`, `two_factor_required`.
 */
export const addPasskey = async ({
  name,
  password,
  twoFactorToken,
}: AddPasskeyRequest): Promise<Passkey> => {
  const { options } = await apiService.post<{ options: PublicKeyCredentialCreationOptionsJSON }>(
    `${PASSKEYS_URL}/register/options`,
    { password, ...(twoFactorToken ? { twoFactorToken } : {}) },
    INLINE_401
  );
  const credential = await startRegistration({ optionsJSON: options });
  const { passkey } = await apiService.post<{ passkey: Passkey }>(
    `${PASSKEYS_URL}/register/verify`,
    { credential, ...(name ? { name } : {}) }
  );
  return passkey;
};

export const removePasskey = async (passkeyId: string): Promise<void> => {
  await apiService.delete(`${PASSKEYS_URL}/${encodeURIComponent(passkeyId)}`);
};
