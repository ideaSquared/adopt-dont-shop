import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '../../test-utils';
import type { AdminRescue } from '@/types/rescue';
import { rescueService } from '@/services/rescueService';
import { RescueDetailPanel } from './RescueDetailPanel';

vi.mock('@/services/rescueService', () => ({
  rescueService: { getById: vi.fn() },
}));

const rescue = {
  rescueId: 'rescue-1',
  name: 'Happy Paws',
  status: 'verified',
  createdAt: '2026-01-05T10:00:00Z',
} as AdminRescue; // test fixture: only the fields the panel header renders

describe('RescueDetailPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads the rescue with statistics and shows its name, status and registration date', async () => {
    vi.mocked(rescueService.getById).mockResolvedValue(rescue);

    render(<RescueDetailPanel rescueId='rescue-1' onClose={() => undefined} />);

    expect(screen.getByLabelText('Loading rescue details')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Happy Paws' })).toBeInTheDocument();
    expect(screen.getAllByText('Verified').length).toBeGreaterThan(0);
    expect(screen.getByText(/Registered 05 Jan 2026/)).toBeInTheDocument();
    expect(rescueService.getById).toHaveBeenCalledWith('rescue-1', { includeStats: true });
  });

  it('shows the failure message when the rescue cannot be loaded', async () => {
    vi.mocked(rescueService.getById).mockRejectedValue(new Error('Rescue not found'));

    render(<RescueDetailPanel rescueId='rescue-1' onClose={() => undefined} />);

    expect(await screen.findByText('Rescue not found')).toBeInTheDocument();
  });

  describe('approve and reject', () => {
    const pendingRescue = { ...rescue, status: 'pending' } as AdminRescue; // test fixture

    it('offers Approve and Reject in the header of a pending rescue, without opening a tab', async () => {
      vi.mocked(rescueService.getById).mockResolvedValue(pendingRescue);
      const onApprove = vi.fn();
      const onReject = vi.fn();

      render(
        <RescueDetailPanel
          rescueId='rescue-1'
          onClose={() => undefined}
          onApprove={onApprove}
          onReject={onReject}
        />
      );

      await userEvent.click(await screen.findByRole('button', { name: 'Approve' }));
      expect(onApprove).toHaveBeenCalledWith(pendingRescue);

      await userEvent.click(screen.getByRole('button', { name: 'Reject' }));
      expect(onReject).toHaveBeenCalledWith(pendingRescue);
    });

    it('does not offer them once the rescue is verified', async () => {
      vi.mocked(rescueService.getById).mockResolvedValue(rescue);

      render(
        <RescueDetailPanel
          rescueId='rescue-1'
          onClose={() => undefined}
          onApprove={vi.fn()}
          onReject={vi.fn()}
        />
      );

      await screen.findByRole('heading', { name: 'Happy Paws' });
      expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    });
  });
});
