import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ActionSelectionModal } from './ActionSelectionModal';

const DAY_MS = 24 * 60 * 60 * 1000;

const renderModal = (onSubmit = vi.fn()) => {
  render(<ActionSelectionModal isOpen onClose={vi.fn()} onSubmit={onSubmit} reportTitle='Spam' />);
  return onSubmit;
};

const chooseSuspension = () =>
  fireEvent.change(screen.getByLabelText(/action type/i), { target: { value: 'user_suspended' } });

const submitWithReason = () => {
  fireEvent.change(screen.getByLabelText(/reason \(visible to user\)/i), {
    target: { value: 'repeated spam' },
  });
  fireEvent.click(screen.getByRole('button', { name: /suspend user/i }));
};

describe('ActionSelectionModal default and submit label', () => {
  it('does not preselect an action, so nothing can be submitted yet', () => {
    const onSubmit = renderModal();
    fireEvent.change(screen.getByLabelText(/reason \(visible to user\)/i), {
      target: { value: 'looks wrong' },
    });

    const submit = screen.getByRole('button', { name: 'Take action' });
    expect(submit).toBeDisabled();
    fireEvent.click(submit);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('names the dismiss action on the submit button', () => {
    const onSubmit = renderModal();
    fireEvent.change(screen.getByLabelText(/action type/i), { target: { value: 'no_action' } });
    fireEvent.change(screen.getByLabelText(/reason \(visible to user\)/i), {
      target: { value: 'not a breach' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss report' }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ actionType: 'no_action' }));
  });

  it('names the suspension length on the submit button', () => {
    renderModal();
    chooseSuspension();
    expect(screen.getByRole('button', { name: 'Suspend user for 7 days' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/suspension duration/i), { target: { value: '0' } });
    expect(screen.getByRole('button', { name: 'Suspend user indefinitely' })).toBeInTheDocument();
  });
});

describe('ActionSelectionModal suspension duration', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('offers 1 day, 7 days, 30 days and indefinite', () => {
    renderModal();
    chooseSuspension();

    const options = Array.from(
      screen.getByLabelText(/suspension duration/i).querySelectorAll('option')
    ).map(option => option.textContent);
    expect(options).toEqual(['1 day', '7 days', '30 days', 'Indefinite']);
  });

  it('defaults to 7 days and submits the duration in days', () => {
    const onSubmit = renderModal();
    chooseSuspension();
    submitWithReason();

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'user_suspended', duration: 7 })
    );
  });

  it('submits no duration for an indefinite suspension', () => {
    const onSubmit = renderModal();
    chooseSuspension();
    fireEvent.change(screen.getByLabelText(/suspension duration/i), { target: { value: '0' } });
    submitWithReason();

    expect(onSubmit.mock.calls[0][0].duration).toBeUndefined();
  });

  it('shows the recorded expiry date and says the account needs manual reactivation', () => {
    renderModal();
    chooseSuspension();
    fireEvent.change(screen.getByLabelText(/suspension duration/i), { target: { value: '30' } });

    const ends = new Date(Date.now() + 30 * DAY_MS).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const note = screen.getByText(new RegExp(`recorded expiry date is ${ends}`, 'i'));
    expect(note).toBeInTheDocument();
    expect(note.textContent).toMatch(/reactivate the account manually/i);
  });

  it('says there is no end date for an indefinite suspension', () => {
    renderModal();
    chooseSuspension();
    fireEvent.change(screen.getByLabelText(/suspension duration/i), { target: { value: '0' } });

    expect(screen.getByText(/no expiry date/i)).toBeInTheDocument();
  });
});

describe('ActionSelectionModal dialog behaviour', () => {
  it('is a labelled dialog that closes on Escape', () => {
    const onClose = vi.fn();
    render(<ActionSelectionModal isOpen onClose={onClose} onSubmit={vi.fn()} reportTitle='Spam' />);

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Take Moderation Action' }), {
      key: 'Escape',
    });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when closed', () => {
    render(
      <ActionSelectionModal
        isOpen={false}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        reportTitle='Spam'
      />
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the error passed in', () => {
    render(
      <ActionSelectionModal
        isOpen
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        reportTitle='Spam'
        error='Nope'
      />
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Nope');
  });
});
