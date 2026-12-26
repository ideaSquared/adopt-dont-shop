import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ValidationError } from '@adopt-dont-shop/lib.api';
import { toast } from '@adopt-dont-shop/lib.components';
import type { HomeVisit, HomeVisitInput } from '../../../types/applications';
import type { VisitType } from '../../../services/visitSlotService';
import {
  EMPTY_VISIT_DETAILS,
  toVisitDetailsData,
  toVisitDetailsUpdate,
  type VisitDetails,
} from './visitDetails';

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

type UseVisitSchedulingProps = {
  onScheduleVisit: (visitData: HomeVisitInput) => void;
  onUpdateVisit: (visitId: string, updateData: Record<string, unknown>) => void;
  onRefresh?: () => void;
};

type VisitUpdate = {
  visitId: string;
  data: Record<string, unknown>;
  /** Finishes "We couldn't ___ this visit": e.g. "cancel". */
  action: string;
  /** Shown once it worked. */
  done: string;
  onDone: () => void;
};

const EMPTY_VISIT_FORM: VisitForm = {
  scheduledDate: '',
  scheduledTime: '',
  visitType: 'home_check',
  ...EMPTY_VISIT_DETAILS,
  notes: '',
};

const EMPTY_RESCHEDULE_FORM: RescheduleForm = {
  scheduledDate: '',
  scheduledTime: '',
  reason: '',
};

const EMPTY_COMPLETE_FORM: CompleteForm = {
  outcome: '',
  notes: '',
  conditions: '',
};

export const useVisitScheduling = ({
  onScheduleVisit,
  onUpdateVisit,
  onRefresh,
}: UseVisitSchedulingProps) => {
  const [showScheduleVisit, setShowScheduleVisit] = useState(false);
  const [visitForm, setVisitForm] = useState<VisitForm>(EMPTY_VISIT_FORM);
  const [editingVisit, setEditingVisit] = useState<string | null>(null);
  const [rescheduleForm, setRescheduleForm] = useState<RescheduleForm>(EMPTY_RESCHEDULE_FORM);
  const [completingVisit, setCompletingVisit] = useState<string | null>(null);
  const [completeForm, setCompleteForm] = useState<CompleteForm>(EMPTY_COMPLETE_FORM);
  const [viewingVisit, setViewingVisit] = useState<string | null>(null);
  const [changingVisit, setChangingVisit] = useState<string | null>(null);
  const [cancellingVisit, setCancellingVisit] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const resetForms = () => {
    setShowScheduleVisit(false);
    setEditingVisit(null);
    setCompletingVisit(null);
    setViewingVisit(null);
    setChangingVisit(null);
    setCancellingVisit(null);
    setCancelReason('');
    setVisitForm(EMPTY_VISIT_FORM);
    setRescheduleForm(EMPTY_RESCHEDULE_FORM);
    setCompleteForm(EMPTY_COMPLETE_FORM);
  };

  const failureMessage = (action: string, error: unknown) =>
    error instanceof ValidationError
      ? `We couldn't ${action} this visit. Check the details and try again.`
      : `We couldn't ${action} this visit. Check your connection and try again.`;

  const scheduleVisit = useMutation({
    mutationFn: async () => {
      await onScheduleVisit({
        scheduledDate: visitForm.scheduledDate,
        scheduledTime: visitForm.scheduledTime,
        visitType: visitForm.visitType,
        ...toVisitDetailsData(visitForm),
        notes: visitForm.notes,
      });
    },
    onSuccess: () => {
      toast.success('Visit scheduled');
      setVisitForm(EMPTY_VISIT_FORM);
      setShowScheduleVisit(false);
      onRefresh?.();
    },
    onError: error => {
      console.error('Failed to schedule visit:', error);
      toast.error(failureMessage('schedule', error), {
        action: { label: 'Retry', onClick: () => scheduleVisit.mutate() },
      });
    },
  });

  // Every other visit action is an update of one visit; each says what to do on
  // success and how to describe a failure.
  const updateVisit = useMutation({
    mutationFn: async ({ visitId, data }: VisitUpdate) => {
      await onUpdateVisit(visitId, data);
    },
    onSuccess: (_result, update) => {
      toast.success(update.done);
      update.onDone();
      onRefresh?.();
    },
    onError: (error, update) => {
      console.error(`Failed to ${update.action} visit:`, error);
      toast.error(failureMessage(update.action, error), {
        action: { label: 'Retry', onClick: () => updateVisit.mutate(update) },
      });
    },
  });

  const handleScheduleVisit = () => scheduleVisit.mutate();

  const handleMarkVisitInProgress = (visitId: string) =>
    updateVisit.mutate({
      visitId,
      data: { status: 'in_progress', startedAt: new Date().toISOString() },
      action: 'start',
      done: 'Visit started',
      onDone: () => undefined,
    });

  const handleRescheduleVisit = (visitId: string) =>
    updateVisit.mutate({
      visitId,
      data: {
        scheduledDate: rescheduleForm.scheduledDate,
        scheduledTime: rescheduleForm.scheduledTime,
        // Its own field: anything sent as `notes` replaces the visit's notes.
        rescheduleReason: rescheduleForm.reason,
      },
      action: 'reschedule',
      done: 'Visit rescheduled',
      onDone: () => {
        setRescheduleForm(EMPTY_RESCHEDULE_FORM);
        setEditingVisit(null);
      },
    });

  const handleChangeVisitDetails = (visit: HomeVisit, details: VisitDetails) =>
    updateVisit.mutate({
      visitId: visit.id,
      data: toVisitDetailsUpdate(visit, details),
      action: 'change',
      done: 'Visit details changed',
      onDone: () => setChangingVisit(null),
    });

  const handleCompleteVisit = (visitId: string) => {
    const conditions = completeForm.outcome === 'conditional' ? completeForm.conditions.trim() : '';
    // Both texts go in the outcome notes: `notes` would replace the visit's notes, and the
    // gateway would drop the summary if `conditions` were sent beside it.
    const data: Record<string, unknown> = {
      status: 'completed',
      outcome: completeForm.outcome,
      outcomeNotes: [
        completeForm.notes.trim(),
        conditions && `Conditions to address: ${conditions}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      completedAt: new Date().toISOString(),
    };
    updateVisit.mutate({
      visitId,
      data,
      action: 'complete',
      done: 'Visit marked as complete',
      onDone: () => {
        setCompleteForm(EMPTY_COMPLETE_FORM);
        setCompletingVisit(null);
      },
    });
  };

  const handleCancelVisit = (visitId: string) => {
    const reason = cancelReason.trim();
    if (!reason) {
      return;
    }
    updateVisit.mutate({
      visitId,
      data: { status: 'cancelled', cancelReason: reason, cancelledAt: new Date().toISOString() },
      action: 'cancel',
      done: 'Visit cancelled',
      onDone: () => {
        setCancellingVisit(null);
        setCancelReason('');
      },
    });
  };

  return {
    showScheduleVisit,
    setShowScheduleVisit,
    visitForm,
    setVisitForm,
    isSchedulingVisit: scheduleVisit.isPending,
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
    isUpdatingVisit: updateVisit.isPending,
    cancellingVisit,
    setCancellingVisit,
    cancelReason,
    setCancelReason,
    resetForms,
    handleScheduleVisit,
    handleMarkVisitInProgress,
    handleRescheduleVisit,
    handleChangeVisitDetails,
    handleCompleteVisit,
    handleCancelVisit,
    EMPTY_VISIT_FORM,
    EMPTY_RESCHEDULE_FORM,
    EMPTY_COMPLETE_FORM,
  };
};
