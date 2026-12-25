import React, { useState } from 'react';
import { Button, StatusBadge, toast } from '@adopt-dont-shop/lib.components';
import { formatDateTime, formatPhoneNumber } from '@adopt-dont-shop/lib.utils';
import { useCompleteVisit, useStartVisit } from '../../hooks/useMyVisits';
import type { MyVisit, RecordedOutcome } from '../../services/myVisitService';
import { humanise } from '../../utils/humanise';
import {
  VISIT_MODE_LABELS,
  VISIT_STATUS_BADGES,
  VISIT_TYPE_LABELS,
  visitOutcomeLabel,
} from '../../utils/visits';
import { RecordOutcomeForm } from './RecordOutcomeForm';
import * as styles from './visits.css';

// The gateway does not say why it refused, so say what usually explains it.
const START_FAILED =
  'Could not start the visit. The rescue may have changed it, so your visits have been reloaded.';
const OUTCOME_FAILED =
  'Could not save the outcome. The rescue may have changed this visit. Try again, or ask them.';

const petOf = ({ petType, petBreed }: MyVisit): string | undefined =>
  [petBreed, petType && humanise(petType)].filter(Boolean).join(', ') || undefined;

const Detail: React.FC<{ term: string; children: React.ReactNode }> = ({ term, children }) =>
  children ? (
    <div>
      <dt className={styles.term}>{term}</dt>
      <dd className={styles.value}>{children}</dd>
    </div>
  ) : null;

/** One visit assigned to the signed-in checker: where, when and who, and what they do next. */
export const MyVisitCard: React.FC<{ visit: MyVisit }> = ({ visit }) => {
  const [isRecording, setIsRecording] = useState(false);
  const startVisit = useStartVisit();
  const completeVisit = useCompleteVisit();

  const when = formatDateTime(visit.scheduledAt ?? `${visit.scheduledDate}T${visit.scheduledTime}`);
  const isOpen = visit.status === 'scheduled' || visit.status === 'in_progress';
  const badge = VISIT_STATUS_BADGES[visit.status];

  const handleStart = () =>
    startVisit.mutate(visit, {
      onSuccess: () => toast.success('Visit started. Record the outcome when you finish.'),
      onError: () => toast.error(START_FAILED),
    });

  const handleOutcome = (recorded: RecordedOutcome) =>
    completeVisit.mutate(
      { visit, recorded },
      {
        onSuccess: () => {
          setIsRecording(false);
          toast.success('Outcome saved.');
        },
      }
    );

  return (
    <li className={styles.visit}>
      <div className={styles.visitHeader}>
        <h3 className={styles.visitTitle}>
          {VISIT_TYPE_LABELS[visit.visitType]}, {when}
        </h3>
        <StatusBadge variant={badge.variant} label={badge.label} />
      </div>

      <dl className={styles.details}>
        <Detail term="Applicant">{visit.applicantName}</Detail>
        <Detail term="Phone">
          {visit.applicantPhone && (
            <a className={styles.inlineLink} href={`tel:${visit.applicantPhone}`}>
              {formatPhoneNumber(visit.applicantPhone)}
            </a>
          )}
        </Detail>
        <Detail term="How">{VISIT_MODE_LABELS[visit.mode]}</Detail>
        <Detail term="Address">{visit.address}</Detail>
        <Detail term="Pet">{petOf(visit)}</Detail>
        <Detail term="Notes from the rescue">{visit.notes}</Detail>
        <Detail term="Outcome">
          {visit.outcome && visitOutcomeLabel(visit.outcome, visit.visitType)}
        </Detail>
        <Detail term="What you found">{visit.outcomeNotes}</Detail>
      </dl>

      {isOpen && visit.videoLink && (
        <div>
          <a
            className={styles.inlineLink}
            href={visit.videoLink}
            target="_blank"
            rel="noopener noreferrer"
          >
            Join the video call
          </a>
        </div>
      )}

      {visit.status === 'scheduled' && (
        <div className={styles.actions}>
          <Button
            onClick={handleStart}
            isLoading={startVisit.isPending}
            aria-label={`Start the visit on ${when}`}
          >
            Start visit
          </Button>
        </div>
      )}

      {visit.status === 'in_progress' && !isRecording && (
        <div className={styles.actions}>
          <Button
            onClick={() => setIsRecording(true)}
            aria-label={`Record the outcome of the visit on ${when}`}
          >
            Record outcome
          </Button>
        </div>
      )}

      {visit.status === 'in_progress' && isRecording && (
        <RecordOutcomeForm
          visitId={visit.id}
          visitType={visit.visitType}
          isSaving={completeVisit.isPending}
          error={completeVisit.isError ? OUTCOME_FAILED : null}
          onSubmit={handleOutcome}
          onCancel={() => {
            completeVisit.reset();
            setIsRecording(false);
          }}
        />
      )}
    </li>
  );
};
