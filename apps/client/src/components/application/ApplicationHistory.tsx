import React from 'react';
import type { ApplicationTimelineEntry } from '@adopt-dont-shop/lib.applications';
import { ErrorState, Spinner } from '@adopt-dont-shop/lib.components';
import { formatAppointment, formatDisplayDate } from '@adopt-dont-shop/lib.utils';
import { useApplicationTimeline } from '@/hooks/useApplicationVisits';
import { section, sectionTitle } from '@/pages/ApplicationDetailsPage.css';
import { VISIT_TYPE_LABELS } from './visit-labels';
import * as styles from './ApplicationVisits.css';

const STATUS_TEXT: Record<string, string> = {
  draft: 'Application started',
  submitted: 'Application sent',
  under_review: 'Application being reviewed',
  home_visit_scheduled: 'Application moved to the home visit stage',
  home_visit_completed: 'Home visit stage finished',
  approved: 'Application approved',
  rejected: 'Application not taken forward',
  withdrawn: 'Application withdrawn',
  adopted: 'Adoption completed',
};

// Says what happened to the visit and nothing about the application: a visit entry is not a
// status change.
const visitText = (entry: ApplicationTimelineEntry): string | null => {
  const type = entry.visit_type ? VISIT_TYPE_LABELS[entry.visit_type] : 'Visit';
  const when = entry.visit_scheduled_at ? formatAppointment(entry.visit_scheduled_at) : null;
  switch (entry.event_type) {
    case 'visit_booked':
      return when ? `${type} booked for ${when}` : `${type} booked`;
    case 'visit_rescheduled':
      return when ? `${type} moved to ${when}` : `${type} moved`;
    case 'visit_cancelled':
      return `${type} cancelled`;
    case 'visit_completed':
      return `${type} completed`;
    default:
      return null;
  }
};

const entryText = (entry: ApplicationTimelineEntry): string =>
  (entry.event_type === 'status_change' ? STATUS_TEXT[entry.new_status ?? ''] : visitText(entry)) ??
  entry.title;

type ApplicationHistoryProps = { applicationId: string; adopterId: string };

/** What has happened to the application and its visits, newest first (#1934). */
export const ApplicationHistory: React.FC<ApplicationHistoryProps> = ({
  applicationId,
  adopterId,
}) => {
  const query = useApplicationTimeline(applicationId);

  const renderContent = () => {
    if (query.isError) {
      return (
        <ErrorState
          size='sm'
          title='We could not load your history'
          message='Please try again.'
          onRetry={() => void query.refetch()}
        />
      );
    }
    if (!query.data) {
      return <Spinner label='Loading your history' />;
    }
    return (
      <ol className={styles.list}>
        {[...query.data].reverse().map(entry => (
          <li key={entry.id} className={styles.historyEntry}>
            <span className={styles.text}>{entryText(entry)}</span>
            <span className={styles.hint}>
              {formatDisplayDate(entry.created_at, { includeTime: true })}, by{' '}
              {entry.created_by === adopterId ? 'you' : 'the rescue'}
            </span>
          </li>
        ))}
      </ol>
    );
  };

  return (
    <section className={section} aria-labelledby='application-history-title'>
      <h2 id='application-history-title' className={sectionTitle}>
        History
      </h2>
      {renderContent()}
    </section>
  );
};
