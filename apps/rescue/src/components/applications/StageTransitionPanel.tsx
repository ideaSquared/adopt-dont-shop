import React, { useState } from 'react';
import {
  Button,
  ConfirmDialog,
  type ConfirmOptions,
  FormField,
  Input,
  TextArea,
  toast,
  useConfirm,
} from '@adopt-dont-shop/lib.components';
import { useHasPermission } from '@adopt-dont-shop/lib.auth';
import { APPLICATIONS_APPROVE, APPLICATIONS_REJECT } from '@adopt-dont-shop/lib.permissions';
import {
  ApplicationStage,
  STAGE_CONFIG,
  STAGE_ACTIONS,
  StageAction,
} from '../../types/applicationStages';
import { vars } from '@adopt-dont-shop/lib.components/theme';
import * as styles from './StageTransitionPanel.css';

type Choice = { value: string; label: string };

// Actions the bulk-update route can only apply with an extra value: the
// decision itself, the visit outcome, or when the visit is.
const DECISION_CHOICES: Choice[] = [
  { value: 'approved', label: 'Approve' },
  { value: 'rejected', label: 'Reject' },
];
const VISIT_OUTCOME_CHOICES: Choice[] = [
  { value: 'passed', label: 'Passed' },
  { value: 'failed', label: 'Failed' },
];

const actionData = (
  type: StageAction['type'] | undefined,
  choice: string | null,
  visitAt: string
): Record<string, unknown> | undefined | null => {
  if (type === 'MAKE_DECISION') {
    return choice ? { status: choice } : null;
  }
  if (type === 'COMPLETE_VISIT') {
    return choice ? { outcome: choice } : null;
  }
  if (type === 'SCHEDULE_VISIT') {
    return visitAt ? { scheduledAt: new Date(visitAt).toISOString() } : null;
  }
  return undefined;
};

const doneMessage = (type: StageAction['type'], choice: string | null): string => {
  if (type === 'MAKE_DECISION') {
    return choice === 'approved' ? 'Application approved' : 'Application rejected';
  }
  const messages: Record<string, string> = {
    START_REVIEW: 'Review started',
    SCHEDULE_VISIT: 'Home visit scheduled',
    COMPLETE_VISIT: 'Home visit completed',
    REJECT: 'Application rejected',
    WITHDRAW: 'Application withdrawn',
  };
  return messages[type] ?? 'Application updated';
};

// Rejecting, approving and withdrawing email the applicant and cannot be undone
// from here, so each asks first. Other transitions need no confirmation.
const confirmationFor = (
  type: StageAction['type'] | undefined,
  choice: string | null
): ConfirmOptions | null => {
  if (type === 'REJECT' || (type === 'MAKE_DECISION' && choice === 'rejected')) {
    return {
      title: 'Reject this application?',
      message: 'The applicant will be notified by email. This cannot be undone.',
      confirmText: 'Reject application',
      cancelText: 'Go back',
      variant: 'danger',
    };
  }
  if (type === 'MAKE_DECISION' && choice === 'approved') {
    return {
      title: 'Approve this application?',
      message: 'The applicant will be notified by email that they have been approved.',
      confirmText: 'Approve application',
      cancelText: 'Go back',
      variant: 'info',
    };
  }
  if (type === 'WITHDRAW') {
    return {
      title: 'Withdraw this application?',
      message: 'The application will be closed and the applicant will be notified by email.',
      confirmText: 'Withdraw application',
      cancelText: 'Go back',
      variant: 'danger',
    };
  }
  return null;
};

interface StageTransitionPanelProps {
  currentStage: ApplicationStage;
  initialAction?: StageAction;
  onClose: () => void;
  onTransition: (action: StageAction, notes?: string) => Promise<void>;
}

