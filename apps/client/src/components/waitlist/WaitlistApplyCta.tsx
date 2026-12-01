import { Button, toast } from '@adopt-dont-shop/lib.components';
import { formatDisplayDate } from '@adopt-dont-shop/lib.utils';
import React from 'react';
import { Link } from 'react-router';
import {
  useApplicationCapacity,
  useJoinWaitlist,
  useLeaveWaitlist,
  useMyWaitlistEntry,
} from './useApplicationWaitlist';
import * as styles from './WaitlistApplyCta.css';

type WaitlistApplyCtaProps = {
  petId: string;
  isAuthenticated: boolean;
  isUnverified: boolean;
  /** Today's apply call to action, shown unchanged unless the pet is paused. */
  applyCta: React.ReactNode;
};

const PAUSED_LABEL = 'Applications paused - join waitlist';

const errorMessage = (err: unknown): string =>
  err instanceof Error && err.message ? err.message : 'Something went wrong. Please try again.';

export const WaitlistApplyCta: React.FC<WaitlistApplyCtaProps> = ({
  petId,
  isAuthenticated,
  isUnverified,
  applyCta,
}) => {
  const capacityQuery = useApplicationCapacity(petId, true);
  const paused = capacityQuery.data?.applications_paused === true;
  const entryQuery = useMyWaitlistEntry(petId, paused && isAuthenticated && !isUnverified);
  const joinMutation = useJoinWaitlist(petId);
  const leaveMutation = useLeaveWaitlist(petId);

  if (!paused || isUnverified) {
    return applyCta;
  }

  if (!isAuthenticated) {
    return (
      <div className={styles.wrapper}>
        <p className={styles.note} role='status'>
          Applications are paused for this pet.
        </p>
        <Link to={`/login?redirect=${encodeURIComponent(`/pets/${petId}`)}`}>
          Sign in to join the waitlist
        </Link>
      </div>
    );
  }

  const entry = entryQuery.data?.entry ?? null;

  if (entry?.status === 'invited') {
    return (
      <div className={styles.wrapper}>
        {applyCta}
        <p className={styles.note} role='status'>
          {entry.invite_expires_at
            ? `A place is being held for you until ${formatDisplayDate(entry.invite_expires_at, { includeTime: true })}.`
            : 'A place is being held for you.'}
        </p>
      </div>
    );
  }

  if (entry?.status === 'waiting') {
    return (
      <div className={styles.wrapper}>
        <p className={styles.note} role='status'>
          You are number {entryQuery.data?.position} on the waitlist.
        </p>
        <Button
          variant='outline'
          onClick={() =>
            leaveMutation.mutate(undefined, {
              onSuccess: () => toast.success('You have left the waitlist'),
              onError: err => toast.error(errorMessage(err)),
            })
          }
          isLoading={leaveMutation.isPending}
          disabled={leaveMutation.isPending}
        >
          Leave waitlist
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.wrapper}>
      <Button
        variant='primary'
        size='lg'
        onClick={() =>
          joinMutation.mutate(undefined, {
            onSuccess: () => toast.success('You have joined the waitlist'),
            onError: err => toast.error(errorMessage(err)),
          })
        }
        isLoading={joinMutation.isPending}
        disabled={joinMutation.isPending || entryQuery.isLoading}
      >
        {PAUSED_LABEL}
      </Button>
    </div>
  );
};
