/**
 * Behaviour tests for PetBulkActionBar (ADS-646).
 *
 * Documents the multi-pet status change + archive flow: the bar only
 * surfaces when at least one pet is selected, the status dropdown
 * defaults to "available", and the two AC actions dispatch the right
 * payload up to the parent.
 */

import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders, screen, within } from '../../test-utils/render';
import PetBulkActionBar, { type PetBulkAction } from './PetBulkActionBar';

describe('PetBulkActionBar (ADS-646)', () => {
  it('renders nothing when no pets are selected and no result is pending', () => {
    const { container } = renderWithProviders(
      <PetBulkActionBar
        selectedCount={0}
        onClearSelection={vi.fn()}
        onBulkAction={() => Promise.resolve()}
      />
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('shows the selection count and the action controls when pets are selected', () => {
    renderWithProviders(
      <PetBulkActionBar
        selectedCount={3}
        onClearSelection={vi.fn()}
        onBulkAction={() => Promise.resolve()}
      />
    );

    expect(screen.getByText(/3/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /apply status/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /archive/i })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: /set status to/i })).toBeInTheDocument();
  });

  it('dispatches the selected status when Apply status is clicked', async () => {
    const user = userEvent.setup();
    const onBulkAction = vi.fn<(action: PetBulkAction) => Promise<void>>(() => Promise.resolve());

    renderWithProviders(
      <PetBulkActionBar selectedCount={2} onClearSelection={vi.fn()} onBulkAction={onBulkAction} />
    );

    await user.selectOptions(screen.getByRole('combobox', { name: /set status to/i }), 'adopted');
    await user.click(screen.getByRole('button', { name: /apply status/i }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^apply$/i }));

    expect(onBulkAction).toHaveBeenCalledWith({ type: 'status', status: 'adopted' });
  });

  it('offers medical and behavioral hold instead of a generic hold the pets service rejects (RES-023)', () => {
    renderWithProviders(
      <PetBulkActionBar
        selectedCount={2}
        onClearSelection={vi.fn()}
        onBulkAction={() => Promise.resolve()}
      />
    );

    const optionLabels = within(screen.getByRole('combobox', { name: /set status to/i }))
      .getAllByRole('option')
      .map(option => option.textContent);

    expect(optionLabels).toEqual(expect.arrayContaining(['Medical Hold', 'Behavioural Hold']));
    expect(optionLabels).not.toContain('Hold');
  });

  it.each([
    ['medical_hold', 'Medical Hold'],
    ['behavioral_hold', 'Behavioural Hold'],
  ])('dispatches %s when "%s" is applied (RES-023)', async (status, label) => {
    const user = userEvent.setup();
    const onBulkAction = vi.fn<(action: PetBulkAction) => Promise<void>>(() => Promise.resolve());

    renderWithProviders(
      <PetBulkActionBar selectedCount={2} onClearSelection={vi.fn()} onBulkAction={onBulkAction} />
    );

    await user.selectOptions(
      screen.getByRole('combobox', { name: /set status to/i }),
      screen.getByRole('option', { name: label })
    );
    await user.click(screen.getByRole('button', { name: /apply status/i }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^apply$/i }));

    expect(onBulkAction).toHaveBeenCalledWith({ type: 'status', status });
  });

  it('dispatches an archive action when Archive is clicked', async () => {
    const user = userEvent.setup();
    const onBulkAction = vi.fn<(action: PetBulkAction) => Promise<void>>(() => Promise.resolve());

    renderWithProviders(
      <PetBulkActionBar selectedCount={2} onClearSelection={vi.fn()} onBulkAction={onBulkAction} />
    );

    await user.click(screen.getByRole('button', { name: /archive/i }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /^archive 2 pets$/i })
    );

    expect(onBulkAction).toHaveBeenCalledWith({ type: 'archive' });
  });

  describe('confirmation', () => {
    it('asks before archiving and does nothing until confirmed', async () => {
      const user = userEvent.setup();
      const onBulkAction = vi.fn<(action: PetBulkAction) => Promise<void>>(() => Promise.resolve());

      renderWithProviders(
        <PetBulkActionBar
          selectedCount={3}
          onClearSelection={vi.fn()}
          onBulkAction={onBulkAction}
        />
      );

      await user.click(screen.getByRole('button', { name: /^archive$/i }));

      const dialog = screen.getByRole('dialog');
      expect(
        within(dialog).getByRole('heading', { name: /archive 3 pets\?/i })
      ).toBeInTheDocument();
      expect(within(dialog).getByText(/hidden from public search/i)).toBeInTheDocument();
      expect(onBulkAction).not.toHaveBeenCalled();
    });

    it('does not archive when the dialog is cancelled', async () => {
      const user = userEvent.setup();
      const onBulkAction = vi.fn<(action: PetBulkAction) => Promise<void>>(() => Promise.resolve());

      renderWithProviders(
        <PetBulkActionBar
          selectedCount={2}
          onClearSelection={vi.fn()}
          onBulkAction={onBulkAction}
        />
      );

      await user.click(screen.getByRole('button', { name: /^archive$/i }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /cancel/i }));

      expect(onBulkAction).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('asks before changing status and names the new status and the count', async () => {
      const user = userEvent.setup();
      const onBulkAction = vi.fn<(action: PetBulkAction) => Promise<void>>(() => Promise.resolve());

      renderWithProviders(
        <PetBulkActionBar
          selectedCount={1}
          onClearSelection={vi.fn()}
          onBulkAction={onBulkAction}
        />
      );

      await user.selectOptions(
        screen.getByRole('combobox', { name: /set status to/i }),
        'medical_hold'
      );
      await user.click(screen.getByRole('button', { name: /apply status/i }));

      expect(
        within(screen.getByRole('dialog')).getByRole('heading', {
          name: /change 1 pet to medical hold\?/i,
        })
      ).toBeInTheDocument();
      expect(onBulkAction).not.toHaveBeenCalled();
    });

    it('does not change status when the dialog is cancelled', async () => {
      const user = userEvent.setup();
      const onBulkAction = vi.fn<(action: PetBulkAction) => Promise<void>>(() => Promise.resolve());

      renderWithProviders(
        <PetBulkActionBar
          selectedCount={2}
          onClearSelection={vi.fn()}
          onBulkAction={onBulkAction}
        />
      );

      await user.click(screen.getByRole('button', { name: /apply status/i }));
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /cancel/i }));

      expect(onBulkAction).not.toHaveBeenCalled();
    });
  });

  it('shows a result summary after a bulk action completes', () => {
    renderWithProviders(
      <PetBulkActionBar
        selectedCount={0}
        onClearSelection={vi.fn()}
        onBulkAction={() => Promise.resolve()}
        resultSummary={{ successCount: 4, failedCount: 1 }}
      />
    );

    expect(screen.getByText(/bulk action complete/i)).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
  });

  it('calls onClearSelection when the Clear button is clicked', async () => {
    const user = userEvent.setup();
    const onClearSelection = vi.fn();

    renderWithProviders(
      <PetBulkActionBar
        selectedCount={2}
        onClearSelection={onClearSelection}
        onBulkAction={() => Promise.resolve()}
      />
    );

    await user.click(screen.getByRole('button', { name: /^clear$/i }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
  });
});
