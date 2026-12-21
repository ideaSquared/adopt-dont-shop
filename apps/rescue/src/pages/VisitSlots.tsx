import React, { useState } from 'react';
import {
  Alert,
  Button,
  ConfirmDialog,
  DataTable,
  ErrorState,
  FormField,
  Input,
  PageHeader,
  SelectInput,
  SkeletonCard,
  StatusBadge,
  toast,
  useConfirm,
  type DataTableColumn,
} from '@adopt-dont-shop/lib.components';
import { formatDateTime } from '@adopt-dont-shop/lib.utils';
import { useMyRescueId } from '../hooks/useMyRescueId';
import { useStaff } from '../hooks/useStaff';
import { useCreateVisitSlot, useRemoveVisitSlot, useVisitSlots } from '../hooks/useVisitSlots';
import type { StaffMember } from '../services/staffService';
import type { NewVisitSlot, VisitMode, VisitSlot, VisitType } from '../services/visitSlotService';
import { pageHeaderCard, pageStack } from '../components/shared/page.css';
import PageSection from '../components/shared/PageSection';
import * as styles from './VisitSlots.css';

const VISIT_TYPE_LABELS: Record<VisitType, string> = {
  home_check: 'Home check',
  meet_and_greet: 'Meet and greet',
};

const MODE_LABELS: Record<VisitMode, string> = {
  in_person: 'In person',
  video: 'Video call',
};

const DURATION_OPTIONS = [30, 45, 60, 90, 120].map(minutes => ({
  value: String(minutes),
  label: `${minutes} minutes`,
}));

const VIDEO_LINK_MAX = 2048;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK_TIME = /^\d{2}:\d{2}$/;

type SlotFormValues = {
  date: string;
  time: string;
  durationMinutes: string;
  visitType: VisitType;
  mode: VisitMode;
  videoLink: string;
  checkerUserId: string;
};
type SlotFormErrors = Partial<Record<keyof SlotFormValues, string>>;

const EMPTY_FORM: SlotFormValues = {
  date: '',
  time: '',
  durationMinutes: '60',
  visitType: 'home_check',
  mode: 'in_person',
  videoLink: '',
  checkerUserId: '',
};

// The date and time inputs are in the staff member's own time zone.
const startOf = ({ date, time }: SlotFormValues): Date => new Date(`${date}T${time}`);

const isHttpsUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname !== '' && !/\s/.test(value);
  } catch {
    return false;
  }
};

const timeError = (values: SlotFormValues): string | undefined => {
  if (!CLOCK_TIME.test(values.time)) {
    return 'Choose a start time';
  }
  if (!ISO_DAY.test(values.date)) {
    return undefined;
  }
  return startOf(values).getTime() <= Date.now() ? 'Choose a time in the future' : undefined;
};

const videoLinkError = ({ mode, videoLink }: SlotFormValues): string | undefined => {
  const link = videoLink.trim();
  if (mode !== 'video' || link === '') {
    return undefined;
  }
  if (link.length > VIDEO_LINK_MAX) {
    return `Keep the link to ${VIDEO_LINK_MAX} characters`;
  }
  return isHttpsUrl(link) ? undefined : 'Enter a link that starts with https://';
};

// The app has no Zod; the applications service validates again.
const validate = (values: SlotFormValues): SlotFormErrors => ({
  date: ISO_DAY.test(values.date) ? undefined : 'Choose a date',
  time: timeError(values),
  videoLink: videoLinkError(values),
});

const toNewSlot = (values: SlotFormValues): NewVisitSlot => {
  const link = values.videoLink.trim();
  return {
    startsAt: startOf(values).toISOString(),
    durationMinutes: Number(values.durationMinutes),
    visitType: values.visitType,
    mode: values.mode,
    ...(values.mode === 'video' && link !== '' ? { videoLink: link } : {}),
    ...(values.checkerUserId !== '' ? { checkerUserId: values.checkerUserId } : {}),
  };
};

const staffName = (member: StaffMember): string =>
  `${member.firstName} ${member.lastName}`.trim() || member.email;

type SlotActions = {
  onRemove: (slot: VisitSlot) => void;
  removingSlotId: string | null;
};

