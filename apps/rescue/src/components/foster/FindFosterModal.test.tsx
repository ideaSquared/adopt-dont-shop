import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderWithProviders, screen, waitFor } from '../../test-utils/render';
import userEvent from '@testing-library/user-event';
import type { Pet } from '@adopt-dont-shop/lib.pets';
import FindFosterModal from './FindFosterModal';
import { fosterRequestService, type FosterRequest } from '../../services/fosterRequestService';

vi.mock('../../services/fosterRequestService', () => ({
  fosterRequestService: { list: vi.fn(), send: vi.fn(), close: vi.fn(), countMatches: vi.fn() },
}));

const mocked = vi.mocked(fosterRequestService);

const buddy: Pet = {
  pet_id: 'pet-1',
  name: 'Buddy',
  breed: 'Labrador',
  type: 'dog',
  size: 'medium',
};
const noSize: Pet = { pet_id: 'pet-2', name: 'Whiskers', breed: 'Tabby', type: 'cat' };

const sent: FosterRequest = {
  requestId: 'req-1',
  rescueId: 'rescue-1',
  petId: 'pet-1',
  message: 'Can you help?',
  species: 'dog',
  size: 'medium',
  neededBy: '2026-12-24',
  status: 'open',
  createdBy: 'staff-1',
  createdAt: '2026-12-20T09:00:00.000Z',
  recipientCount: 3,
  responses: [],
};

const onSent = vi.fn();

const renderModal = (initialPetId?: string) =>
  renderWithProviders(
    <FindFosterModal
      isOpen
      onClose={vi.fn()}
      rescueId="rescue-1"
      pets={[buddy, noSize]}
      initialPetId={initialPetId}
      onSent={onSent}
    />
  );

const setNeededBy = async (user: ReturnType<typeof userEvent.setup>, value: string) => {
  const input = screen.getByLabelText(/Needed from/);
  await user.clear(input);
  await user.type(input, value);
};

describe('FindFosterModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));
    mocked.countMatches.mockResolvedValue(3);
    mocked.send.mockResolvedValue(sent);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows how many fosters match the pet before sending', async () => {
    renderModal('pet-1');

    expect(await screen.findByText(/3 fosters match this pet on that day/)).toBeInTheDocument();
    expect(mocked.countMatches).toHaveBeenCalledWith('rescue-1', {
      species: 'dog',
      size: 'medium',
      neededBy: '2026-12-20',
    });
  });

  it('warns when no fosters match', async () => {
    mocked.countMatches.mockResolvedValue(0);
    renderModal('pet-1');

    expect(await screen.findByText(/No fosters match right now/)).toBeInTheDocument();
  });

  it('asks for a type and size before a pet without them can be sent', async () => {
    renderModal('pet-2');

    expect(
      screen.getByText('Whiskers needs a type and a size before you can ask fosters.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
    expect(mocked.countMatches).not.toHaveBeenCalled();
  });

  it('sends the request for the chosen pet, day and message', async () => {
    const user = userEvent.setup();
    renderModal('pet-1');

    await setNeededBy(user, '2026-12-24');
    await user.type(screen.getByLabelText(/Message to fosters/), 'Can you help?');
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    await waitFor(() => expect(onSent).toHaveBeenCalledWith(sent));
    expect(mocked.send).toHaveBeenCalledWith({
      rescueId: 'rescue-1',
      petId: 'pet-1',
      neededBy: '2026-12-24',
      message: 'Can you help?',
    });
  });

  it('lets staff choose the pet from the rescue list', async () => {
    const user = userEvent.setup();
    renderModal();

    expect(screen.getByText('Choose a pet to see how many fosters match.')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Pet' }), 'pet-1');

    expect(await screen.findByText(/3 fosters match/)).toBeInTheDocument();
  });

  it('rejects a missing pet, a past day and an empty message without sending', async () => {
    const user = userEvent.setup();
    renderModal();

    await setNeededBy(user, '2026-12-19');
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    expect(await screen.findByText('Choose a pet')).toBeInTheDocument();
    expect(screen.getByText('Choose today or a later day')).toBeInTheDocument();
    expect(screen.getByText('Write a message to the fosters')).toBeInTheDocument();
    expect(mocked.send).not.toHaveBeenCalled();
  });

  it('shows the error when the rescue service refuses the request', async () => {
    const user = userEvent.setup();
    mocked.send.mockRejectedValue(new Error('the rescue has sent 5 requests in the last 24 hours'));
    renderModal('pet-1');

    await user.type(screen.getByLabelText(/Message to fosters/), 'Can you help?');
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    expect(
      await screen.findByText('the rescue has sent 5 requests in the last 24 hours')
    ).toBeInTheDocument();
    expect(onSent).not.toHaveBeenCalled();
  });
});
