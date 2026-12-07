import React from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Button,
  DataTable,
  ErrorState,
  PageHeader,
  SelectInput,
  SkeletonCard,
  StatusBadge,
  type DataTableColumn,
} from '@adopt-dont-shop/lib.components';
import type { StatusBadgeVariant } from '@adopt-dont-shop/lib.types';
import { formatDate } from '@adopt-dont-shop/lib.utils';
import { useCheckIns } from '../hooks/useCheckIns';
import { useMyRescueId } from '../hooks/useMyRescueId';
import type { CheckInMood, RescueCheckIn } from '../services/checkInsService';
import { pageHeaderCard, pageStack } from '../components/shared/page.css';
import PageSection from '../components/shared/PageSection';
import * as styles from './CheckIns.css';

type ShowFilter = 'all' | 'needs-attention';

const SHOW_OPTIONS: { value: ShowFilter; label: string }[] = [
  { value: 'all', label: 'All check-ins' },
  { value: 'needs-attention', label: 'Needs attention' },
];

const MOOD_DISPLAY: Record<CheckInMood, { label: string; variant: StatusBadgeVariant }> = {
  going_well: { label: 'Going well', variant: 'success' },
  some_challenges: { label: 'Some challenges', variant: 'warning' },
  struggling: { label: 'Struggling', variant: 'error' },
};

const parsePage = (value: string | null): number => {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
};

const renderAnswer = (mood: CheckInMood | null | undefined) =>
  mood ? (
    <StatusBadge variant={MOOD_DISPLAY[mood].variant} label={MOOD_DISPLAY[mood].label} />
  ) : (
    <span className={styles.muted}>Awaiting answer</span>
  );

const buildColumns = (moodById: ReadonlyMap<string, CheckInMood | null>): DataTableColumn[] => [
  { key: 'checkIn', label: 'Check-in' },
  { key: 'sent', label: 'Sent' },
  {
    key: 'answer',
    label: 'Answer',
    sortable: false,
    render: (_value, row) => renderAnswer(moodById.get(String(row.checkInId))),
  },
  { key: 'answered', label: 'Answered' },
  {
    key: 'note',
    label: 'Note',
    sortable: false,
    render: value =>
      value ? (
        <span className={styles.note}>{String(value)}</span>
      ) : (
        <span className={styles.muted}>No note</span>
      ),
  },
  {
    key: 'links',
    label: 'Links',
    sortable: false,
    render: (_value, row) => (
      <>
        <Link className={styles.rowLink} to={`/applications/${String(row.applicationId)}`}>
          View application
        </Link>
        {' · '}
        <Link className={styles.rowLink} to={`/pets/${String(row.petId)}`}>
          View pet
        </Link>
      </>
    ),
  },
];

const toRow = (checkIn: RescueCheckIn) => ({
  checkIn: `Day ${checkIn.offsetDays}`,
  checkInId: checkIn.checkInId,
  sent: formatDate(checkIn.sentAt),
  answer: checkIn.mood ? MOOD_DISPLAY[checkIn.mood].label : 'Awaiting answer',
  answered: checkIn.respondedAt ? formatDate(checkIn.respondedAt) : '—',
  note: checkIn.note,
  applicationId: checkIn.applicationId,
  petId: checkIn.petId,
});

const CheckIns: React.FC = () => {
  const rescueId = useMyRescueId();
  const [searchParams, setSearchParams] = useSearchParams();
  const needsAttention = searchParams.get('needsAttention') === 'true';
  const page = parsePage(searchParams.get('page'));

  const query = useCheckIns(rescueId, { needsAttention, page });

  const updateParams = (next: { needsAttention: boolean; page: number }) =>
    setSearchParams(
      prev => {
        const params = new URLSearchParams(prev);
        if (next.needsAttention) {
          params.set('needsAttention', 'true');
        } else {
          params.delete('needsAttention');
        }
        if (next.page > 1) {
          params.set('page', String(next.page));
        } else {
          params.delete('page');
        }
        return params;
      },
      { replace: true }
    );

  const checkIns = query.data?.checkIns ?? [];
  const totalPages = query.data?.totalPages ?? 0;

  const renderList = () => {
    if (query.isError) {
      return (
        <ErrorState
          size="sm"
          title="Unable to load check-ins"
          message={query.error instanceof Error ? query.error.message : 'Please try again.'}
          onRetry={() => query.refetch()}
        />
      );
    }
    if (!query.data) {
      return (
        <div className={styles.skeletonStack}>
          {Array.from({ length: 3 }, (_, i) => (
            <SkeletonCard key={i} lines={2} />
          ))}
        </div>
      );
    }
    return (
      <div className={styles.listStack}>
        <DataTable
          frameless
          title={needsAttention ? 'Check-ins that need attention' : 'Check-ins'}
          responsive="cards"
          columns={buildColumns(new Map(checkIns.map(c => [c.checkInId, c.mood])))}
          rows={checkIns.map(toRow)}
          emptyMessage={
            needsAttention
              ? 'No adopter has said they are struggling.'
              : 'No check-ins have been sent yet.'
          }
        />
        {totalPages > 1 && (
          <nav className={styles.pagination} aria-label="Check-in pages">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => updateParams({ needsAttention, page: page - 1 })}
            >
              Previous page
            </Button>
            <span className={styles.muted}>
              Page {page} of {totalPages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => updateParams({ needsAttention, page: page + 1 })}
            >
              Next page
            </Button>
          </nav>
        )}
      </div>
    );
  };

  return (
    <div className={pageStack}>
      <PageHeader
        className={pageHeaderCard}
        title="Check-ins"
        description="How your adopters say they are getting on after adoption."
      />

      <PageSection title="Filter check-ins" description="Choose which check-ins to show.">
        <div className={styles.filtersGrid}>
          <SelectInput
            label="Show"
            value={needsAttention ? 'needs-attention' : 'all'}
            onChange={value =>
              updateParams({ needsAttention: value === 'needs-attention', page: 1 })
            }
            options={SHOW_OPTIONS}
            fullWidth
          />
        </div>
      </PageSection>

      <PageSection
        title="Post-adoption check-ins"
        description="Most recent activity first. Struggling answers need a follow-up from your team."
      >
        {renderList()}
      </PageSection>
    </div>
  );
};

export default CheckIns;