const buildColumns = (
  slotById: ReadonlyMap<string, VisitSlot>,
  { onRemove, removingSlotId }: SlotActions
): DataTableColumn[] => [
  { key: 'when', label: 'When' },
  { key: 'length', label: 'Length' },
  { key: 'type', label: 'Visit' },
  { key: 'mode', label: 'How' },
  { key: 'checker', label: 'Checker' },
  {
    key: 'status',
    label: 'Status',
    sortable: false,
    render: (_value, row) =>
      slotById.get(String(row.slotId))?.booked ? (
        <StatusBadge variant="info" label="Booked" />
      ) : (
        <StatusBadge variant="success" label="Free" />
      ),
  },
  {
    key: 'actions',
    label: 'Actions',
    sortable: false,
    render: (_value, row) => {
      const slot = slotById.get(String(row.slotId));
      if (!slot) {
        return null;
      }
      if (slot.booked) {
        return <span className={styles.muted}>Booked slots cannot be removed</span>;
      }
      return (
        <Button
          variant="outline"
          size="sm"
          isLoading={removingSlotId === slot.slotId}
          disabled={removingSlotId !== null}
          aria-label={`Remove the slot on ${row.when}`}
          onClick={() => onRemove(slot)}
        >
          Remove
        </Button>
      );
    },
  },
];

const toRow = (slot: VisitSlot, checkerName: (userId: string) => string) => ({
  slotId: slot.slotId,
  when: formatDateTime(slot.startsAt),
  length: `${slot.durationMinutes} min`,
  type: VISIT_TYPE_LABELS[slot.visitType],
  mode: MODE_LABELS[slot.mode],
  checker: slot.checkerUserId ? checkerName(slot.checkerUserId) : 'Not assigned',
  status: slot.booked ? 'Booked' : 'Free',
});

/**
 * Visit availability (#1931): staff publish the times adopters can book a home check or a
 * meet-and-greet, optionally as a video call and with a checker already chosen, and remove the
 * slots nobody has booked. A booked slot is confirmed immediately, so it cannot be removed here.
 */
