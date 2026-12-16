import React, { useId, useState } from 'react';
import {
  Alert,
  Button,
  ConfirmDialog,
  ErrorState,
  SelectInput,
  SkeletonCard,
  StatusBadge,
  toast,
  useConfirm,
} from '@adopt-dont-shop/lib.components';
import { formatDate } from '@adopt-dont-shop/lib.utils';
import {
  useDecideRecruitmentApplication,
  useRecruitmentApplications,
} from '../../hooks/useRecruitmentApplications';
import type {
  RecruitmentApplication,
  RecruitmentDecision,
  RecruitmentFilter,
  RecruitmentKind,
  RecruitmentStatus,
} from '../../services/recruitmentService';
import * as styles from './RecruitmentApplicationsPanel.css';

type KindFilter = 'all' | RecruitmentKind;
type StatusFilter = 'all' | RecruitmentStatus;

const KIND_OPTIONS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'foster', label: 'Foster' },
  { value: 'volunteer', label: 'Volunteer' },
];

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'submitted', label: 'Waiting for a decision' },
  { value: 'approved', label: 'Approved' },
  { value: 'declined', label: 'Declined' },
  { value: 'withdrawn', label: 'Withdrawn' },
  { value: 'all', label: 'All' },
];

const STATUS_BADGES: Record<
  RecruitmentStatus,
  { label: string; variant: 'info' | 'success' | 'error' | 'neutral' }
> = {
  submitted: { label: 'Submitted', variant: 'info' },
  approved: { label: 'Approved', variant: 'success' },
  declined: { label: 'Declined', variant: 'error' },
  withdrawn: { label: 'Withdrawn', variant: 'neutral' },
};

const KIND_LABELS: Record<RecruitmentKind, string> = {
  foster: 'Foster',
  volunteer: 'Volunteer',
};

const isKindFilter = (value: unknown): value is KindFilter =>
  KIND_OPTIONS.some(option => option.value === value);
const isStatusFilter = (value: unknown): value is StatusFilter =>
  STATUS_OPTIONS.some(option => option.value === value);

const toFilter = (kind: KindFilter, status: StatusFilter): RecruitmentFilter => ({
  ...(kind === 'all' ? {} : { kind }),
  ...(status === 'all' ? {} : { status }),
});

const capitalise = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);
const yesNo = (value: boolean): string => (value ? 'Yes' : 'No');

const approvedMessage = (kind: RecruitmentKind): string =>
  kind === 'foster'
    ? 'Foster approved. Their foster profile has been created and they have been told.'
    : 'Volunteer approved. The applicant has been told.';

type ApplicationCardProps = {
  application: RecruitmentApplication;
  deciding: boolean;
  onDecide: (application: RecruitmentApplication, decision: RecruitmentDecision) => void;
};

const ApplicationCard: React.FC<ApplicationCardProps> = ({ application, deciding, onDecide }) => {
  const headingId = useId();
  const { answers } = application;
  const badge = STATUS_BADGES[application.status];

  return (
    <li>
      <article aria-labelledby={headingId} className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 id={headingId} className={styles.cardTitle}>
            {KIND_LABELS[application.kind]} application
          </h3>
          <StatusBadge variant={badge.variant} label={badge.label} />
        </div>
        <p className={styles.meta}>Applied {formatDate(application.createdAt)}</p>
        <dl className={styles.answers}>
          <dt>Why they want to help</dt>
          <dd>{answers.reason}</dd>
          <dt>Experience</dt>
          <dd>{answers.experience}</dd>
          <dt>Comfortable with</dt>
          <dd>{answers.speciesComfort.map(capitalise).join(', ')}</dd>
          <dt>Availability</dt>
          <dd>{answers.availability}</dd>
          <dt>Other pets at home</dt>
          <dd>{yesNo(answers.hasOtherPets)}</dd>
          <dt>Children at home</dt>
          <dd>{yesNo(answers.hasChildren)}</dd>
        </dl>
        {application.status === 'submitted' && (
          <div className={styles.actions}>
            <Button
              variant="outline"
              size="sm"
              disabled={deciding}
              onClick={() => onDecide(application, 'declined')}
            >
              Decline
            </Button>
            <Button size="sm" disabled={deciding} onClick={() => onDecide(application, 'approved')}>
              Approve
            </Button>
          </div>
        )}
      </article>
    </li>
  );
};

type RecruitmentApplicationsPanelProps = {
  rescueId: string | null;
};

/**
 * Staff review of foster and volunteer applications (#1922). The rescue
 * service scopes the list to the staff member's rescue and notifies the
 * applicant of each decision; approving a foster creates their foster profile.
 */
const RecruitmentApplicationsPanel: React.FC<RecruitmentApplicationsPanelProps> = ({
  rescueId,
}) => {
  const [kind, setKind] = useState<KindFilter>('all');
  const [status, setStatus] = useState<StatusFilter>('submitted');
  const [actionError, setActionError] = useState<string | null>(null);
  const { confirm, confirmProps } = useConfirm();

  const query = useRecruitmentApplications(rescueId, toFilter(kind, status));
  const decideMutation = useDecideRecruitmentApplication();

  const handleDecide = async (
    application: RecruitmentApplication,
    decision: RecruitmentDecision
  ) => {
    if (decision === 'declined') {
      const confirmed = await confirm({
        title: 'Decline this application?',
        message: 'The applicant will be told their application was declined.',
        confirmText: 'Decline',
        cancelText: 'Cancel',
        variant: 'danger',
      });
      if (!confirmed) {
        return;
      }
    }
    try {
      setActionError(null);
      await decideMutation.mutateAsync({ applicationId: application.applicationId, decision });
      toast.success(
        decision === 'approved'
          ? approvedMessage(application.kind)
          : 'Application declined. The applicant has been told.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to save the decision');
    }
  };

  const applications = query.data ?? [];

  return (
    <div className={styles.panel}>
      <div className={styles.filtersGrid}>
        <SelectInput
          label="Type"
          value={kind}
          onChange={value => setKind(isKindFilter(value) ? value : 'all')}
          options={KIND_OPTIONS}
          fullWidth
        />
        <SelectInput
          label="Status"
          value={status}
          onChange={value => setStatus(isStatusFilter(value) ? value : 'submitted')}
          options={STATUS_OPTIONS}
          fullWidth
        />
      </div>

      {actionError && <Alert variant="error">{actionError}</Alert>}

      {query.isError ? (
        <ErrorState
          size="sm"
          title="Unable to load applications"
          message={query.error instanceof Error ? query.error.message : 'Please try again.'}
          onRetry={() => {
            query.refetch();
          }}
        />
      ) : query.isPending ? (
        <div className={styles.panel}>
          {Array.from({ length: 2 }, (_, i) => (
            <SkeletonCard key={i} lines={3} />
          ))}
        </div>
      ) : applications.length === 0 ? (
        <p className={styles.meta}>No applications match these filters.</p>
      ) : (
        <ul className={styles.list}>
          {applications.map(application => (
            <ApplicationCard
              key={application.applicationId}
              application={application}
              deciding={decideMutation.isPending}
              onDecide={handleDecide}
            />
          ))}
        </ul>
      )}

      <ConfirmDialog {...confirmProps} />
    </div>
  );
};

export default RecruitmentApplicationsPanel;
