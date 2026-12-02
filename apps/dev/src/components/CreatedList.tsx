import { Button, toast } from '@adopt-dont-shop/lib.components';
import { formatDateTime } from '@adopt-dont-shop/lib.utils';
import { useState } from 'react';

import * as styles from '../App.css';
import { useInvoke } from '../hooks/useOps';
import type { CreatedRecord } from '../utils/created-store';

type CreatedListProps = {
  environment: string;
  records: CreatedRecord[];
  onRemoved: (id: string) => void;
};

// What this browser created, with the delete command that removes it.
export const CreatedList = ({ environment, records, onRemoved }: CreatedListProps) => {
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
    <section aria-labelledby='created-title' className={styles.header}>
      <h2 id='created-title' className={styles.sectionTitle}>
        Created from this browser on {environment}
      </h2>
      {records.length === 0 ? (
        <p className={styles.muted}>Nothing yet.</p>
      ) : (
        <ul className={styles.list}>
          {records.map(record => (
            <li key={record.id} className={styles.card}>
              <h3 className={styles.cardTitle}>{record.label}</h3>
              <p className={styles.muted}>{formatDateTime(record.createdAt)}</p>
              {record.emails.length > 0 && (
                <ul aria-label={`${record.label} logins`}>
                  {record.emails.map(email => (
                    <li key={email} className={styles.code}>
                      {email}
                    </li>
                  ))}
                </ul>
              )}
              <div className={styles.actions}>
                <Button
                  variant={record.cleanup === null ? 'ghost' : 'danger'}
                  size='sm'
                  isLoading={removing === record.id}
                  onClick={() => handleRemove(record)}
                >
                  {record.cleanup === null ? 'Forget' : 'Remove'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
