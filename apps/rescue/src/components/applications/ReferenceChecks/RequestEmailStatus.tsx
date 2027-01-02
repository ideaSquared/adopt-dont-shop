import React, { useEffect, useRef } from 'react';
import * as styles from '../ApplicationReview.css';
import type { ReferenceRequestState } from './mergeReferenceSummaries';

const FINISHED_CHECK_STATUSES = ['completed', 'failed'];
const CLOSED_APPLICATION_STATUSES = ['withdrawn', 'rejected'];

// The server says only whether an email can be sent, so the reason is worked out in the order the
// server checks it. What is left is a missing address: none was given, or it was erased.
const requestNote = (
  { sendCount, maxSends, canSend }: ReferenceRequestState,
  checkStatus: string,
  applicationStatus: string
): string | null => {
  if (canSend) {
    return sendCount > 0 ? 'Sending again stops the link in the earlier email from working.' : null;
  }
  if (CLOSED_APPLICATION_STATUSES.includes(applicationStatus)) {
    return 'This application is closed, so a request cannot be sent.';
  }
  if (FINISHED_CHECK_STATUSES.includes(checkStatus)) {
    return 'This check is finished, so a request cannot be sent.';
  }
  return sendCount >= maxSends
    ? 'The limit has been reached, so no more request emails can be sent.'
    : 'There is no email address we can use for this reference, so a request cannot be sent.';
};

type RequestEmailStatusProps = {
  request: ReferenceRequestState;
  checkStatus: string;
  applicationStatus: string;
};

export const RequestEmailStatus: React.FC<RequestEmailStatusProps> = ({
  request,
  checkStatus,
  applicationStatus,
}) => {
  const statusRef = useRef<HTMLDivElement>(null);
  const couldSend = useRef(request.canSend);

  // The send button goes when nothing more can be sent. If it held the focus, keep the focus here
  // rather than losing it to the page.
  useEffect(() => {
    if (couldSend.current && !request.canSend && document.activeElement === document.body) {
      statusRef.current?.focus();
    }
    couldSend.current = request.canSend;
  }, [request.canSend]);

  const note = requestNote(request, checkStatus, applicationStatus);
  return (
    <div className={styles.requestEmailStatus} ref={statusRef} tabIndex={-1}>
      <span className={styles.fieldLabel}>Request emails sent</span>{' '}
      <span className={styles.fieldValue}>
        {request.sendCount} of {request.maxSends}
      </span>
      {note && <p className={styles.requestEmailNote}>{note}</p>}
    </div>
  );
};
