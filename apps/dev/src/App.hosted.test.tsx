// @vitest-environment-options {"url": "https://staging-simulator.adoptdontshop.app/"}
import type { Catalog, InvokeRequest } from '@ideasquared/ops';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { App } from './App';
import { opsService } from './services/opsService';
import { signInService } from './services/signInService';
import { renderWithProviders, screen, within } from './test-utils/render';

vi.mock('./services/opsService', () => ({
  opsService: { catalog: vi.fn(), invoke: vi.fn() },
}));
vi.mock('./services/signInService', () => ({
  signInService: { signIn: vi.fn() },
}));

const STAGING: Catalog = {
  version: 1,
  product: 'adopt-dont-shop',
  environment: 'staging',
  commands: [
    {
      id: 'demo.create-adopter',
      group: 'demo',
      name: 'create-adopter',
      summary: 'A throwaway adopter',
      kind: 'write',
      fields: [],
      dryRun: true,
    },
  ],
};

const ADOPTER = {
  userId: 'u-adopter',
  email: 'demo-adopter@example.com',
  password: 'pw-adopter',
};

beforeEach(() => {
  window.localStorage.clear();
  vi.mocked(opsService.catalog).mockResolvedValue(STAGING);
  vi.mocked(opsService.invoke).mockImplementation(async (request: InvokeRequest) => ({
    command: request.command,
    mode: request.mode,
    result:
      request.mode === 'preview'
        ? { dryRun: 'preview-only', request: request.args, response: null, warnings: [] }
        : ADOPTER,
  }));
});

// The hosted simulator's session cookies belong to its own hostname, so it cannot sign the
// browser in to the other staging apps itself; it opens the app with the login after the #, and the
// app signs itself in (packages/lib.auth/src/utils/demo-login.ts).
const SIGN_IN_URL =
  'https://staging.adoptdontshop.app/login#demo-email=demo-adopter%40example.com&demo-password=pw-adopter';

describe('signing in from the hosted simulator on staging', () => {
  it("opens the account's app with its login in the link, in one click", async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();
    renderWithProviders(<App />);
    const nav = await screen.findByRole('navigation', { name: 'Sections' });
    await user.click(within(nav).getByRole('button', { name: 'Adopter' }));

    const card = await screen.findByRole('article', { name: 'Adopter' });
    await user.click(within(card).getByRole('button', { name: 'Preview' }));
    await user.click(await within(card).findByRole('button', { name: 'Create' }));
    const logins = await within(card).findByRole('list', { name: 'Logins' });

    await user.click(within(logins).getByRole('button', { name: 'Sign in to the client app' }));

    expect(open).toHaveBeenCalledWith(SIGN_IN_URL, '_blank', 'noopener');
    expect(signInService.signIn).not.toHaveBeenCalled();
  });

  it('signs in again later from the created list, after a reload', async () => {
    window.localStorage.setItem(
      'ads-dev:created:staging',
      JSON.stringify([
        {
          id: 'r-1',
          label: 'Adopter',
          createdAt: '2026-01-01T10:00:00.000Z',
          emails: [ADOPTER.email],
          logins: [
            { role: 'adopter', email: ADOPTER.email, password: 'pw-adopter', app: 'client' },
          ],
          cleanup: null,
        },
      ])
    );
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const user = userEvent.setup();
    renderWithProviders(<App />);

    const created = await screen.findByRole('region', {
      name: 'Created from this browser on staging',
    });
    await user.click(
      within(created).getByRole('button', {
        name: 'Sign in as demo-adopter@example.com to the client app',
      })
    );

    expect(open).toHaveBeenCalledWith(SIGN_IN_URL, '_blank', 'noopener');
  });
});
