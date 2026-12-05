import type { MessageDeliveryStatus } from '../types';
import * as styles from './ReadReceiptIndicator.css';

type ReadReceiptIndicatorProps = {
  status: MessageDeliveryStatus;
  isOwn: boolean;
  readCount?: number;
};

const statusIcons: Record<MessageDeliveryStatus, { icon: string; filled: boolean; label: string }> =
  {
    sending: { icon: '○', filled: false, label: 'Sending' },
    sent: { icon: '✓', filled: false, label: 'Sent' },
    delivered: { icon: '✓✓', filled: false, label: 'Delivered' },
    read: { icon: '✓✓', filled: true, label: 'Read' },
    failed: { icon: '✗', filled: false, label: 'Failed to send' },
  };

export function ReadReceiptIndicator({ status, isOwn, readCount }: ReadReceiptIndicatorProps) {
  if (!isOwn) {
    return null;
  }

  const { icon, filled, label } = statusIcons[status];

  return (
    <span className={styles.receiptWrapper}>
      <span className={styles.checkIcon[filled ? 'filled' : 'unfilled']} aria-hidden="true">
        {icon}
      </span>
      <span className={styles.receiptLabel}>{label}</span>
      {status === 'read' && readCount !== undefined && readCount > 1 && (
        <span style={{ marginLeft: '0.125rem', fontSize: '0.75rem' }}>{readCount}</span>
      )}
    </span>
  );
}
