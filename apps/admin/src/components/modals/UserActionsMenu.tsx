import React, { useState } from 'react';
import * as styles from './UserActionsMenu.css';
import { Alert, Button, FormField, Modal, TextArea } from '@adopt-dont-shop/lib.components';

type ConfirmationModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: (reason?: string) => void;
  title: string;
  message: string;
  /** Warning shown in the red box for a dangerous action, e.g. what cannot be undone. */
  warning?: string;
  userName: string;
  isDanger?: boolean;
  requiresReason?: boolean;
  confirmButtonText?: string;
};

export const ConfirmationModal: React.FC<ConfirmationModalProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  warning,
  userName,
  isDanger = false,
  requiresReason = false,
  confirmButtonText = 'Confirm',
}) => {
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setIsSubmitting(true);
    setError(null);
    try {
      await onConfirm(requiresReason ? reason.trim() : undefined);
      setReason('');
      onClose();
    } catch (err) {
      // Keep the modal open and surface the failure — otherwise a rejected
      // destructive action leaves the admin with no feedback (and an
      // unhandled promise rejection), likely to retry blindly.
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    if (!isSubmitting) {
      setReason('');
      setError(null);
      onClose();
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={title}
      size='md'
      centered
      closeOnOverlayClick={!isSubmitting}
      closeOnEscape={!isSubmitting}
    >
      <div className={styles.confirmationContent}>
        <p className={styles.confirmationMessage}>{message}</p>

        <div className={styles.userInfoBox}>{userName}</div>

        {warning && (
          <div className={styles.dangerBox}>
            <strong>Warning:</strong> {warning}
          </div>
        )}

        {requiresReason && (
          <FormField
            label={isDanger ? 'Reason' : 'Reason (Optional)'}
            htmlFor='reason'
            required={isDanger}
          >
            <TextArea
              id='reason'
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder='Provide a reason for this action...'
              disabled={isSubmitting}
              fullWidth
            />
          </FormField>
        )}

        {error && <Alert variant='error'>{error}</Alert>}

        <div className={styles.buttonGroup}>
          <Button
            type='button'
            variant='outline'
            size='md'
            onClick={handleClose}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type='button'
            variant={isDanger ? 'danger' : 'primary'}
            size='md'
            onClick={handleConfirm}
            disabled={isSubmitting || (isDanger && requiresReason && !reason.trim())}
          >
            {isSubmitting ? 'Processing...' : confirmButtonText}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
