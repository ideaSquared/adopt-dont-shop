import type {
  ReferenceCheckSummaries,
  ReferenceCheckSummary,
} from '../../../services/applicationService';
import type { ReferenceCheck } from '../../../types/applications';

export type ReferenceRequestState = {
  sendCount: number;
  maxSends: number;
  canSend: boolean;
};

export type ReferenceWithRequest = Omit<ReferenceCheck, 'status'> & {
  status: string;
  /** Absent when the user may not send requests, or the counts are not loaded. */
  request?: ReferenceRequestState;
};

const withSummary = (
  applicationId: string,
  reference: ReferenceCheck | undefined,
  summary: ReferenceCheckSummary
): ReferenceWithRequest => {
  // The email goes to the person on the check. If the application now names somebody else, show the
  // check's person, without contact details that are not theirs.
  const isSamePerson =
    reference !== undefined && (summary.name === '' || summary.name === reference.contactName);
  return {
    id: summary.id,
    applicationId,
    type: reference?.type ?? 'personal',
    notes: reference?.notes,
    completedAt: reference?.completedAt,
    completedBy: reference?.completedBy,
    contactName: isSamePerson ? reference.contactName : summary.name,
    contactInfo: isSamePerson ? reference.contactInfo : summary.relationship,
    status: summary.status,
  };
};

/**
 * The references named on the application, with what the server knows about each check. A check the
 * application no longer names is listed after them.
 */
export const mergeReferenceSummaries = (
  applicationId: string,
  references: ReferenceCheck[],
  summaries: ReferenceCheckSummaries | undefined,
  canShowRequests: boolean
): ReferenceWithRequest[] => {
  if (summaries === undefined) {
    return references;
  }
  const { checks, maxSends } = summaries;
  const merge = (reference: ReferenceCheck | undefined, summary: ReferenceCheckSummary) => ({
    ...withSummary(applicationId, reference, summary),
    request: canShowRequests
      ? { sendCount: summary.sendCount, maxSends, canSend: summary.canSendRequest }
      : undefined,
  });
  const namedIds = new Set(references.map(({ id }) => id));
  return [
    ...references.map(reference => {
      const summary = checks.find(({ id }) => id === reference.id);
      return summary === undefined ? reference : merge(reference, summary);
    }),
    ...checks.filter(({ id }) => !namedIds.has(id)).map(summary => merge(undefined, summary)),
  ];
};
