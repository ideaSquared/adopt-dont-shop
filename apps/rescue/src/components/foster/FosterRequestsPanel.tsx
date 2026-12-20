import React, { useId, useState } from 'react';
import {
  Alert,
  Button,
  ConfirmDialog,
  ErrorState,
  SelectInput,
  SkeletonCard,
  StatusBadge,
  toast,
  useConfirm,
} from '@adopt-dont-shop/lib.components';
import { formatDate } from '@adopt-dont-shop/lib.utils';
import {
  useAssignFoster,
  useCancelFosterRequest,
  useFosterRequests,
} from '../../hooks/useFosterRequests';
import type {
  FosterRequest,
  FosterRequestAnswer,
  FosterRequestReply,
  FosterRequestStatus,
} from '../../services/fosterRequestService';
import * as styles from './FosterRequestsPanel.css';

type StatusFilter = 'all' | FosterRequestStatus;
type BadgeVariant = 'info' | 'success' | 'error' | 'neutral' | 'warning';

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'filled', label: 'Filled' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'all', label: 'All' },
];

const STATUS_BADGES: Record<FosterRequestStatus, { label: string; variant: BadgeVariant }> = {
  open: { label: 'Open', variant: 'info' },
  filled: { label: 'Filled', variant: 'success' },
  cancelled: { label: 'Cancelled', variant: 'neutral' },
};

const ANSWER_BADGES: Record<FosterRequestAnswer, { label: string; variant: BadgeVariant }> = {
  can_take: { label: 'Can take', variant: 'success' },
  cannot: { label: 'Cannot take', variant: 'neutral' },
};

const isStatusFilter = (value: unknown): value is StatusFilter =>
  STATUS_OPTIONS.some(option => option.value === value);

const fosterCount = (count: number): string => (count === 1 ? '1 foster' : `${count} fosters`);

type ReplyItemProps = {
  reply: FosterRequestReply;
  index: number;
  name: string | undefined;
  canAssign: boolean;
  busy: boolean;
  onAssign: (reply: FosterRequestReply, label: string) => void;
};

const ReplyItem: React.FC<ReplyItemProps> = ({ reply, index, name, canAssign, busy, onAssign }) => {
  // Replies carry the foster's user id only; staff names are shown when the foster is also staff.
  const label = name ?? `Foster ${index + 1}`;
  const badge = ANSWER_BADGES[reply.answer];
  return (
    <li className={styles.card}>
      <div className={styles.cardHeader}>
        <span>{label}</span>
        <StatusBadge variant={badge.variant} label={badge.label} />
      </div>
      {reply.note && <p className={styles.replyNote}>{reply.note}</p>}
      <p className={styles.meta}>Replied {formatDate(reply.respondedAt)}</p>
      {canAssign && reply.answer === 'can_take' && (
        <div className={styles.actions}>
          <Button size="sm" disabled={busy} onClick={() => onAssign(reply, label)}>
            Assign {label}
          </Button>
        </div>
      )}
    </li>
  );
};

type RequestCardProps = {
  request: FosterRequest;
  petName: string;
  personName: (userId: string) => string | undefined;
  busy: boolean;
  onAssign: (request: FosterRequest, reply: FosterRequestReply, label: string) => void;
  onCancel: (request: FosterRequest) => void;
};

const RequestCard: React.FC<RequestCardProps> = ({
  request,
  petName,
  personName,
  busy,
  onAssign,
  onCancel,
}) => {
  const headingId = useId();
  const repliesHeadingId = useId();
  const badge = STATUS_BADGES[request.status];
  const isOpen = request.status === 'open';

  return (
    <li>
      <article aria-labelledby={headingId} className={styles.card}>
        <div className={styles.cardHeader}>
          <h3 id={headingId} className={styles.cardTitle}>
            Foster for {petName}
          </h3>
          <StatusBadge variant={badge.variant} label={badge.label} />
        </div>
        <p className={styles.meta}>
          Needed from {formatDate(request.neededBy)} · sent {formatDate(request.createdAt)} to{' '}
          {fosterCount(request.recipientCount)}
        </p>
        <p className={styles.replyNote}>{request.message}</p>
        <h4 id={repliesHeadingId} className={styles.subheading}>
          Replies ({request.responses.length})
        </h4>
        {request.responses.length === 0 ? (
          <p className={styles.meta}>No replies yet.</p>
        ) : (
          <ul aria-labelledby={repliesHeadingId} className={styles.list}>
            {request.responses.map((reply, index) => (
              <ReplyItem
                key={reply.userId}
                reply={reply}
                index={index}
                name={personName(reply.userId)}
                canAssign={isOpen}
                busy={busy}
                onAssign={(r, label) => onAssign(request, r, label)}
              />
            ))}
          </ul>
        )}
        {isOpen && (
          <div className={styles.actions}>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onCancel(request)}>
              Cancel request
            </Button>
          </div>
        )}
      </article>
    </li>
  );
};

