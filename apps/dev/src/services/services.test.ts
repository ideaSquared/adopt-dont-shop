import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiService } from './libraryServices';
import { opsService } from './opsService';
import { signInService } from './signInService';

vi.mock('./libraryServices', () => ({
  apiService: { get: vi.fn(), post: vi.fn() },
}));

afterEach(() => {
  vi.clearAllMocks();
});

describe('signInService', () => {
  it('signs in through the gateway', async () => {
    vi.mocked(apiService.post).mockResolvedValue({ user: { userId: 'u1' } });

    await signInService.signIn('demo@example.com', 'pw');

    expect(apiService.post).toHaveBeenCalledWith('/api/v1/auth/login', {
      email: 'demo@example.com',
      password: 'pw',
    });
  });

  it('fails when the account still needs a two-factor code', async () => {
    vi.mocked(apiService.post).mockResolvedValue({ twoFactorRequired: true });

    await expect(signInService.signIn('a@example.com', 'pw')).rejects.toThrow(/two-factor/);
  });

  it("fails when the account's email is not verified", async () => {
    vi.mocked(apiService.post).mockResolvedValue({ emailVerificationRequired: true });

    await expect(signInService.signIn('a@example.com', 'pw')).rejects.toThrow(/not verified/);
  });
});

describe('opsService', () => {
  it('rejects a catalog that does not match the ops contract', async () => {
    vi.mocked(apiService.get).mockResolvedValue({ version: 2, commands: [] });

    await expect(opsService.catalog()).rejects.toThrow();
  });

  it('runs a command through /ops/v1/invoke', async () => {
    vi.mocked(apiService.post).mockResolvedValue({
      command: 'demo.create-kit',
      mode: 'run',
      result: { rescueId: 'r1' },
    });

    const response = await opsService.invoke({ command: 'demo.create-kit', args: {}, mode: 'run' });

    expect(apiService.post).toHaveBeenCalledWith('/ops/v1/invoke', {
      command: 'demo.create-kit',
      args: {},
      mode: 'run',
    });
    expect(response.result).toEqual({ rescueId: 'r1' });
  });
});
