import React from 'react';
import { useHasPermission } from '@adopt-dont-shop/lib.auth';
import { ErrorState, Spinner } from '@adopt-dont-shop/lib.components';
import { useFeatureGate } from '@adopt-dont-shop/lib.feature-flags';
import { APPLICATIONS_VIEW } from '@adopt-dont-shop/lib.types';
import { usePetWaitlist } from '../../hooks/usePetWaitlist';
import * as styles from './PetApplicationCapacityPanel.css';

const APPLICATION_WAITLIST_GATE = 'application_waitlist';

type Props = {
  petId: string;
};

const CapacityStats: React.FC<Props> = ({ petId }) => {
  const { data, isPending, isError, error, refetch } = usePetWaitlist(petId, true);

  if (isPending) {
    return <Spinner size="sm" label="Loading application capacity" />;
  }

  if (isError) {
    return (
      <ErrorState
        title="Could not load application capacity"
        message={error.message}
        onRetry={() => void refetch()}
        size="sm"
      />
    );
  }

  const cap = data.max_open_applications === null ? 'No limit' : String(data.max_open_applications);

  return (
    <dl className={styles.stats}>
      <div>
        <dt className={styles.statLabel}>Max open applications</dt>
        <dd className={styles.statValue}>{cap}</dd>
      </div>
      <div>
        <dt className={styles.statLabel}>Open applications</dt>
        <dd className={styles.statValue}>{data.open_application_count}</dd>
      </div>
      <div>
        <dt className={styles.statLabel}>Waitlist length</dt>
        <dd className={styles.statValue}>{data.waitlist_length}</dd>
      </div>
    </dl>
  );
};

/**
 * Staff-only summary of a pet's application cap, open applications and
 * waitlist. Renders nothing unless the `application_waitlist` gate is on and
 * the user can read applications; the backend enforces the permission too.
 */
export const PetApplicationCapacityPanel: React.FC<Props> = ({ petId }) => {
  const { value: waitlistEnabled } = useFeatureGate(APPLICATION_WAITLIST_GATE);
  const { allowed: canReadApplications, isLoading } = useHasPermission(APPLICATIONS_VIEW);

  if (!waitlistEnabled || isLoading || !canReadApplications) {
    return null;
  }

  return (
    <section className={styles.panel} aria-labelledby="pet-capacity-heading">
      <h3 id="pet-capacity-heading" className={styles.heading}>
        Application capacity
      </h3>
      <CapacityStats petId={petId} />
    </section>
  );
};

export default PetApplicationCapacityPanel;
