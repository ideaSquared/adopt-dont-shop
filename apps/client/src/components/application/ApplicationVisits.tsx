import React, { useRef, useState } from 'react';
import {
  VISIT_REASON_MAX_CHARS,
  type ApplicationVisit,
  type BookableSlot,
  type VisitType,
} from '@adopt-dont-shop/lib.applications';
import { ConflictError } from '@adopt-dont-shop/lib.api';
import {
  Alert,
  Button,
  ErrorState,
  FormField,
  SelectInput,
  Spinner,
  TextArea,
  toast,
} from '@adopt-dont-shop/lib.components';
import { formatAppointment } from '@adopt-dont-shop/lib.utils';
import {
  useApplicationTimeline,
  useApplicationVisits,
  useBookableSlots,
  useChangeVisit,
  type VisitChange,
} from '@/hooks/useApplicationVisits';
import { VISIT_MODE_LABELS, VISIT_TYPE_LABELS } from './visit-labels';
import { section, sectionTitle } from '@/pages/ApplicationDetailsPage.css';
import * as styles from './ApplicationVisits.css';

// Both limits are enforced by the applications service. Here they only decide what to offer.
const MAX_CHANGES = 2;
const CHANGE_NOTICE_MS = 24 * 60 * 60 * 1000;

const VISIT_TYPES: VisitType[] = ['meet_and_greet', 'home_check'];

const isOpen = ({ status }: ApplicationVisit): boolean =>
  status === 'scheduled' || status === 'in_progress';

const slotLabel = ({ startsAt, durationMinutes, mode }: BookableSlot): string =>
  `${formatAppointment(startsAt)}, ${durationMinutes} minutes, ${VISIT_MODE_LABELS[mode].toLowerCase()}`;

/** Why a visit cannot be changed online, or null when it can. */
const whyLocked = (
  visit: ApplicationVisit,
  changesMade: number,
  isClosed: boolean
): string | null => {
  if (visit.status !== 'scheduled') {
    return null;
  }
  if (isClosed) {
    return 'This application is closed. To change this visit, message the rescue.';
  }
  if (!visit.slotId || !visit.scheduledAt) {
    return 'The rescue arranged this visit. To change it, message the rescue.';
  }
  if (new Date(visit.scheduledAt).getTime() - Date.now() < CHANGE_NOTICE_MS) {
    return 'This visit is less than 24 hours away. To change it, message the rescue.';
  }
  if (changesMade >= MAX_CHANGES) {
    return 'You have moved or cancelled visits twice. To change this one, message the rescue.';
  }
  return null;
};

type SlotPickerProps = {
  label: string;
  slots: BookableSlot[];
  value: string;
  error?: string;
  onChange: (slotId: string) => void;
};

const SlotPicker: React.FC<SlotPickerProps> = ({ label, slots, value, error, onChange }) => (
  <SelectInput
    label={label}
    required
    fullWidth
    value={value}
    placeholder='Select a time'
    options={slots.map(slot => ({ value: slot.slotId, label: slotLabel(slot) }))}
    error={error}
    helperText='Times are UK time.'
    onChange={next => onChange(typeof next === 'string' ? next : '')}
  />
);

type ChangeProps = {
  isPending: boolean;
  onChange: (change: VisitChange, done: string) => Promise<boolean>;
};

const BookVisitForm: React.FC<ChangeProps & { visitType: VisitType; slots: BookableSlot[] }> = ({
  visitType,
  slots,
  isPending,
  onChange,
}) => {
  const [slotId, setSlotId] = useState('');
  const [showError, setShowError] = useState(false);
  const slot = slots.find(s => s.slotId === slotId);
  const typeLabel = VISIT_TYPE_LABELS[visitType];

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!slot) {
      setShowError(true);
      return;
    }
    void onChange(
      { kind: 'book', slotId: slot.slotId },
      `${typeLabel} booked for ${formatAppointment(slot.startsAt)}`
    );
  };

  return (
    <form className={styles.block} onSubmit={handleSubmit} noValidate>
      <h3 className={styles.subheading}>Book a {typeLabel.toLowerCase()}</h3>
      <SlotPicker
        label={`Time for your ${typeLabel.toLowerCase()}`}
        slots={slots}
        value={slot ? slotId : ''}
        error={showError && !slot ? 'Select a time' : undefined}
        onChange={setSlotId}
      />
      <div className={styles.actions}>
        <Button type='submit' disabled={isPending}>
          Book {typeLabel.toLowerCase()}
        </Button>
      </div>
    </form>
  );
};