const VisitSlots: React.FC = () => {
  const rescueId = useMyRescueId();
  const query = useVisitSlots(rescueId);
  const { staff } = useStaff();
  const createSlot = useCreateVisitSlot(rescueId);
  const removeSlot = useRemoveVisitSlot(rescueId);
  const { confirm, confirmProps } = useConfirm();

  const [values, setValues] = useState<SlotFormValues>(EMPTY_FORM);
  const [errors, setErrors] = useState<SlotFormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const update = <K extends keyof SlotFormValues>(field: K, value: SlotFormValues[K]) => {
    setValues(v => ({ ...v, [field]: value }));
    if (errors[field]) {
      setErrors(prev => ({ ...prev, [field]: undefined }));
    }
  };

  const checkerName = (userId: string): string => {
    const member = staff.find(s => s.userId === userId);
    return member ? staffName(member) : 'A former staff member';
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found = validate(values);
    if (Object.values(found).some(Boolean)) {
      setErrors(found);
      return;
    }
    if (!rescueId) {
      setSubmitError('Your account is not associated with a rescue.');
      return;
    }
    setErrors({});
    setSubmitError(null);
    try {
      await createSlot.mutateAsync(toNewSlot(values));
      // Keep the visit settings so staff can publish a run of slots quickly.
      setValues(v => ({ ...v, time: '' }));
      toast.success('Slot published. Adopters can book it now.');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to publish the slot');
    }
  };

  const handleRemove = async (slot: VisitSlot) => {
    const confirmed = await confirm({
      title: 'Remove this slot?',
      message: `Adopters can no longer book ${VISIT_TYPE_LABELS[slot.visitType].toLowerCase()} on ${formatDateTime(slot.startsAt)}.`,
      confirmText: 'Remove slot',
      cancelText: 'Keep slot',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }
    removeSlot.mutate(slot.slotId, {
      onSuccess: () => toast.success('Slot removed.'),
      onError: err =>
        toast.error(err instanceof Error ? err.message : 'Could not remove the slot.'),
    });
  };

  const slots = query.data ?? [];

  const renderList = () => {
    if (query.isError) {
      return (
        <ErrorState
          size="sm"
          title="Unable to load visit slots"
          message={query.error instanceof Error ? query.error.message : 'Please try again.'}
          onRetry={() => query.refetch()}
        />
      );
    }
    if (!query.data) {
      return (
        <div className={styles.stack}>
          {Array.from({ length: 3 }, (_, i) => (
            <SkeletonCard key={i} lines={2} />
          ))}
        </div>
      );
    }
    return (
      <DataTable
        frameless
        title="Upcoming slots"
        responsive="cards"
        columns={buildColumns(new Map(slots.map(s => [s.slotId, s])), {
          onRemove: handleRemove,
          removingSlotId: removeSlot.isPending ? (removeSlot.variables ?? null) : null,
        })}
        rows={slots.map(slot => toRow(slot, checkerName))}
        emptyMessage="No upcoming slots. Publish one above so adopters can book a visit."
      />
    );
  };

  return (
    <div className={pageStack}>
      <PageHeader
        className={pageHeaderCard}
        title="Visit slots"
        description="The times adopters can book a home check or a meet-and-greet."
      />

      <PageSection
        title="Publish a slot"
        description="Times are in your own time zone. A booked slot is confirmed straight away."
      >
        <form onSubmit={handleSubmit} className={styles.form} noValidate>
          {submitError && <Alert variant="error">{submitError}</Alert>}
          <div className={styles.fieldsGrid}>
            <FormField label="Date" htmlFor="visit-slot-date" required error={errors.date}>
              <Input
                id="visit-slot-date"
                type="date"
                value={values.date}
                onChange={e => update('date', e.target.value)}
                aria-invalid={Boolean(errors.date)}
              />
            </FormField>
            <FormField label="Start time" htmlFor="visit-slot-time" required error={errors.time}>
              <Input
                id="visit-slot-time"
                type="time"
                value={values.time}
                onChange={e => update('time', e.target.value)}
                aria-invalid={Boolean(errors.time)}
              />
            </FormField>
            <FormField label="Length" htmlFor="visit-slot-duration" required>
              <SelectInput
                data-testid="visit-slot-duration"
                options={DURATION_OPTIONS}
                value={values.durationMinutes}
                onChange={next => update('durationMinutes', typeof next === 'string' ? next : '60')}
                fullWidth
              />
            </FormField>
            <FormField label="Visit type" htmlFor="visit-slot-type" required>
              <SelectInput
                data-testid="visit-slot-type"
                options={[
                  { value: 'home_check', label: VISIT_TYPE_LABELS.home_check },
                  { value: 'meet_and_greet', label: VISIT_TYPE_LABELS.meet_and_greet },
                ]}
                value={values.visitType}
                onChange={next =>
                  update('visitType', next === 'meet_and_greet' ? 'meet_and_greet' : 'home_check')
                }
                fullWidth
              />
            </FormField>
            <FormField label="How" htmlFor="visit-slot-mode" required>
              <SelectInput
                data-testid="visit-slot-mode"
                options={[
                  { value: 'in_person', label: MODE_LABELS.in_person },
                  { value: 'video', label: MODE_LABELS.video },
                ]}
                value={values.mode}
                onChange={next => update('mode', next === 'video' ? 'video' : 'in_person')}
                fullWidth
              />
            </FormField>
            <FormField
              label="Checker"
              htmlFor="visit-slot-checker"
              description="Optional. You can also assign one after the visit is booked."
            >
              <SelectInput
                data-testid="visit-slot-checker"
                options={[
                  { value: '', label: 'No checker yet' },
                  ...staff.map(member => ({ value: member.userId, label: staffName(member) })),
                ]}
                value={values.checkerUserId}
                onChange={next => update('checkerUserId', typeof next === 'string' ? next : '')}
                fullWidth
              />
            </FormField>
          </div>
          {values.mode === 'video' && (
            <FormField
              label="Video call link"
              htmlFor="visit-slot-video-link"
              error={errors.videoLink}
              description="Optional. The adopter sees it once they book. It must start with https://."
            >
              <Input
                id="visit-slot-video-link"
                type="url"
                inputMode="url"
                maxLength={VIDEO_LINK_MAX}
                value={values.videoLink}
                onChange={e => update('videoLink', e.target.value)}
                aria-invalid={Boolean(errors.videoLink)}
              />
            </FormField>
          )}
          <div className={styles.actions}>
            <Button type="submit" disabled={createSlot.isPending}>
              {createSlot.isPending ? 'Publishing…' : 'Publish slot'}
            </Button>
          </div>
        </form>
      </PageSection>

      <PageSection
        title="Your availability"
        description="Upcoming slots, soonest first. Free slots can be removed."
      >
        {renderList()}
      </PageSection>

      <ConfirmDialog {...confirmProps} />
    </div>
  );
};

export default VisitSlots;
