import { Button, ConfirmDialog, toast, useConfirm } from '@adopt-dont-shop/lib.components';
import { formatDateTime } from '@adopt-dont-shop/lib.utils';
import { useState } from 'react';

import * as styles from '../App.css';
import { useInvoke } from '../hooks/useOps';
import type { CreatedRecord } from '../utils/created-store';
import { LatestEmail } from './LatestEmail';

type CreatedListProps = {
  environment: string;
  records: CreatedRecord[];
  onRemoved: (id: string) => void;
  canReadEmail: boolean;
};

// What this browser created, with the delete command that removes it.
export const CreatedList = ({
  environment,
  records,
  onRemoved,
  canReadEmail,
}: CreatedListProps) => {
  const invoke = useInvoke();
  const [removing, setRemoving] = useState<string | null>(null);
  const [removingAll, setRemovingAll] = useState(false);
  const { confirm, confirmProps } = useConfirm();

  const handleRemove = (record: CreatedRecord) => {
    if (record.cleanup === null) {
      onRemoved(record.id);
      return;
    }
    setRemoving(record.id);
    invoke.mutate(
      { command: record.cleanup.command, args: record.cleanup.args, mode: 'run' },
      {
        onSuccess: () => {
          onRemoved(record.id);
          toast.success(`${record.label}: removed`);
        },
        onError: error => toast.error(error.message),
        onSettled: () => setRemoving(null),
      }
    );
  };

  // One at a time, newest first (the list order), so a kit's rescue goes before older records.
  // A record leaves the list as soon as its delete succeeds; failures stay.
  const removeOne = async (record: CreatedRecord): Promise<boolean> => {
    if (record.cleanup === null) {
      onRemoved(record.id);
      return true;
    }
    try {
      await invoke.mutateAsync({
        command: record.cleanup.command,
        args: record.cleanup.args,
        mode: 'run',
      });
      onRemoved(record.id);
      return true;
    } catch {
      return false;
    }
  };

  const handleRemoveAll = async () => {
    const confirmed = await confirm({
      title: 'Remove everything?',
      message: `This runs the delete command for all ${records.length} records created from this browser on ${environment}.`,
      confirmText: 'Remove all',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }
    setRemovingAll(true);
    const outcomes = await records.reduce<Promise<boolean[]>>(
      async (previous, record) => [...(await previous), await removeOne(record)],
      Promise.resolve([])
    );
    setRemovingAll(false);
    const removed = outcomes.filter(Boolean).length;
    const failed = outcomes.length - removed;
    const summary = `Removed ${removed}, ${failed} failed`;
    if (failed > 0) {
      toast.error(summary);
      return;
    }
    toast.success(summary);
  };

  return (
    <section aria-labelledby='created-title' className={styles.panel}>
      <div className={styles.sectionHeader}>
        <h2 id='created-title' className={styles.panelTitle}>
          Created from this browser on {environment}
        </h2>
        <p className={styles.mutedSmall}>Passwords are not kept: copy them when shown.</p>
        {records.length >= 2 && (
          <div>
            <Button
              variant='danger'
              size='sm'
              className={styles.touchButton}
              isLoading={removingAll}
              onClick={() => void handleRemoveAll()}
            >
              Remove everything
            </Button>
          </div>
        )}
      </div>
      <ConfirmDialog {...confirmProps} />
      {records.length === 0 ? (
        <p className={styles.muted}>Nothing yet.</p>
      ) : (
        <ul className={styles.createdList}>
          {records.map(record => (
            <li key={record.id} className={styles.createdItem}>
              <div className={styles.createdHeader}>
                <h3 className={styles.createdTitle}>{record.label}</h3>
                <Button
                  variant={record.cleanup === null ? 'ghost' : 'danger'}
                  size='sm'
                  className={styles.touchButton}
                  isLoading={removing === record.id}
                  disabled={removingAll}
                  onClick={() => handleRemove(record)}
                >
                  {record.cleanup === null ? 'Forget' : 'Remove'}
                </Button>
              </div>
              <p className={styles.mutedSmall}>{formatDateTime(record.createdAt)}</p>
              {record.emails.length > 0 && (
                <ul aria-label={`${record.label} logins`} className={styles.emails}>
                  {record.emails.map(email => (
                    <li key={email}>
                      <span className={styles.code}>{email}</span>
                      {canReadEmail && <LatestEmail email={email} />}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