type ChangeVisitFormProps = ChangeProps & {
  visit: ApplicationVisit;
  /** The times to move to, or null to cancel the visit. */
  slots: BookableSlot[] | null;
  onClose: () => void;
};

const ChangeVisitForm: React.FC<ChangeVisitFormProps> = ({
  visit,
  slots,
  isPending,
  onChange,
  onClose,
}) => {
  const [slotId, setSlotId] = useState('');
  const [reason, setReason] = useState('');
  const [showErrors, setShowErrors] = useState(false);
  const slot = slots?.find(s => s.slotId === slotId);
  const typeLabel = VISIT_TYPE_LABELS[visit.visitType];
  const trimmed = reason.trim();
  const reasonId = `visit-reason-${visit.id}`;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (trimmed === '' || (slots && !slot)) {
      setShowErrors(true);
      return;
    }
    const isDone = await (slot
      ? onChange(
          { kind: 'reschedule', visitId: visit.id, slotId: slot.slotId, reason: trimmed },
          `${typeLabel} moved to ${formatAppointment(slot.startsAt)}`
        )
      : onChange({ kind: 'cancel', visitId: visit.id, reason: trimmed }, `${typeLabel} cancelled`));
    if (isDone) {
      onClose();
    }
  };

  return (
    <form className={styles.block} onSubmit={event => void handleSubmit(event)} noValidate>
      {slots && (
        <SlotPicker
          label='New time'
          slots={slots}
          value={slot ? slotId : ''}
          error={showErrors && !slot ? 'Select a time' : undefined}
          onChange={setSlotId}
        />
      )}
      <FormField
        label={slots ? 'Why do you need to move it?' : 'Why do you need to cancel?'}
        htmlFor={reasonId}
        required
        error={showErrors && trimmed === '' ? 'Give a short reason' : undefined}
        description='The rescue sees this.'
      >
        <TextArea
          id={reasonId}
          value={reason}
          maxLength={VISIT_REASON_MAX_CHARS}
          rows={3}
          onChange={event => setReason(event.target.value)}
        />
      </FormField>
      <p className={styles.hint}>
        You can move or cancel visits online {MAX_CHANGES} times for each application.
      </p>
      <div className={styles.actions}>
        <Button type='submit' disabled={isPending}>
          {slots ? 'Move visit' : 'Cancel this visit'}
        </Button>
        <Button type='button' variant='secondary' onClick={onClose} disabled={isPending}>
          Keep it as it is
        </Button>
      </div>
    </form>
  );
};

type OpenVisitProps = ChangeProps & {
  visit: ApplicationVisit;
  slots: BookableSlot[];
  changesMade: number;
  isClosed: boolean;
};

const OpenVisit: React.FC<OpenVisitProps> = ({
  visit,
  slots,
  changesMade,
  isClosed,
  isPending,
  onChange,
}) => {
  const [changing, setChanging] = useState<'move' | 'cancel' | null>(null);
  const typeLabel = VISIT_TYPE_LABELS[visit.visitType];
  const locked = whyLocked(visit, changesMade, isClosed);
  const canChange = visit.status === 'scheduled' && locked === null;

  return (
    <li className={styles.block}>
      <h3 className={styles.subheading}>{typeLabel}</h3>
      <p className={styles.text}>
        {visit.scheduledAt ? formatAppointment(visit.scheduledAt) : 'Time to be confirmed'}
        {', '}
        {VISIT_MODE_LABELS[visit.mode].toLowerCase()}
      </p>
      {visit.videoLink && (
        <div>
          <a
            className={styles.videoLink}
            href={visit.videoLink}
            target='_blank'
            rel='noopener noreferrer'
          >
            Join the video call
          </a>
        </div>
      )}
      {locked && <p className={styles.hint}>{locked}</p>}
      {canChange && changing === null && (
        <div className={styles.actions}>
          {slots.length > 0 && (
            <Button
              variant='secondary'
              aria-label={`Move ${typeLabel.toLowerCase()}`}
              onClick={() => setChanging('move')}
            >
              Move
            </Button>
          )}
          <Button
            variant='secondary'
            aria-label={`Cancel ${typeLabel.toLowerCase()}`}
            onClick={() => setChanging('cancel')}
          >
            Cancel
          </Button>
        </div>
      )}
      {canChange && changing !== null && (
        <ChangeVisitForm
          key={changing}
          visit={visit}
          slots={changing === 'move' ? slots : null}
          isPending={isPending}
          onChange={onChange}
          onClose={() => setChanging(null)}
        />
      )}
    </li>
  );
};

