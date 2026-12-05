/**
 * UX P0/P1 #7: the backdrop on this modal used to claim role="button" +
 * aria-label="Close modal". That announced an extra "Close modal" button
 * to screen readers when the only real close affordance is the inline
 * Cancel button. Backdrop must be presentational.
 */
import React from 'react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('./StageTransitionModal.css', () => {
  const STRING_EXPORTS = [
    'subtitle',
    'stageDisplay',
    'stageBox',
    'arrow',
    'formField',
    'label',
    'actionList',
    'actionLabel',
    'actionDescription',
    'buttonGroup',
    'noActionsMessage',
  ] as const;
  const out: Record<string, unknown> = {};
  for (const name of STRING_EXPORTS) {
    out[name] = name;
  }
  // Recipe-style exports are callables that return a class name.
  for (const name of ['actionOption'] as const) {
    const fn = (..._args: unknown[]) => name;
    out[name] = Object.assign(fn, { toString: () => name });
  }
  return out;
});

vi.mock('@adopt-dont-shop/lib.components', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.components')>(
    '@adopt-dont-shop/lib.components'
  );
  return {
    Button: actual.Button,
    ConfirmDialog: actual.ConfirmDialog,
    useConfirm: actual.useConfirm,
    FormField: actual.FormField,
    Input: actual.Input,
    Modal: actual.Modal,
    TextArea: actual.TextArea,
    toast: Object.assign(vi.fn(), {
      error: vi.fn(),
      success: vi.fn(),
    }),
  };
});

// Every permission granted unless a test narrows it.
const mockedUseHasPermission = vi.fn();
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useHasPermission: (permission: string) => mockedUseHasPermission(permission),
}));
const grantOnly = (granted: string[]) =>
  mockedUseHasPermission.mockImplementation((permission: string) => ({
    allowed: granted.includes(permission),
    isLoading: false,
    error: null,
  }));

import { toast } from '@adopt-dont-shop/lib.components';
import StageTransitionModal from './StageTransitionModal';

beforeEach(() => {
  mockedUseHasPermission.mockReturnValue({ allowed: true, isLoading: false, error: null });
});

describe('StageTransitionModal backdrop accessibility', () => {
  it('does not expose a "Close modal" button role on the backdrop', () => {
    render(
      <StageTransitionModal
        currentStage="PENDING"
        onClose={vi.fn()}
        onTransition={vi.fn().mockResolvedValue(undefined)}
      />
    );

    expect(screen.queryByRole('button', { name: /close modal/i })).toBeNull();
  });

  it('is announced as a modal dialog named after its heading, with focus inside', async () => {
    render(
      <StageTransitionModal
        currentStage="PENDING"
        onClose={vi.fn()}
        onTransition={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const dialog = screen.getByRole('dialog', { name: 'Transition Application Stage' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));
  });
});

/**
 * Schedule Home Visit, Complete Visit and Make Final Decision each need a
 * value the bulk-update route requires (scheduledAt / outcome / the
 * approve-or-reject decision). The modal used to send only the action and
 * notes, so all three always failed with "... requires ...".
 */
describe('StageTransitionModal actions that need a value', () => {
  const renderModal = (currentStage: 'REVIEWING' | 'VISITING' | 'DECIDING') => {
    const onTransition = vi.fn().mockResolvedValue(undefined);
    render(
      <StageTransitionModal
        currentStage={currentStage}
        onClose={vi.fn()}
        onTransition={onTransition}
      />
    );
    return onTransition;
  };
  const confirm = () => screen.getByRole('button', { name: 'Confirm Transition' });
  const chooseAction = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

  it('asks for the decision before a final decision can be confirmed', () => {
    renderModal('DECIDING');
    chooseAction(/make final decision/i);

    expect(confirm()).toBeDisabled();
  });

  it('sends an approval decision once the reviewer confirms', async () => {
    const onTransition = renderModal('DECIDING');
    chooseAction(/make final decision/i);
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(confirm());
    fireEvent.click(await screen.findByRole('button', { name: 'Approve application' }));

    await waitFor(() => expect(onTransition).toHaveBeenCalled());
    expect(onTransition).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'MAKE_DECISION', data: { status: 'approved' } }),
      undefined
    );
  });

  it('sends a rejection decision with the notes as the reason', async () => {
    const onTransition = renderModal('REVIEWING');
    chooseAction(/make final decision/i);
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    fireEvent.change(screen.getByLabelText(/notes/i), { target: { value: 'Not a fit' } });
    fireEvent.click(confirm());
    fireEvent.click(await screen.findByRole('button', { name: 'Reject application' }));

    await waitFor(() => expect(onTransition).toHaveBeenCalled());
    expect(onTransition).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'MAKE_DECISION', data: { status: 'rejected' } }),
      'Not a fit'
    );
  });

  it('asks when the home visit is and sends it as an ISO timestamp', () => {
    const onTransition = renderModal('REVIEWING');
    chooseAction(/schedule home visit/i);
    expect(confirm()).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/visit date and time/i), {
      target: { value: '2026-11-02T14:30' },
    });
    fireEvent.click(confirm());

    expect(onTransition).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'SCHEDULE_VISIT',
        data: { scheduledAt: new Date('2026-11-02T14:30').toISOString() },
      }),
      undefined
    );
  });

  it('asks how the home visit went before completing it', () => {
    const onTransition = renderModal('VISITING');
    chooseAction(/complete visit/i);
    expect(confirm()).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Passed' }));
    fireEvent.click(confirm());

    expect(onTransition).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'COMPLETE_VISIT', data: { outcome: 'passed' } }),
      undefined
    );
  });
});

