import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ValidationError } from '@adopt-dont-shop/lib.api';
import { toast } from '@adopt-dont-shop/lib.components';
import { QueryWrapper } from '../../../hooks/query-test-wrapper';
import { useVisitScheduling } from './useVisitScheduling';

const setup = (onUpdateVisit = vi.fn().mockResolvedValue(undefined)) => {
  const onScheduleVisit = vi.fn().mockResolvedValue(undefined);
  const onRefresh = vi.fn();
  const hook = renderHook(() => useVisitScheduling({ onScheduleVisit, onUpdateVisit, onRefresh }), {
    wrapper: QueryWrapper,
  });
  return { ...hook, onScheduleVisit, onUpdateVisit, onRefresh };
};

describe('useVisitScheduling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('schedules a visit, then clears and closes the form and refreshes', async () => {
    const { result, onScheduleVisit, onRefresh } = setup();
    act(() => {
      result.current.setShowScheduleVisit(true);
      result.current.setVisitForm({
        scheduledDate: '2026-06-01',
        scheduledTime: '10:00',
        visitType: 'home_check',
        mode: 'in_person',
        // Typed before switching back to an in-person visit.
        videoLink: 'https://meet.example.test/abc',
        assignedStaff: 'user-jane',
        notes: 'Side gate',
      });
    });

    act(() => result.current.handleScheduleVisit());

    await waitFor(() => expect(result.current.showScheduleVisit).toBe(false));
    expect(onScheduleVisit).toHaveBeenCalledWith({
      scheduledDate: '2026-06-01',
      scheduledTime: '10:00',
      visitType: 'home_check',
      mode: 'in_person',
      assignedStaff: 'user-jane',
      notes: 'Side gate',
    });
    expect(result.current.visitForm).toEqual(result.current.EMPTY_VISIT_FORM);
    expect(onRefresh).toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Visit scheduled');
  });

  it('reschedules with the reason in its own field, leaving the visit notes alone', async () => {
    const { result, onUpdateVisit } = setup();
    act(() => {
      result.current.setRescheduleForm({
        scheduledDate: '2026-06-08',
        scheduledTime: '14:00',
        reason: 'Volunteer unavailable',
      });
    });

    act(() => result.current.handleRescheduleVisit('visit-1'));

    await waitFor(() => expect(onUpdateVisit).toHaveBeenCalled());
    // Exact match: sending any `notes` would replace the notes already on the visit.
    expect(onUpdateVisit.mock.calls[0]).toStrictEqual([
      'visit-1',
      {
        scheduledDate: '2026-06-08',
        scheduledTime: '14:00',
        rescheduleReason: 'Volunteer unavailable',
      },
    ]);
  });

  it.each([
    ['approved', '', 'Secure garden'],
    ['conditional', ' Fix the gate ', 'Secure garden\n\nConditions to address: Fix the gate'],
    // Conditions typed before switching the outcome away from conditional.
    ['rejected', 'Fix the gate', 'Secure garden'],
  ] as const)(
    'completes a %s visit with the summary as outcome notes, leaving the visit notes alone',
    async (outcome, conditions, outcomeNotes) => {
      const { result, onUpdateVisit } = setup();
      act(() => {
        result.current.setCompleteForm({ outcome, notes: ' Secure garden ', conditions });
      });

      act(() => result.current.handleCompleteVisit('visit-1'));

      await waitFor(() => expect(onUpdateVisit).toHaveBeenCalled());
      // Exact match: `notes` would replace the visit notes, and the gateway lets `conditions`
      // replace `outcomeNotes`.
      expect(onUpdateVisit.mock.calls[0]).toStrictEqual([
        'visit-1',
        { status: 'completed', outcome, outcomeNotes, completedAt: expect.any(String) },
      ]);
    }
  );

  it('cancels a visit with the trimmed reason and closes the cancel dialog', async () => {
    const { result, onUpdateVisit } = setup();
    act(() => {
      result.current.setCancellingVisit('visit-1');
      result.current.setCancelReason('  Family emergency ');
    });

    act(() => result.current.handleCancelVisit('visit-1'));

    await waitFor(() => expect(result.current.cancellingVisit).toBeNull());
    expect(onUpdateVisit).toHaveBeenCalledWith(
      'visit-1',
      expect.objectContaining({ status: 'cancelled', cancelReason: 'Family emergency' })
    );
    expect(toast.success).toHaveBeenCalledWith('Visit cancelled');
  });

  it.each([
    ['starts', 'handleMarkVisitInProgress', 'Visit started'],
    ['reschedules', 'handleRescheduleVisit', 'Visit rescheduled'],
    ['completes', 'handleCompleteVisit', 'Visit marked as complete'],
  ] as const)('confirms with a toast when staff %s a visit', async (_label, handler, message) => {
    const { result, onUpdateVisit } = setup();

    act(() => result.current[handler]('visit-1'));

    await waitFor(() => expect(onUpdateVisit).toHaveBeenCalled());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(message));
  });

  it('does not cancel without a reason', () => {
    const { result, onUpdateVisit } = setup();

    act(() => result.current.handleCancelVisit('visit-1'));

    expect(onUpdateVisit).not.toHaveBeenCalled();
  });

  it('reports a failed update and keeps the dialog open', async () => {
    const { result } = setup(vi.fn().mockRejectedValue(new Error('boom')));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    act(() => {
      result.current.setCancellingVisit('visit-1');
      result.current.setCancelReason('Family emergency');
    });

    act(() => result.current.handleCancelVisit('visit-1'));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "We couldn't cancel this visit. Check your connection and try again.",
        expect.objectContaining({ action: expect.objectContaining({ label: 'Retry' }) })
      )
    );
    expect(result.current.cancellingVisit).toBe('visit-1');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('does not blame the connection when the service refuses a change', async () => {
    const { result } = setup(vi.fn().mockRejectedValue(new ValidationError('not staff')));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    act(() => result.current.handleMarkVisitInProgress('visit-1'));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "We couldn't start this visit. Check the details and try again.",
        expect.anything()
      )
    );
  });

  it('does not show the raw error text when scheduling fails', async () => {
    const { result, onScheduleVisit } = setup();
    onScheduleVisit.mockRejectedValue(new Error('SCHEDULE_VISIT requires a scheduledAt timestamp'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    act(() => result.current.handleScheduleVisit());

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "We couldn't schedule this visit. Check your connection and try again.",
        expect.objectContaining({ action: expect.objectContaining({ label: 'Retry' }) })
      )
    );
  });
});