type FosterRequestsPanelProps = {
  rescueId: string | null;
  petName: (petId: string) => string;
  personName: (userId: string) => string | undefined;
};

/**
 * Placement requests and their replies (#1926). Staff pick the foster from the replies; the
 * first reply does not win. Assigning creates the placement and marks the request filled.
 */
const FosterRequestsPanel: React.FC<FosterRequestsPanelProps> = ({
  rescueId,
  petName,
  personName,
}) => {
  const [status, setStatus] = useState<StatusFilter>('open');
  const [actionError, setActionError] = useState<string | null>(null);
  const { confirm, confirmProps } = useConfirm();

  const query = useFosterRequests(rescueId, status === 'all' ? undefined : status);
  const assignMutation = useAssignFoster();
  const cancelMutation = useCancelFosterRequest();
  const busy = assignMutation.isPending || cancelMutation.isPending;

  const handleAssign = async (request: FosterRequest, reply: FosterRequestReply, label: string) => {
    const confirmed = await confirm({
      title: `Assign ${label}?`,
      message: `A foster placement for ${petName(request.petId)} starting ${formatDate(
        request.neededBy
      )} is created and the request is marked filled.`,
      confirmText: 'Assign',
      cancelText: 'Cancel',
    });
    if (!confirmed) {
      return;
    }
    try {
      setActionError(null);
      await assignMutation.mutateAsync({ request, fosterUserId: reply.userId });
      toast.success(`${label} assigned. The placement is on the Placements tab.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to assign the foster');
    }
  };

  const handleCancel = async (request: FosterRequest) => {
    const confirmed = await confirm({
      title: 'Cancel this request?',
      message: 'Fosters can no longer reply to it.',
      confirmText: 'Cancel request',
      cancelText: 'Keep open',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }
    try {
      setActionError(null);
      await cancelMutation.mutateAsync(request.requestId);
      toast.success('Request cancelled');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to cancel the request');
    }
  };

  const requests = query.data ?? [];

  return (
    <div className={styles.panel}>
      <div className={styles.filtersGrid}>
        <SelectInput
          label="Status"
          value={status}
          onChange={value => setStatus(isStatusFilter(value) ? value : 'open')}
          options={STATUS_OPTIONS}
          fullWidth
        />
      </div>

      {actionError && <Alert variant="error">{actionError}</Alert>}

      {query.isError ? (
        <ErrorState
          size="sm"
          title="Unable to load requests"
          message={query.error instanceof Error ? query.error.message : 'Please try again.'}
          onRetry={() => {
            query.refetch();
          }}
        />
      ) : query.isPending ? (
        <div className={styles.panel}>
          {Array.from({ length: 2 }, (_, i) => (
            <SkeletonCard key={i} lines={3} />
          ))}
        </div>
      ) : requests.length === 0 ? (
        <p className={styles.meta}>No requests match this filter. Use Find a foster to send one.</p>
      ) : (
        <ul className={styles.list}>
          {requests.map(request => (
            <RequestCard
              key={request.requestId}
              request={request}
              petName={petName(request.petId)}
              personName={personName}
              busy={busy}
              onAssign={handleAssign}
              onCancel={handleCancel}
            />
          ))}
        </ul>
      )}

      <ConfirmDialog {...confirmProps} />
    </div>
  );
};

export default FosterRequestsPanel;
