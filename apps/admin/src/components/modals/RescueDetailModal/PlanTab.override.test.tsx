import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '../../../test-utils';
import type { AdminRescue } from '@/types/rescue';

/**
 * Where a rescue's plan comes from (#2354): an admin override set by hand, which billing events
 * leave alone, or billing. An admin can remove the override so billing drives the plan again.
 */

const { confirmMock, toastMock } = vi.hoisted(() => ({
  confirmMock: vi.fn(),
  toastMock: { success: vi.fn(), error: vi.fn() },
}));

// Real components, with the confirmation answered by the test and the toasts recorded.
vi.mock('@adopt-dont-shop/lib.components', async importOriginal => ({
  ...(await importOriginal<typeof import('@adopt-dont-shop/lib.components')>()),
  toast: toastMock,
  useConfirm: () => ({
    isOpen: false,
    confirm: confirmMock,
    confirmProps: {
      isOpen: false,
      onClose: () => undefined,
      onConfirm: () => undefined,
      message: '',
    },
  }),
  ConfirmDialog: () => null,
}));

vi.mock('@/services/rescueService', () => ({
  rescueService: { clearPlanOverride: vi.fn() },
}));

import { rescueService } from '@/services/rescueService';
import { PlanTab } from './PlanTab';

const mockClearOverride = vi.mocked(rescueService.clearPlanOverride);

const buildRescue = (overrides: Partial<AdminRescue> = {}): AdminRescue =>
  ({
    rescueId: 'rescue-1',
    name: 'Happy Paws',
    status: 'verified',
    plan: 'growth',
    planExpiresAt: null,
    planOverride: false,
    ...overrides,
  }) as AdminRescue;

const renderTab = (rescue: AdminRescue, onRescueUpdated = vi.fn()) =>
  render(<PlanTab rescueId='rescue-1' rescue={rescue} onRescueUpdated={onRescueUpdated} />);

beforeEach(() => {
  vi.clearAllMocks();
  confirmMock.mockResolvedValue(true);
});

describe('PlanTab: plan source', () => {
  it('says the plan was set by an admin when it is an override', () => {
    renderTab(buildRescue({ planOverride: true }));

    expect(screen.getByText('Plan source')).toBeInTheDocument();
    expect(screen.getByText('Set by an admin')).toBeInTheDocument();
    expect(screen.getByText(/billing does not change it/i)).toBeInTheDocument();
  });

  it('says billing manages a paid plan that is not an override', () => {
    renderTab(buildRescue({ plan: 'growth', planOverride: false }));

    expect(screen.getByText('Billing')).toBeInTheDocument();
    expect(screen.queryByText('Set by an admin')).not.toBeInTheDocument();
  });

  it('calls a free plan with no override the default', () => {
    renderTab(buildRescue({ plan: 'free', planOverride: false }));

    expect(screen.getByText('Default (free)')).toBeInTheDocument();
  });

  it('explains that saving a plan sets it by hand', () => {
    renderTab(buildRescue());

    expect(
      screen.getByText(/saving a plan sets it by hand.*until you remove the override/i)
    ).toBeInTheDocument();
  });
});

describe('PlanTab: removing the override', () => {
  it('offers Remove override only while the plan is an override', () => {
    const { unmount } = renderTab(buildRescue({ planOverride: false }));
    expect(screen.queryByRole('button', { name: 'Remove override' })).not.toBeInTheDocument();
    unmount();

    renderTab(buildRescue({ planOverride: true }));
    expect(screen.getByRole('button', { name: 'Remove override' })).toBeInTheDocument();
  });

  it('asks first, then removes it and passes the updated rescue on', async () => {
    const onRescueUpdated = vi.fn();
    const updated = buildRescue({ plan: 'free', planOverride: false });
    mockClearOverride.mockResolvedValue(updated);
    renderTab(buildRescue({ planOverride: true }), onRescueUpdated);

    fireEvent.click(screen.getByRole('button', { name: 'Remove override' }));

    await waitFor(() => expect(mockClearOverride).toHaveBeenCalledWith('rescue-1'));
    expect(confirmMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Remove the plan override?' })
    );
    await waitFor(() => expect(onRescueUpdated).toHaveBeenCalledWith(updated));
    expect(toastMock.success).toHaveBeenCalledWith(
      'Override removed. Billing now drives this plan.'
    );
  });

  it('changes nothing when the confirmation is dismissed', async () => {
    confirmMock.mockResolvedValue(false);
    renderTab(buildRescue({ planOverride: true }));

    fireEvent.click(screen.getByRole('button', { name: 'Remove override' }));

    await waitFor(() => expect(confirmMock).toHaveBeenCalled());
    expect(mockClearOverride).not.toHaveBeenCalled();
  });

  it('shows the reason when removing it fails', async () => {
    mockClearOverride.mockRejectedValue(new Error('rescue not found'));
    renderTab(buildRescue({ planOverride: true }));

    fireEvent.click(screen.getByRole('button', { name: 'Remove override' }));

    expect(await screen.findByText('rescue not found')).toBeInTheDocument();
  });
});
