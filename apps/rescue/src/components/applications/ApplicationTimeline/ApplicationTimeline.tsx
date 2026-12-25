import React from 'react';
import {
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CalendarX,
  Circle,
  ClipboardCheck,
  ClipboardList,
  FileText,
  House,
  Phone,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import {
  Alert,
  Button,
  EmptyState,
  FormField,
  SelectInput,
  TextArea,
} from '@adopt-dont-shop/lib.components';
import { getStatusDisplay } from '@adopt-dont-shop/lib.types';
import { formatCustomDate, formatDateTime, formatTime } from '@adopt-dont-shop/lib.utils';
import {
  TimelineEventType,
  type ApplicationTimeline as ApplicationTimelineType,
} from '../../../types/applications';
import * as styles from '../ApplicationReview.css';
import { humanise } from '../../../utils/humanise';
import { visitOutcomeLabel } from '../../../utils/visits';

const formatStatusName = (status: string): string => getStatusDisplay('application', status).label;

// Event details are free-form: nested objects and lists print as plain sentences, never JSON.
const formatDetailValue = (value: unknown): string => {
  if (value === null || value === undefined || value === '') {
    return 'None';
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  if (Array.isArray(value)) {
    return value.length === 0 ? 'None' : value.map(formatDetailValue).join(', ');
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value);
    return entries.length === 0
      ? 'None'
      : entries.map(([key, inner]) => `${humanise(key)}: ${formatDetailValue(inner)}`).join('; ');
  }
  return String(value);
};

const EVENT_TYPE_OPTIONS: { value: TimelineEventType; label: string }[] = [
  { value: TimelineEventType.NOTE_ADDED, label: 'Note' },
  { value: TimelineEventType.REFERENCE_CONTACTED, label: 'Reference Check' },
  { value: TimelineEventType.HOME_VISIT_SCHEDULED, label: 'Home Visit' },
  { value: TimelineEventType.MANUAL_OVERRIDE, label: 'Manual Override' },
];

const toEventType = (value: string | string[]): TimelineEventType =>
  EVENT_TYPE_OPTIONS.find(option => option.value === value)?.value ?? TimelineEventType.NOTE_ADDED;

// Compact relative stamp ("Today at 14:30", "3 days ago", "1 Jun"). The shared
// formatRelativeDate always reads "x days ago", so it is not equivalent here.
const formatTimelineTimestamp = (timestamp: string): string => {
  const date = new Date(timestamp);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays === 0) {
    return `Today at ${formatTime(date)}`;
  }
  if (diffDays === 1) {
    return `Yesterday at ${formatTime(date)}`;
  }
  if (diffDays < 7) {
    return `${diffDays} days ago`;
  }
  return formatCustomDate(date, date.getFullYear() !== now.getFullYear() ? 'd MMM yyyy' : 'd MMM');
};

const TIMELINE_ICONS: Record<string, LucideIcon> = {
  status_change: ClipboardList,
  reference_check: Phone,
  home_visit: House,
  note: FileText,
  system: Settings,
  visit_booked: CalendarPlus,
  visit_rescheduled: CalendarClock,
  visit_cancelled: CalendarX,
  visit_completed: CalendarCheck,
  visit_outcome: ClipboardCheck,
};

const VISIT_EVENTS: ReadonlySet<string> = new Set([
  'visit_booked',
  'visit_rescheduled',
  'visit_cancelled',
  'visit_completed',
  'visit_outcome',
]);

// Says what happened to the visit. It never mentions the application's status, because a visit
// entry is not a status change.
const visitDescription = (event: ApplicationTimelineType): string => {
  if (event.visitOutcome) {
    return `Outcome: ${visitOutcomeLabel(event.visitOutcome, event.visitType)}`;
  }
  if (event.visitScheduledAt) {
    return `Visit time: ${formatDateTime(event.visitScheduledAt)}`;
  }
  return event.description;
};

const describeEvent = (event: ApplicationTimelineType): string => {
  if (VISIT_EVENTS.has(event.event)) {
    return visitDescription(event);
  }
  return event.event === 'status_change' && typeof event.data?.newStatus === 'string'
    ? `Status changed to: ${formatStatusName(event.data.newStatus)}`
    : event.description;
};

const getEventTitle = (event: string): string => {
  switch (event) {
    case 'status_change':
      return 'Status Updated';
    case 'reference_check':
      return 'Reference Check';
    case 'home_visit':
      return 'Home Visit';
    case 'note':
      return 'Note Added';
    case 'system':
      return 'System Event';
    default:
      return event
        .split('_')
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
  }
};

type ApplicationTimelineProps = {
  timeline: ApplicationTimelineType[];
  timelineError?: string | null;
  /** Names by user id. The service records who did something as an id. */
  people?: ReadonlyMap<string, string>;
  showAddEvent: boolean;
  setShowAddEvent: (show: boolean) => void;
  newEventType: TimelineEventType;
  setNewEventType: (type: TimelineEventType) => void;
  newEventDescription: string;
  setNewEventDescription: (desc: string) => void;
  isAddingEvent: boolean;
  onAddEvent: () => void;
};

