import { ApiError } from '@adopt-dont-shop/lib.api';
import { Button } from '@adopt-dont-shop/lib.components';
import { z } from 'zod';

import * as styles from '../App.css';
import { useInvoke } from '../hooks/useOps';

export const LATEST_EMAIL_COMMAND = 'demo.latest-email';

const LatestEmailSchema = z.object({
  subject: z.string(),
  links: z.array(z.string().regex(/^https?:\/\//)),
});

type LatestEmailProps = { email: string };

// Reads the latest email queued for an address (staging sends none) and lists its links.
export const LatestEmail = ({ email }: LatestEmailProps) => {
  const invoke = useInvoke();
  const latest = LatestEmailSchema.safeParse(invoke.data?.result);

  const handleClick = () =>
    invoke.mutate({ command: LATEST_EMAIL_COMMAND, args: { toEmail: email }, mode: 'run' });

  const notQueued = invoke.error instanceof ApiError && invoke.error.status === 404;

  return (
    <>
      <Button
        variant='outline'
        size='sm'
        isLoading={invoke.isPending}
        aria-label={`Latest email for ${email}`}
        onClick={handleClick}
      >
        Latest email
      </Button>
      <div role='status' className={styles.latestEmail}>
        {notQueued && <p className={styles.mutedSmall}>No email queued for this address</p>}
        {invoke.isError && !notQueued && (
          <p className={styles.mutedSmall}>{invoke.error.message}</p>
        )}
        {latest.success && (
          <>
            <p className={styles.mutedSmall}>{latest.data.subject}</p>
            <ul className={styles.emails}>
              {latest.data.links.map(link => (
                <li key={link} className={styles.code}>
                  <a href={link} target='_blank' rel='noopener noreferrer'>
                    {link}
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
};