describe('StageTransitionModal confirmation of irreversible actions', () => {
  const renderAt = (currentStage: 'PENDING' | 'REVIEWING' | 'VISITING') => {
    const onTransition = vi.fn().mockResolvedValue(undefined);
    render(
      <StageTransitionModal
        currentStage={currentStage}
        onClose={vi.fn()}
        onTransition={onTransition}
      />
    );
    return onTransition;
  };
  const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm Transition' }));

  it('asks before rejecting, naming that the applicant is emailed, and sends nothing until confirmed', async () => {
    const onTransition = renderAt('REVIEWING');
    fireEvent.click(screen.getByRole('button', { name: /reject application/i }));
    submit();

    expect(await screen.findByText(/applicant will be notified by email/i)).toBeInTheDocument();
    expect(onTransition).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Reject application' }));
    await waitFor(() =>
      expect(onTransition).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'REJECT' }),
        undefined
      )
    );
  });

  it('sends nothing when the reviewer goes back', async () => {
    const onTransition = renderAt('REVIEWING');
    fireEvent.click(screen.getByRole('button', { name: /reject application/i }));
    submit();
    fireEvent.click(await screen.findByRole('button', { name: 'Go back' }));

    expect(onTransition).not.toHaveBeenCalled();
  });

  it('asks before withdrawing', async () => {
    const onTransition = renderAt('PENDING');
    fireEvent.click(screen.getByRole('button', { name: /withdraw application/i }));
    submit();

    expect(await screen.findByText('Withdraw this application?')).toBeInTheDocument();
    expect(onTransition).not.toHaveBeenCalled();
  });

  it('does not ask before a routine step such as starting a review', async () => {
    const onTransition = renderAt('PENDING');
    fireEvent.click(screen.getByRole('button', { name: /start review/i }));
    submit();

    await waitFor(() => expect(onTransition).toHaveBeenCalled());
  });
});

describe("StageTransitionModal decision options follow the reviewer's permissions", () => {
  const renderAt = (currentStage: 'PENDING' | 'REVIEWING' | 'DECIDING') =>
    render(
      <StageTransitionModal
        currentStage={currentStage}
        onClose={vi.fn()}
        onTransition={vi.fn().mockResolvedValue(undefined)}
      />
    );

  it('offers no decision to a reviewer who can neither approve nor reject', () => {
    grantOnly(['applications.review']);
    renderAt('REVIEWING');

    expect(screen.getByRole('button', { name: /schedule home visit/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /make final decision/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /reject application/i })).toBeNull();
  });

  it('offers only a rejection to a reviewer who can reject but not approve', () => {
    grantOnly(['applications.review', 'applications.reject']);
    renderAt('DECIDING');
    fireEvent.click(screen.getByRole('button', { name: /make final decision/i }));

    expect(screen.getByRole('button', { name: 'Reject' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });

  it('offers only an approval to a reviewer who can approve but not reject', () => {
    grantOnly(['applications.review', 'applications.approve']);
    renderAt('PENDING');

    expect(screen.queryByRole('button', { name: /reject application/i })).toBeNull();
  });
});

describe('StageTransitionModal feedback', () => {
  const renderPending = (onTransition: () => Promise<void>) => {
    const onClose = vi.fn();
    render(
      <StageTransitionModal currentStage="PENDING" onClose={onClose} onTransition={onTransition} />
    );
    fireEvent.click(screen.getByRole('button', { name: /start review/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Transition' }));
    return onClose;
  };

  it('says the step worked before the window closes', async () => {
    const onClose = renderPending(vi.fn().mockResolvedValue(undefined));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(toast.success).toHaveBeenCalledWith('Review started');
  });

  it('shows a plain message and a retry, never the raw error', async () => {
    renderPending(
      vi.fn().mockRejectedValue(new Error('SCHEDULE_VISIT requires a scheduledAt timestamp'))
    );

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    const [message, options] = vi.mocked(toast.error).mock.calls[0];
    expect(message).toMatch(/couldn't update this application/i);
    expect(message).not.toMatch(/scheduledAt/);
    expect(options).toEqual(
      expect.objectContaining({ action: expect.objectContaining({ label: 'Retry' }) })
    );
  });
});
