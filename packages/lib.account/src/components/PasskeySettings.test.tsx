import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  twoFactorEnabled: false,
  supported: true,
  listPasskeys: vi.fn(),
  addPasskey: vi.fn(),
  removePasskey: vi.fn(),
}));

vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({ user: { userId: 'u1', twoFactorEnabled: mocks.twoFactorEnabled } }),
  passkeysSupported: () => mocks.supported,
  isPasskeyPromptDismissed: (e: Error) => e.name === 'NotAllowedError',
  isPasskeyAlreadyAdded: (e: Error) => e.name === 'InvalidStateError',
  listPasskeys: () => mocks.listPasskeys(),
  addPasskey: (request: unknown) => mocks.addPasskey(request),
  removePasskey: (id: unknown) => mocks.removePasskey(id),
}));

import { PasskeySettings } from './PasskeySettings';

const LAPTOP = {
  passkeyId: 'p1',
  name: 'Laptop',
  backedUp: false,
  createdAt: '2026-03-02T12:00:00Z',
};

const renderSettings = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <PasskeySettings />
    </QueryClientProvider>
  );

const openForm = async () =>
  userEvent.click(await screen.findByRole('button', { name: 'Add a passkey' }));
const submit = () => userEvent.click(screen.getByRole('button', { name: 'Continue' }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.twoFactorEnabled = false;
  mocks.supported = true;
  mocks.listPasskeys.mockResolvedValue([]);
});

describe('PasskeySettings', () => {
  it('lists each passkey with when it was added and last used', async () => {
    mocks.listPasskeys.mockResolvedValue([
      LAPTOP,
      { ...LAPTOP, passkeyId: 'p2', name: 'Phone', lastUsedAt: '2026-04-05T12:00:00Z' },
    ]);
    renderSettings();

    expect(await screen.findByText('Added 02/03/2026. Not used yet.')).toBeInTheDocument();
    expect(screen.getByText('Added 02/03/2026. Last used 05/04/2026.')).toBeInTheDocument();
  });

  it('adds a passkey after the password is confirmed and shows it in the list', async () => {
    mocks.addPasskey.mockImplementation(async () => {
      mocks.listPasskeys.mockResolvedValue([LAPTOP]);
    });
    renderSettings();
    await openForm();

    await userEvent.type(screen.getByLabelText(/passkey name/i), ' Laptop ');
    await userEvent.type(screen.getByLabelText(/current password/i), 'hunter2');
    await submit();

    expect(await screen.findByText('Laptop')).toBeInTheDocument();
    expect(mocks.addPasskey).toHaveBeenCalledWith({ name: 'Laptop', password: 'hunter2' });
    expect(screen.queryByLabelText(/current password/i)).not.toBeInTheDocument();
  });

  it('asks for the password before contacting the server', async () => {
    renderSettings();
    await openForm();
    await submit();

    expect(screen.getByText('Enter your current password.')).toBeInTheDocument();
    expect(mocks.addPasskey).not.toHaveBeenCalled();
  });

  it('also asks for the two-factor code when that is on', async () => {
    mocks.twoFactorEnabled = true;
    renderSettings();
    await openForm();
    await userEvent.type(screen.getByLabelText(/current password/i), 'hunter2');
    await submit();
    expect(screen.getByText(/enter the 6-digit code/i)).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/two-factor code/i), '123456');
    await submit();

    await waitFor(() =>
      expect(mocks.addPasskey).toHaveBeenCalledWith({
        name: '',
        password: 'hunter2',
        twoFactorToken: '123456',
      })
    );
  });

  it.each([
    ['wrong password', new Error('credential_verification_failed'), /password was incorrect/i],
    [
      'dismissed prompt',
      Object.assign(new Error('x'), { name: 'NotAllowedError' }),
      /was cancelled/i,
    ],
    [
      'device that already has one',
      Object.assign(new Error('x'), { name: 'InvalidStateError' }),
      /already has a passkey/i,
    ],
    ['server failure', new Error('boom'), /could not add the passkey/i],
  ])('explains a %s and keeps the form open', async (_case, failure, message) => {
    mocks.addPasskey.mockRejectedValue(failure);
    renderSettings();
    await openForm();
    await userEvent.type(screen.getByLabelText(/current password/i), 'hunter2');
    await submit();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByLabelText(/current password/i)).toBeInTheDocument();
  });

  it('removes a passkey only once the user confirms', async () => {
    mocks.listPasskeys.mockResolvedValue([LAPTOP]);
    mocks.removePasskey.mockImplementation(async () => {
      mocks.listPasskeys.mockResolvedValue([]);
    });
    renderSettings();

    await userEvent.click(await screen.findByRole('button', { name: 'Remove Laptop' }));
    expect(mocks.removePasskey).not.toHaveBeenCalled();
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' })
    );

    await waitFor(() => expect(screen.queryByText('Laptop')).not.toBeInTheDocument());
    expect(mocks.removePasskey).toHaveBeenCalledWith('p1');
  });

  it('says so when the browser cannot use passkeys, and still lists them', async () => {
    mocks.supported = false;
    mocks.listPasskeys.mockResolvedValue([LAPTOP]);
    renderSettings();

    expect(await screen.findByText('Laptop')).toBeInTheDocument();
    expect(screen.getByText('This browser does not support passkeys.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a passkey' })).not.toBeInTheDocument();
  });

  it('says when the list could not be loaded', async () => {
    mocks.listPasskeys.mockRejectedValue(new Error('boom'));
    renderSettings();
    expect(await screen.findByText(/could not load your passkeys/i)).toBeInTheDocument();
  });
});
