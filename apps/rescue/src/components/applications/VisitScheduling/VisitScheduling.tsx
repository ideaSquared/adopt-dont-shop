import React from 'react';
import { CalendarDays, CircleCheck, CircleX, Eye, Flag, House, UserPen } from 'lucide-react';
import {
  Alert,
  Button,
  EmptyState,
  FormField,
  Input,
  Modal,
  SelectInput,
  StatusBadge,
  TextArea,
} from '@adopt-dont-shop/lib.components';
import type { StatusBadgeVariant } from '@adopt-dont-shop/lib.types';
import { formatCustomDate, formatDate, formatTime } from '@adopt-dont-shop/lib.utils';
import type { HomeVisit } from '../../../types/applications';
import type { StaffMember } from '../../../services/staffService';
import type { VisitType } from '../../../services/visitSlotService';
import {
  checkerName,
  isVisitOutcome,
  VISIT_MODE_LABELS,
  visitOutcomeOptions,
  VISIT_TYPE_LABELS,
} from '../../../utils/visits';
import * as styles from '../ApplicationReview.css';
import { ChangeVisitDetailsForm } from './ChangeVisitDetailsForm';
import { canSaveVisitDetails, type VisitDetails } from './visitDetails';
import { VisitDetailsFields } from './VisitDetailsFields';

type VisitForm = VisitDetails & {
  visitType: VisitType;
  scheduledDate: string;
  scheduledTime: string;
  notes: string;
};

type RescheduleForm = {
  scheduledDate: string;
  scheduledTime: string;
  reason: string;
};

type CompleteForm = {
  outcome: 'approved' | 'rejected' | 'conditional' | '';
  notes: string;
  conditions: string;
};

const VISIT_STATUS_VARIANTS: Record<string, StatusBadgeVariant> = {
  scheduled: 'info',
  in_progress: 'warning',
  completed: 'success',
  cancelled: 'error',
};

const VISIT_OUTCOME_VARIANTS: Record<string, StatusBadgeVariant> = {
  approved: 'success',
  conditional: 'warning',
  rejected: 'error',
};

const VISIT_TYPES: VisitType[] = ['home_check', 'meet_and_greet'];

// A visit recorded before visit types existed is a home check.
const visitTypeOf = (visit: HomeVisit): VisitType => visit.visitType ?? 'home_check';

const isOpen = (visit: HomeVisit): boolean =>
  visit.status === 'scheduled' || visit.status === 'in_progress';

const formatDateAtTime = (value: string): string => `${formatDate(value)} at ${formatTime(value)}`;

type VisitSchedulingProps = {
  homeVisits: HomeVisit[];
  homeVisitsError?: string | null;
  staff: StaffMember[];
  staffLoading: boolean;
  showScheduleVisit: boolean;
  setShowScheduleVisit: (show: boolean) => void;
  visitForm: VisitForm;
  setVisitForm: React.Dispatch<React.SetStateAction<VisitForm>>;
  isSchedulingVisit: boolean;
  editingVisit: string | null;
  setEditingVisit: (id: string | null) => void;
  rescheduleForm: RescheduleForm;
  setRescheduleForm: React.Dispatch<React.SetStateAction<RescheduleForm>>;
  completingVisit: string | null;
  setCompletingVisit: (id: string | null) => void;
  completeForm: CompleteForm;
  setCompleteForm: React.Dispatch<React.SetStateAction<CompleteForm>>;
  viewingVisit: string | null;
  setViewingVisit: (id: string | null) => void;
  changingVisit: string | null;
  setChangingVisit: (id: string | null) => void;
  isUpdatingVisit: boolean;
  cancellingVisit: string | null;
  setCancellingVisit: (id: string | null) => void;
  cancelReason: string;
  setCancelReason: (reason: string) => void;
  emptyVisitForm: VisitForm;
  emptyRescheduleForm: RescheduleForm;
  emptyCompleteForm: CompleteForm;
  onScheduleVisit: () => void;
  onMarkVisitInProgress: (visitId: string) => void;
  onRescheduleVisit: (visitId: string) => void;
  onChangeVisitDetails: (visit: HomeVisit, details: VisitDetails) => void;
  onCompleteVisit: (visitId: string) => void;
  onCancelVisit: (visitId: string) => void;
};