export const ApplicationTimeline: React.FC<ApplicationTimelineProps> = ({
  timeline,
  timelineError,
  people,
  showAddEvent,
  setShowAddEvent,
  newEventType,
  setNewEventType,
  newEventDescription,
  setNewEventDescription,
  isAddingEvent,
  onAddEvent,
}) => (
  <div className={styles.section}>
    <div className={styles.sectionHeader}>
      <h3 className={styles.sectionTitle}>Application Timeline</h3>
      <Button onClick={() => setShowAddEvent(!showAddEvent)}>
        {showAddEvent ? 'Cancel' : 'Add Event'}
      </Button>
    </div>

    {showAddEvent && (
      <div className={styles.addEventForm}>
        <h4 className={styles.addEventTitle}>Add Timeline Event</h4>
        <div className={styles.formRow}>
          <div className={styles.formGroup}>
            <SelectInput
              label="Event Type"
              value={newEventType}
              onChange={value => setNewEventType(toEventType(value))}
              options={EVENT_TYPE_OPTIONS}
              fullWidth
            />
          </div>
        </div>
        <div className={styles.formRow}>
          <div className={styles.formGroup}>
            <FormField label="Description" htmlFor="timeline-event-desc">
              <TextArea
                id="timeline-event-desc"
                value={newEventDescription}
                onChange={e => setNewEventDescription(e.target.value)}
                placeholder="Enter event description..."
                rows={3}
              />
            </FormField>
          </div>
        </div>
        <div className={styles.formActions}>
          <Button
            variant="secondary"
            onClick={() => {
              setShowAddEvent(false);
              setNewEventDescription('');
              setNewEventType(TimelineEventType.NOTE_ADDED);
            }}
          >
            Cancel
          </Button>
          <Button onClick={onAddEvent} disabled={!newEventDescription.trim() || isAddingEvent}>
            {isAddingEvent ? 'Adding...' : 'Add Event'}
          </Button>
        </div>
      </div>
    )}

    <div className={styles.timelineContainer}>
      {timelineError ? (
        <Alert variant="error">
          <p>Failed to load timeline events.</p>
          <p>{timelineError}</p>
        </Alert>
      ) : timeline.length === 0 ? (
        <EmptyState
          title="No timeline events yet."
          description="Timeline events will appear here as actions are taken on this application."
          size="sm"
        />
      ) : (
        timeline
          .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
          .map(event => {
            const iconType = (
              ['status_change', 'reference_check', 'home_visit', 'note', 'system'] as const
            ).includes(
              event.event as 'status_change' | 'reference_check' | 'home_visit' | 'note' | 'system'
            )
              ? (event.event as
                  'status_change' | 'reference_check' | 'home_visit' | 'note' | 'system')
              : VISIT_EVENTS.has(event.event)
                ? 'home_visit'
                : 'default';

            const EventIcon = TIMELINE_ICONS[event.event] ?? Circle;

            return (
              <div key={event.id} className={styles.timelineItem}>
                <div className={styles.timelineIcon({ type: iconType })}>
                  <EventIcon size="1em" aria-hidden="true" />
                </div>
                <div className={styles.timelineContent}>
                  <div className={styles.timelineHeader}>
                    <h4 className={styles.timelineTitle}>
                      {VISIT_EVENTS.has(event.event) && event.title
                        ? event.title
                        : getEventTitle(event.event)}
                    </h4>
                    <span className={styles.timelineTimestamp}>
                      {formatTimelineTimestamp(event.timestamp)}
                    </span>
                  </div>
                  <p className={styles.timelineDescription}>{describeEvent(event)}</p>
                  {event.data && Object.keys(event.data).length > 0 && (
                    <div className={styles.timelineData}>
                      <strong>Details:</strong>
                      {typeof event.data.oldStatus === 'string' &&
                      typeof event.data.newStatus === 'string' ? (
                        <div className={styles.statusChangeBlock}>
                          <span className={styles.oldStatusText}>
                            From: {formatStatusName(event.data.oldStatus)}
                          </span>
                          <br />
                          <span className={styles.newStatusText}>
                            To: {formatStatusName(event.data.newStatus)}
                          </span>
                          {typeof event.data.notes === 'string' && (
                            <>
                              <br />
                              <span className={styles.notesText}>Notes: {event.data.notes}</span>
                            </>
                          )}
                        </div>
                      ) : (
                        <dl>
                          {Object.entries(event.data).map(([key, value]) => (
                            <div key={key}>
                              <dt>{humanise(key)}:</dt>
                              <dd>{formatDetailValue(value)}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </div>
                  )}
                  <span className={styles.timelineUser}>
                    by {(event.userId && people?.get(event.userId)) || event.userName}
                  </span>
                </div>
              </div>
            );
          })
      )}
    </div>
  </div>
);