const StageTransitionPanel: React.FC<StageTransitionPanelProps> = ({
  currentStage,
  initialAction,
  onClose,
  onTransition,
}) => {
  const [selectedAction, setSelectedAction] = useState<StageAction | null>(initialAction ?? null);
  const [notes, setNotes] = useState('');
  const [choice, setChoice] = useState<string | null>(null);
  const [visitAt, setVisitAt] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { confirm, confirmProps } = useConfirm();

  // Decisions need their own permissions on top of applications.review, which
  // opens this modal; the backend refuses them otherwise. Hidden until loaded.
  const approvePermission = useHasPermission(APPLICATIONS_APPROVE);
  const rejectPermission = useHasPermission(APPLICATIONS_REJECT);
  const canApprove = approvePermission.allowed && !approvePermission.isLoading;
  const canReject = rejectPermission.allowed && !rejectPermission.isLoading;
  const decisionChoices = DECISION_CHOICES.filter(option =>
    option.value === 'approved' ? canApprove : canReject
  );

  const availableActions = (STAGE_ACTIONS[currentStage] || []).filter(action => {
    if (action.type === 'MAKE_DECISION') {
      return decisionChoices.length > 0;
    }
    if (action.type === 'REJECT') {
      return canReject;
    }
    return true;
  });
  // null = the selected action still needs its value; undefined = it needs none.
  const data = actionData(selectedAction?.type, choice, visitAt);

  const selectAction = (action: StageAction) => {
    setSelectedAction(action);
    setChoice(null);
    setVisitAt('');
  };

  const handleSubmit = async () => {
    if (!selectedAction || data === null) {
      return;
    }

    const confirmation = confirmationFor(selectedAction.type, choice);
    if (confirmation && !(await confirm(confirmation))) {
      return;
    }

    try {
      setIsSubmitting(true);
      await onTransition(
        data ? { ...selectedAction, data } : selectedAction,
        notes.trim() || undefined
      );
      toast.success(doneMessage(selectedAction.type, choice));
      onClose();
    } catch (error) {
      console.error('Failed to transition stage:', error);
      // The detail is logged above; the volunteer gets a plain message and a way to retry.
      toast.error("We couldn't update this application. Check your connection and try again.", {
        action: { label: 'Retry', onClick: handleSubmit },
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const getActionLabel = (type: string): string => {
    const labels: Record<string, string> = {
      START_REVIEW: 'Start Review',
      SCHEDULE_VISIT: 'Schedule Home Visit',
      COMPLETE_VISIT: 'Complete Visit',
      MAKE_DECISION: 'Make Final Decision',
      REJECT: 'Reject Application',
      WITHDRAW: 'Mark as withdrawn',
    };
    return labels[type] || type;
  };

  const getActionDescription = (action: StageAction): string => {
    const descriptions: Record<string, string> = {
      START_REVIEW: 'Begin reviewing the application and checking references',
      SCHEDULE_VISIT: 'Move to home visit stage and schedule a visit',
      COMPLETE_VISIT: 'Mark home visit as complete and proceed to decision',
      MAKE_DECISION: 'Make the final approval or rejection decision',
      REJECT: 'Reject this application and close it',
      WITHDRAW: 'Mark this application as withdrawn by the applicant',
    };
    return descriptions[action.type] || '';
  };

  return (
    <section className={styles.panel} aria-labelledby="stage-transition-title">
      <h2 className={styles.title} id="stage-transition-title">
        Move application to another stage
      </h2>
      <p className={styles.subtitle}>Move this application to a new stage</p>

      {selectedAction && selectedAction.nextStage && (
        <div className={styles.stageDisplay}>
          <div
            className={styles.stageBox}
            style={{ background: STAGE_CONFIG[currentStage]?.color || vars.gray['400'] }}
          >
            {STAGE_CONFIG[currentStage]?.emoji} {STAGE_CONFIG[currentStage]?.label}
          </div>
          <div className={styles.arrow}>→</div>
          <div
            className={styles.stageBox}
            style={{
              background: STAGE_CONFIG[selectedAction.nextStage]?.color || vars.gray['400'],
            }}
          >
            {STAGE_CONFIG[selectedAction.nextStage]?.emoji}{' '}
            {STAGE_CONFIG[selectedAction.nextStage]?.label}
          </div>
        </div>
      )}

      {availableActions.length === 0 ? (
        <div className={styles.formField}>
          <p className={styles.noActionsMessage}>
            No stage transitions available for {STAGE_CONFIG[currentStage]?.label || currentStage}.
          </p>
        </div>
      ) : (
        <>
          <div className={styles.formField}>
            <p className={styles.label}>Select Action</p>
            <div className={styles.actionList}>
              {availableActions.map(action => (
                <button
                  key={action.type}
                  className={styles.actionOption({
                    selected: selectedAction?.type === action.type,
                  })}
                  onClick={() => selectAction(action)}
                  type="button"
                >
                  <div className={styles.actionLabel}>{getActionLabel(action.type)}</div>
                  <div className={styles.actionDescription}>{getActionDescription(action)}</div>
                </button>
              ))}
            </div>
          </div>

          {(selectedAction?.type === 'MAKE_DECISION' ||
            selectedAction?.type === 'COMPLETE_VISIT') && (
            <div className={styles.formField}>
              <p className={styles.label} id="stage-transition-choice">
                {selectedAction.type === 'MAKE_DECISION' ? 'Decision' : 'Visit outcome'}
              </p>
              <div
                className={styles.actionList}
                role="group"
                aria-labelledby="stage-transition-choice"
              >
                {(selectedAction.type === 'MAKE_DECISION'
                  ? decisionChoices
                  : VISIT_OUTCOME_CHOICES
                ).map(option => (
                  <button
                    key={option.value}
                    type="button"
                    className={styles.actionOption({ selected: choice === option.value })}
                    aria-pressed={choice === option.value}
                    onClick={() => setChoice(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {selectedAction?.type === 'SCHEDULE_VISIT' && (
            <div className={styles.formField}>
              <FormField label="Visit date and time" htmlFor="stage-transition-visit-at" required>
                <Input
                  id="stage-transition-visit-at"
                  type="datetime-local"
                  value={visitAt}
                  onChange={e => setVisitAt(e.target.value)}
                  required
                />
              </FormField>
            </div>
          )}

          {selectedAction && (
            <div className={styles.formField}>
              <FormField label="Notes (optional)" htmlFor="stage-transition-notes">
                <TextArea
                  id="stage-transition-notes"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="Add any notes about this change..."
                />
              </FormField>
            </div>
          )}
        </>
      )}

      <div className={styles.buttonGroup}>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          onClick={handleSubmit}
          disabled={
            !selectedAction || data === null || isSubmitting || availableActions.length === 0
          }
        >
          {isSubmitting ? 'Saving...' : 'Confirm'}
        </Button>
      </div>
      <ConfirmDialog {...confirmProps} />
    </section>
  );
};

export default StageTransitionPanel;
