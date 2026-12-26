import React from 'react';
import { EmptyState, ErrorState, PageHeader, SkeletonCard } from '@adopt-dont-shop/lib.components';
import { pageHeaderCard, pageStack } from '../components/shared/page.css';
import PageSection from '../components/shared/PageSection';
import { MyVisitCard } from '../components/visits/MyVisitCard';
import * as styles from '../components/visits/visits.css';
import { useMyVisits } from '../hooks/useMyVisits';
import type { MyVisit } from '../services/myVisitService';

const isOpen = ({ status }: MyVisit): boolean => status === 'scheduled' || status === 'in_progress';

const VisitList: React.FC<{ visits: MyVisit[] }> = ({ visits }) => (
  <ul className={styles.list}>
    {visits.map(visit => (
      <MyVisitCard key={visit.id} visit={visit} />
    ))}
  </ul>
);

/**
 * My visits (#1931): the home checks and meet-and-greets assigned to the signed-in volunteer or
 * staff member, who starts each one and records what they found. The service returns only their
 * own.
 */
const MyVisits: React.FC = () => {
  const query = useMyVisits();
  const visits = query.data ?? [];
  const open = visits.filter(isOpen);
  // The service lists soonest first; the most recent finished visit is the useful one.
  const finished = visits.filter(visit => !isOpen(visit)).reverse();

  const renderOpen = () => {
    if (query.isError) {
      return (
        <ErrorState
          size="sm"
          title="Unable to load your visits"
          message={query.error instanceof Error ? query.error.message : 'Please try again.'}
          onRetry={() => query.refetch()}
        />
      );
    }
    if (!query.data) {
      return <SkeletonCard lines={3} />;
    }
    if (open.length === 0) {
      return (
        <EmptyState
          size="sm"
          title="No visits to do"
          description="Visits appear here when the rescue assigns them to you."
        />
      );
    }
    return <VisitList visits={open} />;
  };

  return (
    <div className={pageStack}>
      <PageHeader
        className={pageHeaderCard}
        title="My visits"
        description="The home checks and meet-and-greets assigned to you."
      />
      <PageSection title="To do" description="Soonest first.">
        {renderOpen()}
      </PageSection>
      {finished.length > 0 && (
        <PageSection title="Finished" description="Most recent first.">
          <VisitList visits={finished} />
        </PageSection>
      )}
    </div>
  );
};

export default MyVisits;
