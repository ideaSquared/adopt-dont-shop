import { Button, toast } from '@adopt-dont-shop/lib.components';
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

  return (
    <section aria-labelledby='created-title' className={styles.panel}>
      <div className={styles.sectionHeader}>
        <h2 id='created-title' className={styles.panelTitle}>
          Created from this browser on {environment}
        </h2>
        <p className={styles.mutedSmall}>Passwords are not kept: copy them when shown.</p>
      </div>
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
                  isLoading={removing === record.id}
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
