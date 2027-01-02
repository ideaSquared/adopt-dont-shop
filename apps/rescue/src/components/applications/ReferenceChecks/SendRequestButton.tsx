import React from 'react';
import { Button } from '@adopt-dont-shop/lib.components';
import { useSendReferenceRequest } from '../../../hooks/useReferenceRequests';

type SendRequestButtonProps = {
  applicationId: string;
  referenceId: string;
  contactName: string;
  isResend: boolean;
};

export const SendRequestButton: React.FC<SendRequestButtonProps> = ({
  applicationId,
  referenceId,
  contactName,
  isResend,
}) => {
  const { send, isSending } = useSendReferenceRequest(applicationId, referenceId);
  const idleLabel = isResend ? 'Send request email again' : 'Send request email';
  const label = isSending ? 'Sending request email' : idleLabel;

  // aria-disabled, not disabled: a disabled button drops the keyboard focus. The hook ignores
  // clicks while an email is being sent.
  return (
    <Button
      aria-disabled={isSending}
      aria-busy={isSending}
      aria-label={`${label} to ${contactName}`}
      onClick={() => send(contactName)}
    >
      {label}
    </Button>
  );
};
