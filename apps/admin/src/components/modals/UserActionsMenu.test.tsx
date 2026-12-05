import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '../../test-utils';
import userEvent from '@testing-library/user-event';
import { ConfirmationModal } from './UserActionsMenu';

const renderModal = (props: Partial<React.ComponentProps<typeof ConfirmationModal>> = {}) => {
  const onConfirm = vi.fn();
  render(
    <ConfirmationModal
      isOpen
      onClose={vi.fn()}
      onConfirm={onConfirm}
      title='Suspend User'
      message='Suspend this user?'
      userName='Pat Poe'
      confirmButtonText='Suspend User'
      {...props}
    />
  );
  return onConfirm;
};

describe('ConfirmationModal', () => {
  it('shows the warning it is given, and no "cannot be undone" line when none is given', () => {
    renderModal({ isDanger: true, warning: 'You can lift this on the Edit tab.' });
    expect(screen.getByText(/you can lift this on the edit tab/i)).toBeInTheDocument();
    expect(screen.queryByText(/cannot be undone/i)).not.toBeInTheDocument();
  });

  it('does not show a warning box for a danger action without a warning', () => {
    renderModal({ isDanger: true });
    expect(screen.queryByText(/warning:/i)).not.toBeInTheDocument();
  });

  it('will not confirm a dangerous action until a reason is typed', async () => {
    const onConfirm = renderModal({ isDanger: true, requiresReason: true });
    const confirm = screen.getByRole('button', { name: 'Suspend User' });

    expect(confirm).toBeDisabled();

    await userEvent.type(screen.getByRole('textbox'), '  repeated spam  ');
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);

    expect(onConfirm).toHaveBeenCalledWith('repeated spam');
  });

  it('lets a non-dangerous action confirm without a reason', async () => {
    const onConfirm = renderModal({ requiresReason: true });
    await userEvent.click(screen.getByRole('button', { name: 'Suspend User' }));
    expect(onConfirm).toHaveBeenCalledWith('');
  });
});
