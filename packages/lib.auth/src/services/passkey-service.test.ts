import { apiService } from '@adopt-dont-shop/lib.api';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  addPasskey,
  isPasskeyAlreadyAdded,
  isPasskeyPromptDismissed,
  listPasskeys,
  removePasskey,
  signInWithPasskey,
} from './passkey-service';

vi.mock('@adopt-dont-shop/lib.api', () => ({
  apiService: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));
vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: vi.fn(() => true),
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));

const post = vi.mocked(apiService.post);
const passkey = { passkeyId: 'p1', name: 'Laptop', backedUp: false, createdAt: '2026-01-01' };

const namedError = (name: string): Error => Object.assign(new Error('browser says no'), { name });

beforeEach(() => {
  vi.resetAllMocks();
});

describe('signing in with a passkey', () => {
  it('has the browser sign the challenge the server issued and returns the session', async () => {
    const session = { user: { userId: 'u1' } };
    post.mockResolvedValueOnce({ options: { challenge: 'abc' } }).mockResolvedValueOnce(session);
    vi.mocked(startAuthentication).mockResolvedValue({ id: 'cred' } as never);

    await expect(signInWithPasskey()).resolves.toBe(session);

    expect(startAuthentication).toHaveBeenCalledWith({ optionsJSON: { challenge: 'abc' } });
    // A refused passkey must not run the global "session expired" handling.
    expect(post).toHaveBeenLastCalledWith(
      '/api/v1/auth/passkeys/login/verify',
      { credential: { id: 'cred' } },
      { skipAuthHandling: true }
    );
  });

  it('sends nothing to verify when the user dismisses the browser prompt', async () => {
    post.mockResolvedValueOnce({ options: {} });
    vi.mocked(startAuthentication).mockRejectedValue(namedError('NotAllowedError'));

    await expect(signInWithPasskey()).rejects.toThrow();

    expect(post).toHaveBeenCalledTimes(1);
  });
});

describe('adding a passkey', () => {
  it('re-checks the password before the browser creates the passkey', async () => {
    post
      .mockResolvedValueOnce({ options: { challenge: 'abc' } })
      .mockResolvedValueOnce({ passkey });
    vi.mocked(startRegistration).mockResolvedValue({ id: 'cred' } as never);

    await expect(
      addPasskey({ name: 'Laptop', password: 'pw', twoFactorToken: '123456' })
    ).resolves.toEqual(passkey);

    expect(post).toHaveBeenNthCalledWith(
      1,
      '/api/v1/auth/passkeys/register/options',
      { password: 'pw', twoFactorToken: '123456' },
      { skipAuthHandling: true }
    );
    expect(post).toHaveBeenNthCalledWith(2, '/api/v1/auth/passkeys/register/verify', {
      credential: { id: 'cred' },
      name: 'Laptop',
    });
  });

  it('never opens the browser prompt when the password is refused', async () => {
    post.mockRejectedValueOnce(new Error('credential_verification_failed'));

    await expect(addPasskey({ password: 'wrong' })).rejects.toThrow(
      'credential_verification_failed'
    );

    expect(startRegistration).not.toHaveBeenCalled();
  });
});

describe('managing passkeys', () => {
  it('lists them', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ passkeys: [passkey] });
    await expect(listPasskeys()).resolves.toEqual([passkey]);
  });

  it('removes one', async () => {
    await removePasskey('p1');
    expect(apiService.delete).toHaveBeenCalledWith('/api/v1/auth/passkeys/p1');
  });
});

describe('reading browser errors', () => {
  it('tells a dismissed prompt from a device that already has a passkey', () => {
    expect(isPasskeyPromptDismissed(namedError('NotAllowedError'))).toBe(true);
    expect(isPasskeyPromptDismissed(namedError('InvalidStateError'))).toBe(false);
    expect(isPasskeyAlreadyAdded(namedError('InvalidStateError'))).toBe(true);
    expect(isPasskeyAlreadyAdded(new Error('nope'))).toBe(false);
  });
});
