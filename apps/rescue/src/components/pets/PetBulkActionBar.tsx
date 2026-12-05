import React, { useState } from 'react';
import { Button, Modal, SelectInput } from '@adopt-dont-shop/lib.components';
import type { PetStatus } from '@adopt-dont-shop/lib.pets';
import * as styles from './PetBulkActionBar.css';

// ADS-646: bulk-action toolbar for the pet grid. Modelled on the existing
// applications BulkActionBar so the multi-select pattern feels familiar to
// staff who already use the applications page. We surface the two AC
// operations (status change + archive) and a Clear control. Result counts
// surface inline once the parent finishes the bulk write.

type InlineStatus = Extract<
  PetStatus,
  'available' | 'pending' | 'adopted' | 'medical_hold' | 'behavioral_hold'
>;

const STATUS_OPTIONS: { value: InlineStatus; label: string }[] = [
  { value: 'available', label: 'Available' },
  { value: 'pending', label: 'Pending' },
  { value: 'adopted', label: 'Adopted' },
  { value: 'medical_hold', label: 'Medical Hold' },
  { value: 'behavioral_hold', label: 'Behavioural Hold' },
];

const pluralisePets = (count: number): string => `${count} ${count === 1 ? 'pet' : 'pets'}`;

const statusLabelOf = (status: PetStatus): string =>
  STATUS_OPTIONS.find(option => option.value === status)?.label ?? status;

const toInlineStatus = (value: string | string[]): InlineStatus => {
  const match = STATUS_OPTIONS.find(option => option.value === value);
  return match ? match.value : 'available';
};

export type PetBulkAction = { type: 'status'; status: PetStatus } | { type: 'archive' };

type PetBulkActionBarProps = {
  selectedCount: number;
  onClearSelection: () => void;
  onBulkAction: (action: PetBulkAction) => Promise<void>;
  busy?: boolean;
  resultSummary?: { successCount: number; failedCount: number } | null;
};

const PetBulkActionBar: React.FC<PetBulkActionBarProps> = ({
  selectedCount,
  onClearSelection,
  onBulkAction,
  busy = false,
  resultSummary,
}) => {
  const [pendingStatus, setPendingStatus] = useState<InlineStatus>('available');
  // Both bulk actions touch every selected pet, so ask before running either.
  const [confirming, setConfirming] = useState<PetBulkAction | null>(null);

  if (selectedCount === 0 && !resultSummary) {
    return null;
  }

  const confirmAction = async () => {
    const action = confirming;
    setConfirming(null);
    if (action) {
      await onBulkAction(action);
    }
  };

  return (
    <div className={styles.container} role="region" aria-label="Bulk pet actions">
      {selectedCount > 0 && (
        <>
          <span>
            <strong>{selectedCount}</strong> selected
          </span>
          <Button variant="ghost" size="sm" onClick={onClearSelection} disabled={busy}>
            Clear
          </Button>
          <span className={styles.spacer} />
          <SelectInput
            label="Set status to"
            value={pendingStatus}
            onChange={value => setPendingStatus(toInlineStatus(value))}
            disabled={busy}
            options={STATUS_OPTIONS}
          />
          <Button
            variant="primary"
            size="sm"
            onClick={() => setConfirming({ type: 'status', status: pendingStatus })}
            disabled={busy}
          >
            {busy ? 'Working…' : 'Apply status'}
          </Button>
          <Button
            variant="warning"
            size="sm"
            onClick={() => setConfirming({ type: 'archive' })}
            disabled={busy}
          >
            Archive
          </Button>
        </>
      )}

      {resultSummary && (
        <span className={styles.fullWidthRow}>
          Bulk action complete: <strong>{resultSummary.successCount}</strong> succeeded,{' '}
          <strong>{resultSummary.failedCount}</strong> failed.
        </span>
      )}

      <Modal
        isOpen={confirming !== null}
        onClose={() => setConfirming(null)}
        title={
          confirming?.type === 'archive'
            ? `Archive ${pluralisePets(selectedCount)}?`
            : `Change ${pluralisePets(selectedCount)} to ${statusLabelOf(pendingStatus)}?`
        }
        size="sm"
      >
        <p>
          {confirming?.type === 'archive'
            ? 'Archived pets are hidden from public search and from your pet list. They are kept, not deleted.'
            : `This sets the status of every selected pet to ${statusLabelOf(pendingStatus)}.`}
        </p>
        <div className={styles.dialogActions}>
          <Button variant="outline" onClick={() => setConfirming(null)}>
            Cancel
          </Button>
          <Button
            variant={confirming?.type === 'archive' ? 'warning' : 'primary'}
            onClick={confirmAction}
          >
            {confirming?.type === 'archive' ? `Archive ${pluralisePets(selectedCount)}` : 'Apply'}
          </Button>
        </div>
      </Modal>
    </div>
  );
};

export default PetBulkActionBar;
