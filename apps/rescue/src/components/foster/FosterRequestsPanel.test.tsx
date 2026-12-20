import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderWithProviders, screen, waitFor, within } from '../../test-utils/render';
import userEvent from '@testing-library/user-event';
import { toast } from '@adopt-dont-shop/lib.components';
import FosterRequestsPanel from './FosterRequestsPanel';
import { fosterRequestService, type FosterRequest } from '../../services/fosterRequestService';
import { fosterService } from '../../services/fosterService';

vi.mock('../../services/fosterRequestService', () => ({
  fosterRequestService: { list: vi.fn(), send: vi.fn(), close: vi.fn(), countMatches: vi.fn() },
}));

vi.mock('../../services/fosterService', () => ({
  fosterService: { list: vi.fn(), create: vi.fn(), end: vi.fn() },
}));

const confirmSpy = vi.fn();
vi.mock('@adopt-dont-shop/lib.components', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@adopt-dont-shop/lib.components');
  return {
    ...actual,
    ConfirmDialog: () => null,
    useConfirm: () => ({
      confirm: confirmSpy,
      confirmProps: { isOpen: false, onClose: () => {}, onConfirm: () => {}, message: '' },
    }),
  };
});

// Radix Select (behind SelectInput) needs these jsdom gaps filled.
Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', { value: vi.fn() });
Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { value: vi.fn() });
Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn() });
Element.prototype.scrollIntoView = vi.fn();

const mockedRequests = vi.mocked(fosterRequestService);
const mockedPlacements = vi.mocked(fosterService);

const openRequest: FosterRequest = {
  requestId: 'req-1',
  rescueId: 'rescue-1',
  petId: 'pet-1',
  message: 'Buddy needs a quiet home over Christmas.',
  species: 'dog',
  size: 'medium',
  neededBy: '2026-12-24',
  status: 'open',
  createdBy: 'staff-1',
  createdAt: '2026-12-20T09:00:00.000Z',
  recipientCount: 4,
  responses: [
    {
      requestId: 'req-1',
      userId: 'foster-1',
      answer: 'can_take',
      note: 'We are home all week.',
      respondedAt: '2026-12-20T10:00:00.000Z',
    },
    {
      requestId: 'req-1',
      userId: 'foster-2',
      answer: 'cannot',
      respondedAt: '2026-12-20T11:00:00.000Z',
    },
    {
      requestId: 'req-1',
      userId: 'foster-3',
      answer: 'can_take',
      respondedAt: '2026-12-20T12:00:00.000Z',
    },
  ],
};

const names: Record<string, string> = { 'foster-3': 'Grace Hopper' };

const renderPanel = () =>
  renderWithProviders(
    <FosterRequestsPanel rescueId="rescue-1" petName={() => 'Buddy'} personName={id => names[id]} />
  );