export const VisitScheduling: React.FC<VisitSchedulingProps> = ({
  homeVisits,
  homeVisitsError,
  staff,
  staffLoading,
  showScheduleVisit,
  setShowScheduleVisit,
  visitForm,
  setVisitForm,
  isSchedulingVisit,
  editingVisit,
  setEditingVisit,
  rescheduleForm,
  setRescheduleForm,
  completingVisit,
  setCompletingVisit,
  completeForm,
  setCompleteForm,
  viewingVisit,
  setViewingVisit,
  changingVisit,
  setChangingVisit,
  isUpdatingVisit,
  cancellingVisit,
  setCancellingVisit,
  cancelReason,
  setCancelReason,
  emptyVisitForm,
  emptyRescheduleForm,
  emptyCompleteForm,
  onScheduleVisit,
  onMarkVisitInProgress,
  onRescheduleVisit,
  onChangeVisitDetails,
  onCompleteVisit,
  onCancelVisit,
}) => {
  // An application has at most one open visit of each type, so a meet-and-greet can be arranged
  // while a home check is, and the other way round.
  const freeVisitTypes = VISIT_TYPES.filter(
    type => !homeVisits.some(visit => isOpen(visit) && visitTypeOf(visit) === type)
  );
  const detailVisit = viewingVisit ? homeVisits.find(v => v.id === viewingVisit) : undefined;
  const cancelTarget = cancellingVisit ? homeVisits.find(v => v.id === cancellingVisit) : undefined;

  const openScheduleForm = (preferred: VisitType) => {
    setVisitForm(prev => ({
      ...prev,
      visitType: freeVisitTypes.includes(preferred) ? preferred : freeVisitTypes[0],
    }));
    setShowScheduleVisit(true);
  };

  const assignedTo = (visit: HomeVisit): string => {
    if (visit.assignedStaff === '') {
      return 'Nobody yet';
    }
    return staffLoading ? 'Loading...' : checkerName(staff, visit.assignedStaff);
  };

  const startCancelling = (visitId: string) => {
    setCancellingVisit(visitId);
    setCancelReason('');
  };

  const outcomeBadge = (outcome: string) => (
    <StatusBadge
      variant={VISIT_OUTCOME_VARIANTS[outcome] ?? 'neutral'}
      label={outcome.charAt(0).toUpperCase() + outcome.slice(1)}
    />
  );

  const statusBadge = (status: string) => (
    <StatusBadge
      variant={VISIT_STATUS_VARIANTS[status] ?? 'neutral'}
      label={status.replace('_', ' ').toUpperCase()}
    />
  );

  return (
    <div className={styles.section}>
      <div className={styles.sectionHeader}>
        <h3 className={styles.sectionTitle}>Visits</h3>
        <Button
          onClick={() => openScheduleForm('home_check')}
          disabled={freeVisitTypes.length === 0}
        >
          {freeVisitTypes.length === 0 ? 'Visits Already Scheduled' : 'Schedule Visit'}
        </Button>
      </div>

      {homeVisitsError && (
        <Alert variant="error" title="Failed to load visits.">
          {homeVisitsError}
        </Alert>
      )}

      {showScheduleVisit && (
        <div className={styles.scheduleVisitForm}>
          <h4 className={styles.scheduleVisitTitle}>Schedule Visit</h4>
          <div className={styles.formRow}>
            <div className={styles.formGroup}>
              <SelectInput
                label="Visit Type"
                value={visitForm.visitType}
                onChange={value =>
                  setVisitForm(prev => ({
                    ...prev,
                    visitType: value === 'meet_and_greet' ? 'meet_and_greet' : 'home_check',
                  }))
                }
                options={freeVisitTypes.map(type => ({
                  value: type,
                  label: VISIT_TYPE_LABELS[type],
                }))}
                fullWidth
              />
            </div>
          </div>
          <div className={styles.formRow}>
            <div className={styles.formGroup}>
              <FormField label="Date" htmlFor="visit-date">
                <Input
                  id="visit-date"
                  type="date"
                  value={visitForm.scheduledDate}
                  onChange={e => setVisitForm(prev => ({ ...prev, scheduledDate: e.target.value }))}
                  min={new Date().toISOString().split('T')[0]}
                />
              </FormField>
            </div>
            <div className={styles.formGroup}>
              <FormField label="Time" htmlFor="visit-time">
                <Input
                  id="visit-time"
                  type="time"
                  value={visitForm.scheduledTime}
                  onChange={e => setVisitForm(prev => ({ ...prev, scheduledTime: e.target.value }))}
                />
              </FormField>
            </div>
          </div>
          <VisitDetailsFields
            idPrefix="visit"
            values={visitForm}
            onChange={changes => setVisitForm(prev => ({ ...prev, ...changes }))}
            staff={staff}
            staffLoading={staffLoading}
          />
          <div className={styles.formRow}>
            <div className={styles.formGroup}>
              <FormField label="Visit Notes (optional)" htmlFor="visit-notes">
                <TextArea
                  id="visit-notes"
                  value={visitForm.notes}
                  onChange={e => setVisitForm(prev => ({ ...prev, notes: e.target.value }))}
                  placeholder="Any special instructions or notes for the visit..."
                  rows={3}
                />
              </FormField>
            </div>
          </div>
          <div className={styles.formActions}>
            <Button
              variant="secondary"
              onClick={() => {
                setShowScheduleVisit(false);
                setVisitForm(emptyVisitForm);
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={onScheduleVisit}
              disabled={
                !visitForm.scheduledDate ||
                !visitForm.scheduledTime ||
                !canSaveVisitDetails(visitForm) ||
                isSchedulingVisit
              }
            >
              {isSchedulingVisit ? 'Scheduling...' : 'Schedule Visit'}
            </Button>
          </div>
        </div>
      )}

      {homeVisits.length === 0 ? (
        <EmptyState
          title="No visits scheduled yet."
          description="Schedule a home check to see where the pet would live, or a meet-and-greet so the applicant can meet them."
          size="sm"
        />
      ) : (
        homeVisits.map(visit => (
          <div key={visit.id} className={styles.visitCard}>
            <div className={styles.visitHeader}>
              <div className={styles.visitInfo}>
                <h4 className={styles.visitDate}>
                  {formatCustomDate(visit.scheduledDate, 'EEEE d MMMM yyyy')}
                </h4>
                <p className={styles.visitTime}>at {visit.scheduledTime}</p>
                <p className={styles.visitStaff}>
                  {VISIT_TYPE_LABELS[visitTypeOf(visit)]},{' '}
                  {VISIT_MODE_LABELS[visit.mode ?? 'in_person'].toLowerCase()}
                </p>
                {visit.videoLink && (
                  <p className={styles.visitStaff}>
                    <a href={visit.videoLink} target="_blank" rel="noopener noreferrer">
                      Join the video call
                    </a>
                  </p>
                )}
                <p className={styles.visitStaff}>Checker: {assignedTo(visit)}</p>
              </div>
              {statusBadge(visit.status)}
            </div>

            {visit.notes && (
              <div className={styles.visitNotes}>
                <strong>Visit Notes:</strong>
                <div>{visit.notes}</div>
              </div>
            )}

            {visit.rescheduleReason && (
              <div className={styles.visitNotes}>
                <strong>Reschedule Reason:</strong>
                <div>{visit.rescheduleReason}</div>
              </div>
            )}

            {visit.outcomeNotes && (
              <div className={styles.visitNotes}>
                <strong>Outcome Notes:</strong>
                <div>{visit.outcomeNotes}</div>
              </div>
            )}

            {visit.completedAt && (
              <div className={styles.visitCompletedInfo}>
                <div className={styles.field}>
                  <span className={styles.fieldLabel}>Completed On</span>
                  <span className={styles.fieldValue}>{formatDateAtTime(visit.completedAt)}</span>
                </div>
                {visit.outcome && (
                  <div className={styles.field}>
                    <span className={styles.fieldLabel}>Outcome</span>
                    <span className={styles.fieldValue}>{outcomeBadge(visit.outcome)}</span>
                  </div>
                )}
              </div>
            )}

            <div className={styles.visitActions}>
              {isOpen(visit) && (
                <Button
                  variant="secondary"
                  startIcon={<UserPen size="1em" aria-hidden="true" />}
                  onClick={() => setChangingVisit(visit.id)}
                >
                  Change Details
                </Button>
              )}
              {visit.status === 'scheduled' && (
                <>
                  <Button
                    startIcon={<Flag size="1em" aria-hidden="true" />}
                    onClick={() => onMarkVisitInProgress(visit.id)}
                  >
                    Start Visit
                  </Button>
                  <Button
                    variant="secondary"
                    startIcon={<CalendarDays size="1em" aria-hidden="true" />}
                    onClick={() => {
                      setEditingVisit(visit.id);
                      setRescheduleForm({
                        scheduledDate: visit.scheduledDate,
                        scheduledTime: visit.scheduledTime,
                        reason: '',
                      });
                    }}
                  >
                    Reschedule
                  </Button>
                  <Button
                    variant="danger"
                    startIcon={<CircleX size="1em" aria-hidden="true" />}
                    onClick={() => startCancelling(visit.id)}
                  >
                    Cancel Visit
                  </Button>
                </>
              )}

              {visit.status === 'in_progress' && (
                <>
                  <Button
                    startIcon={<CircleCheck size="1em" aria-hidden="true" />}
                    onClick={() => setCompletingVisit(visit.id)}
                  >
                    Complete Visit
                  </Button>
                  <Button
                    variant="danger"
                    startIcon={<CircleX size="1em" aria-hidden="true" />}
                    onClick={() => startCancelling(visit.id)}
                  >
                    Cancel Visit
                  </Button>
                </>
              )}

              {visit.status === 'completed' && (
                <>
                  <Button
                    variant="secondary"
                    startIcon={<Eye size="1em" aria-hidden="true" />}
                    onClick={() => setViewingVisit(visit.id)}
                  >
                    View Details
                  </Button>
                  <Button
                    startIcon={<House size="1em" aria-hidden="true" />}
                    onClick={() => openScheduleForm(visitTypeOf(visit))}
                    disabled={freeVisitTypes.length === 0}
                  >
                    Schedule Follow-up
                  </Button>
                </>
              )}

              {visit.status === 'cancelled' && (
                <>
                  <Button
                    variant="secondary"
                    startIcon={<Eye size="1em" aria-hidden="true" />}
                    onClick={() => setViewingVisit(visit.id)}
                  >
                    View Details
                  </Button>
                  <Button
                    startIcon={<House size="1em" aria-hidden="true" />}
                    onClick={() => openScheduleForm(visitTypeOf(visit))}
                    disabled={freeVisitTypes.length === 0}
                  >
                    Schedule New Visit
                  </Button>
                </>
              )}
            </div>

            {changingVisit === visit.id && isOpen(visit) && (
              <ChangeVisitDetailsForm
                visit={visit}
                staff={staff}
                staffLoading={staffLoading}
                isSaving={isUpdatingVisit}
                onSave={details => onChangeVisitDetails(visit, details)}
                onCancel={() => setChangingVisit(null)}
              />
            )}

            {/* Reschedule Form */}
            {editingVisit === visit.id && (
              <div className={styles.rescheduleForm}>
                <h5 className={styles.rescheduleTitle}>Reschedule Visit</h5>
                <div className={styles.formRow}>
                  <div className={styles.formGroup}>
                    <FormField label="New Date" htmlFor={`reschedule-date-${visit.id}`}>
                      <Input
                        id={`reschedule-date-${visit.id}`}
                        type="date"
                        value={rescheduleForm.scheduledDate}
                        onChange={e =>
                          setRescheduleForm(prev => ({ ...prev, scheduledDate: e.target.value }))
                        }
                        min={new Date().toISOString().split('T')[0]}
                      />
                    </FormField>
                  </div>
                  <div className={styles.formGroup}>
                    <FormField label="New Time" htmlFor={`reschedule-time-${visit.id}`}>
                      <Input
                        id={`reschedule-time-${visit.id}`}
                        type="time"
                        value={rescheduleForm.scheduledTime}
                        onChange={e =>
                          setRescheduleForm(prev => ({ ...prev, scheduledTime: e.target.value }))
                        }
                      />
                    </FormField>
                  </div>
                </div>
                <div className={styles.formRow}>
                  <div className={styles.formGroup}>
                    <FormField
                      label="Reason for Rescheduling"
                      htmlFor={`reschedule-reason-${visit.id}`}
                    >
                      <TextArea
                        id={`reschedule-reason-${visit.id}`}
                        value={rescheduleForm.reason}
                        onChange={e =>
                          setRescheduleForm(prev => ({ ...prev, reason: e.target.value }))
                        }
                        placeholder="Why is this visit being rescheduled?"
                        rows={2}
                      />
                    </FormField>
                  </div>
                </div>
                <div className={styles.formActions}>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setEditingVisit(null);
                      setRescheduleForm(emptyRescheduleForm);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={() => onRescheduleVisit(visit.id)}
                    disabled={
                      !rescheduleForm.scheduledDate ||
                      !rescheduleForm.scheduledTime ||
                      !rescheduleForm.reason
                    }
                  >
                    Reschedule Visit
                  </Button>
                </div>
              </div>
            )}

            {/* Complete Visit Form */}
            {completingVisit === visit.id && (
              <div className={styles.completeVisitForm}>
                <h5 className={styles.completeVisitTitle}>Complete Visit</h5>
                <div className={styles.formRow}>
                  <div className={styles.formGroup}>
                    <SelectInput
                      label="Visit Outcome"
                      value={completeForm.outcome}
                      onChange={value =>
                        setCompleteForm(prev => ({
                          ...prev,
                          outcome: typeof value === 'string' && isVisitOutcome(value) ? value : '',
                        }))
                      }
                      placeholder="Select outcome..."
                      options={visitOutcomeOptions(visitTypeOf(visit))}
                      fullWidth
                    />
                  </div>
                </div>
                <div className={styles.formRow}>
                  <div className={styles.formGroup}>
                    <FormField label="Visit Summary" htmlFor={`complete-notes-${visit.id}`}>
                      <TextArea
                        id={`complete-notes-${visit.id}`}
                        value={completeForm.notes}
                        onChange={e =>
                          setCompleteForm(prev => ({ ...prev, notes: e.target.value }))
                        }
                        placeholder="Provide a detailed summary of what you found..."
                        rows={4}
                      />
                    </FormField>
                  </div>
                </div>
                {completeForm.outcome === 'conditional' && (
                  <div className={styles.formRow}>
                    <div className={styles.formGroup}>
                      <FormField label="Conditions to Address" htmlFor="conditions-textarea">
                        <TextArea
                          id="conditions-textarea"
                          value={completeForm.conditions}
                          onChange={e =>
                            setCompleteForm(prev => ({ ...prev, conditions: e.target.value }))
                          }
                          placeholder="List specific conditions that need to be met..."
                          rows={3}
                        />
                      </FormField>
                    </div>
                  </div>
                )}
                <div className={styles.formActions}>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setCompletingVisit(null);
                      setCompleteForm(emptyCompleteForm);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={() => onCompleteVisit(visit.id)}
                    disabled={!completeForm.outcome || !completeForm.notes.trim()}
                  >
                    Complete Visit
                  </Button>
                </div>
              </div>
            )}
          </div>
        ))
      )}

      {/* Cancel Visit Dialog */}
      {cancelTarget && (
        <Modal
          isOpen
          onClose={() => {
            setCancellingVisit(null);
            setCancelReason('');
          }}
          title="Cancel Visit"
          size="sm"
          showCloseButton={false}
        >
          <FormField label="Reason for Cancellation" htmlFor={`cancel-reason-${cancelTarget.id}`}>
            <TextArea
              id={`cancel-reason-${cancelTarget.id}`}
              value={cancelReason}
              onChange={e => setCancelReason(e.target.value)}
              placeholder="Why is this visit being cancelled?"
              rows={3}
              required
              aria-required="true"
            />
          </FormField>
          <div className={styles.formActions}>
            <Button
              variant="secondary"
              onClick={() => {
                setCancellingVisit(null);
                setCancelReason('');
              }}
            >
              Keep Visit
            </Button>
            <Button
              variant="danger"
              onClick={() => onCancelVisit(cancelTarget.id)}
              disabled={!cancelReason.trim()}
            >
              Confirm Cancellation
            </Button>
          </div>
        </Modal>
      )}

      {/* Visit Details Modal */}
      {detailVisit && (
        <Modal isOpen onClose={() => setViewingVisit(null)} title="Visit Details" size="md">
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Original Date</span>
            <span className={styles.fieldValue}>
              {formatDate(detailVisit.scheduledDate)} at {detailVisit.scheduledTime}
            </span>
          </div>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Visit Type</span>
            <span className={styles.fieldValue}>{VISIT_TYPE_LABELS[visitTypeOf(detailVisit)]}</span>
          </div>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Checker</span>
            <span className={styles.fieldValue}>{assignedTo(detailVisit)}</span>
          </div>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>Status</span>
            <span className={styles.fieldValue}>{statusBadge(detailVisit.status)}</span>
          </div>
          {detailVisit.outcome && (
            <div className={styles.field}>
              <span className={styles.fieldLabel}>Outcome</span>
              <span className={styles.fieldValue}>{outcomeBadge(detailVisit.outcome)}</span>
            </div>
          )}
          {detailVisit.cancelReason && (
            <div className={styles.fieldVertical}>
              <span className={styles.fieldLabel}>Cancellation Reason</span>
              <div className={styles.fieldValueFullWidth}>{detailVisit.cancelReason}</div>
            </div>
          )}
          {detailVisit.completedAt && (
            <div className={styles.field}>
              <span className={styles.fieldLabel}>Completed At</span>
              <span className={styles.fieldValue}>{formatDateAtTime(detailVisit.completedAt)}</span>
            </div>
          )}
          {detailVisit.cancelledAt && (
            <div className={styles.field}>
              <span className={styles.fieldLabel}>Cancelled At</span>
              <span className={styles.fieldValue}>{formatDateAtTime(detailVisit.cancelledAt)}</span>
            </div>
          )}
          {detailVisit.notes && (
            <div className={styles.fieldVertical}>
              <span className={styles.fieldLabel}>Visit Notes</span>
              <div className={styles.fieldValueFullWidth}>{detailVisit.notes}</div>
            </div>
          )}
          {detailVisit.outcomeNotes && (
            <div className={styles.fieldVertical}>
              <span className={styles.fieldLabel}>Outcome Notes</span>
              <div className={styles.fieldValueFullWidth}>{detailVisit.outcomeNotes}</div>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
};