const failureMessage = (error: unknown): string =>
  error instanceof ConflictError
    ? 'That did not go through. The time may have just been taken, or the visit can no longer be changed online. We have reloaded your visits: try another time, or message the rescue.'
    : 'Something went wrong and we could not save that. Please try again.';

type ApplicationVisitsProps = {
  applicationId: string;
  adopterId: string;
  /** False once the application is decided or withdrawn: nothing more can be booked. */
  canBook: boolean;
  /** True once it is rejected or withdrawn: a booked visit cannot be changed online. */
  isClosed: boolean;
};

/**
 * The adopter's visits (#1932): what is booked, the times they can pick, and moving or cancelling
 * a booking. A booking is confirmed straight away.
 */
export const ApplicationVisits: React.FC<ApplicationVisitsProps> = ({
  applicationId,
  adopterId,
  canBook,
  isClosed,
}) => {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const visitsQuery = useApplicationVisits(applicationId);
  const slotsQuery = useBookableSlots(applicationId, canBook);
  const timelineQuery = useApplicationTimeline(applicationId);
  const changeVisit = useChangeVisit(applicationId);

  const handleChange = async (change: VisitChange, done: string): Promise<boolean> => {
    try {
      await changeVisit.mutateAsync(change);
    } catch {
      return false;
    }
    toast.success(done);
    // The form that was submitted is gone, so take focus back to the start of the section.
    headingRef.current?.focus();
    return true;
  };

  const renderContent = () => {
    if (visitsQuery.isError || slotsQuery.isError) {
      return (
        <ErrorState
          size='sm'
          title='We could not load your visits'
          message='Please try again.'
          onRetry={() => {
            void visitsQuery.refetch();
            if (canBook) {
              void slotsQuery.refetch();
            }
          }}
        />
      );
    }
    if (!visitsQuery.data || (canBook && !slotsQuery.data) || timelineQuery.isPending) {
      return <Spinner label='Loading your visits' />;
    }
    const openVisits = visitsQuery.data.filter(isOpen);
    const slots = canBook ? (slotsQuery.data ?? []) : [];
    const timeline = timelineQuery.data ?? [];
    // An adopted application is closed too, but the API gives its status as "approved".
    const isAdopted = timeline.some(entry => entry.new_status === 'adopted');
    // The service counts moves and the adopter's own cancellations, not the rescue's. Only the
    // timeline says who cancelled; without it, count the moves and let the service refuse.
    const cancelledByAdopter = timeline.filter(
      entry => entry.event_type === 'visit_cancelled' && entry.created_by === adopterId
    ).length;
    const changesMade = visitsQuery.data.reduce(
      (sum, visit) => sum + visit.rescheduleCount,
      cancelledByAdopter
    );
    const slotsFor = (visitType: VisitType) => slots.filter(slot => slot.visitType === visitType);
    const bookableTypes = VISIT_TYPES.filter(
      visitType =>
        slotsFor(visitType).length > 0 && !openVisits.some(v => v.visitType === visitType)
    );

    return (
      <>
        {changeVisit.isError && <Alert variant='error'>{failureMessage(changeVisit.error)}</Alert>}
        {openVisits.length > 0 && (
          <ul className={styles.list}>
            {openVisits.map(visit => (
              <OpenVisit
                key={visit.id}
                visit={visit}
                slots={slotsFor(visit.visitType)}
                changesMade={changesMade}
                isClosed={isClosed || isAdopted}
                isPending={changeVisit.isPending}
                onChange={handleChange}
              />
            ))}
          </ul>
        )}
        {bookableTypes.map(visitType => (
          <BookVisitForm
            key={visitType}
            visitType={visitType}
            slots={slotsFor(visitType)}
            isPending={changeVisit.isPending}
            onChange={handleChange}
          />
        ))}
        {openVisits.length === 0 && bookableTypes.length === 0 && (
          <p className={styles.text}>
            {canBook
              ? 'You have no visits booked, and the rescue has no free times at the moment.'
              : 'You have no visits booked.'}
          </p>
        )}
      </>
    );
  };

  return (
    <section className={section} aria-labelledby='application-visits-title'>
      <h2 id='application-visits-title' ref={headingRef} tabIndex={-1} className={sectionTitle}>
        Visits
      </h2>
      <div className={styles.list}>{renderContent()}</div>
    </section>
  );
};