describe('FosterRequestsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(toast, 'success').mockImplementation(() => '');
    confirmSpy.mockResolvedValue(true);
    mockedRequests.list.mockResolvedValue([openRequest]);
    mockedRequests.close.mockResolvedValue({ ...openRequest, status: 'filled' });
    mockedPlacements.create.mockResolvedValue({
      placementId: 'pl-1',
      petId: 'pet-1',
      fosterUserId: 'foster-3',
      rescueId: 'rescue-1',
      startDate: '2026-12-24T00:00:00.000Z',
      endDate: null,
      status: 'active',
      notes: null,
      createdAt: '2026-12-20T13:00:00.000Z',
      updatedAt: '2026-12-20T13:00:00.000Z',
    });
  });

  it("lists the rescue's open requests with every reply in order", async () => {
    renderPanel();

    const card = await screen.findByRole('article', { name: 'Foster for Buddy' });
    expect(mockedRequests.list).toHaveBeenCalledWith('rescue-1', 'open');
    expect(within(card).getByText(/to 4 fosters/)).toBeInTheDocument();
    expect(within(card).getByText('Buddy needs a quiet home over Christmas.')).toBeInTheDocument();
    const replies = within(within(card).getByRole('list', { name: 'Replies (3)' })).getAllByRole(
      'listitem'
    );
    expect(replies).toHaveLength(3);
    expect(replies[0]).toHaveTextContent('Foster 1');
    expect(replies[0]).toHaveTextContent('We are home all week.');
    expect(replies[1]).toHaveTextContent('Cannot take');
    expect(replies[2]).toHaveTextContent('Grace Hopper');
  });

  it('offers Assign only to fosters who can take the pet, not just the first reply', async () => {
    renderPanel();
    await screen.findByRole('article', { name: 'Foster for Buddy' });

    expect(screen.getByRole('button', { name: 'Assign Foster 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign Grace Hopper' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign Foster 2' })).not.toBeInTheDocument();
  });

  it('assigns the chosen foster through a placement and marks the request filled', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole('button', { name: 'Assign Grace Hopper' }));

    await waitFor(() => expect(mockedRequests.close).toHaveBeenCalledWith('req-1', 'filled'));
    expect(confirmSpy).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Assign Grace Hopper?' })
    );
    expect(mockedPlacements.create).toHaveBeenCalledWith({
      petId: 'pet-1',
      fosterUserId: 'foster-3',
      rescueId: 'rescue-1',
      startDate: '2026-12-24T00:00:00.000Z',
    });
    expect(toast.success).toHaveBeenCalledWith(
      'Grace Hopper assigned. The placement is on the Placements tab.'
    );
  });

  it('does nothing when the assignment is not confirmed', async () => {
    const user = userEvent.setup();
    confirmSpy.mockResolvedValue(false);
    renderPanel();

    await user.click(await screen.findByRole('button', { name: 'Assign Foster 1' }));

    await waitFor(() => expect(confirmSpy).toHaveBeenCalled());
    expect(mockedPlacements.create).not.toHaveBeenCalled();
    expect(mockedRequests.close).not.toHaveBeenCalled();
  });

  it('leaves the request open and says why when the placement cannot be created', async () => {
    const user = userEvent.setup();
    mockedPlacements.create.mockRejectedValue(new Error('pet already has an active placement'));
    renderPanel();

    await user.click(await screen.findByRole('button', { name: 'Assign Foster 1' }));

    expect(await screen.findByText('pet already has an active placement')).toBeInTheDocument();
    expect(mockedRequests.close).not.toHaveBeenCalled();
  });

  it('says the placement exists when only closing the request fails', async () => {
    const user = userEvent.setup();
    mockedRequests.close.mockRejectedValue(new Error('network down'));
    renderPanel();

    await user.click(await screen.findByRole('button', { name: 'Assign Foster 1' }));

    expect(
      await screen.findByText(
        'The foster placement was created, but the request is still open: network down'
      )
    ).toBeInTheDocument();
  });

  it('cancels an open request after confirmation', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(await screen.findByRole('button', { name: 'Cancel request' }));

    await waitFor(() => expect(mockedRequests.close).toHaveBeenCalledWith('req-1', 'cancelled'));
    expect(toast.success).toHaveBeenCalledWith('Request cancelled');
  });

  it('shows no actions on a filled request', async () => {
    mockedRequests.list.mockResolvedValue([{ ...openRequest, status: 'filled' }]);
    renderPanel();

    const card = await screen.findByRole('article', { name: 'Foster for Buddy' });
    expect(within(card).getByText('Filled')).toBeInTheDocument();
    expect(within(card).queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows an empty state and a load error', async () => {
    mockedRequests.list.mockResolvedValueOnce([]);
    const { unmount } = renderPanel();
    expect(await screen.findByText(/No requests match this filter/)).toBeInTheDocument();
    unmount();

    mockedRequests.list.mockRejectedValueOnce(new Error('gateway down'));
    renderPanel();
    expect(await screen.findByText('Unable to load requests')).toBeInTheDocument();
  });
});
