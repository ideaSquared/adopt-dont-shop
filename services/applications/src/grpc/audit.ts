// Forensic audit envelope for application state changes. Published as
// `applications.actionTaken` from inside runCommand's withTransaction, so it
// only fires on commit; service.audit's `*.actionTaken` subscriber persists
// it. The payload mirrors AuditEventPayload (services/audit/src/nats/event-types.ts).
import { randomUUID } from 'node:crypto';

import type { PublishEnvelope } from './command-runner.js';

export type ApplicationAudit = {
  action: 'approve' | 'reject' | 'withdraw';
  actorUserId: string;
  details: Record<string, unknown>;
};

type ApplicationsAuditEnvelope = {
  id: string;
  aggregateType: string;
  aggregateId: string;
  actorUserId?: string;
  action: string;
  details: Record<string, unknown>;
};

// Single place that stamps the AuditEventPayload fields every applications.actionTaken
// event must carry, so handlers and jobs cannot drift from the audit service's contract.
function buildActionTaken(e: ApplicationsAuditEnvelope): PublishEnvelope {
  return {
    type: 'applications.actionTaken',
    id: e.id,
    payload: {
      // audit.audit_events.event_id is a uuid PK, so it cannot be the namespaced envelope
      // id (that one is the JetStream de-dup key). Generated once at staging time
      // and stored in the outbox row, so relay retries reuse the same value.
      eventId: randomUUID(),
      service: 'service.applications',
      subject: 'applications.actionTaken',
      aggregateType: e.aggregateType,
      aggregateId: e.aggregateId,
      // Omitted (undefined) for system actions (cron jobs); the audit insert stores NULL.
      actorUserId: e.actorUserId,
      action: e.action,
      outcome: 'success',
      occurredAt: new Date().toISOString(),
      payload: e.details,
    },
  };
}

// `key` must be unique per logical event (the caller passes the aggregate id
// plus its post-write version): it is the JetStream Nats-Msg-Id, so a reused key
// would silently drop the event.
export function applicationActionTaken(
  applicationId: string,
  key: string,
  audit: ApplicationAudit
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.${audit.action}.${key}`,
    aggregateType: 'application',
    aggregateId: applicationId,
    actorUserId: audit.actorUserId,
    action: audit.action,
    details: audit.details,
  });
}

// A rescue changed its post-adoption check-in settings. The aggregate is the
// rescue's settings row; `key` must be unique per change (the caller passes a
// fresh uuid), since it is the JetStream de-dup id. Details carry flags and
// day offsets only, no personal data.
export function checkInSettingsUpdated(
  rescueId: string,
  key: string,
  audit: { actorUserId: string; details: Record<string, unknown> }
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.update_check_in_settings.${key}`,
    aggregateType: 'check_in_settings',
    aggregateId: rescueId,
    actorUserId: audit.actorUserId,
    action: 'update_check_in_settings',
    details: audit.details,
  });
}

// An adopter answered a post-adoption check-in (#1908). A check-in is answered at most once,
// so the check-in id alone is a deterministic de-dup key. Details carry ids and the mood only:
// the free-text note is personal data and never goes in here.
export function checkInResponded(
  checkInId: string,
  audit: { actorUserId: string; details: Record<string, unknown> }
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.respond_check_in.${checkInId}`,
    aggregateType: 'adoption_check_in',
    aggregateId: checkInId,
    actorUserId: audit.actorUserId,
    action: 'respond',
    details: audit.details,
  });
}

// Adoption agreement template changes (issue #1951). Carry ids and the version number only:
// never the template body or title, which are rescue-authored text and live in the versions table.
export type AgreementAuditAction = 'templatePublished' | 'settingChanged' | 'agreementSigned';

export function agreementTemplatePublished(args: {
  rescueId: string;
  versionId: string;
  versionNumber: number;
  actorUserId: string;
}): PublishEnvelope {
  return buildActionTaken({
    // Version ids are unique per publish, so the id is deterministic per logical event.
    id: `applications.actionTaken.templatePublished.${args.versionId}`,
    aggregateType: 'adoption_agreement_template',
    aggregateId: args.rescueId,
    actorUserId: args.actorUserId,
    action: 'templatePublished' satisfies AgreementAuditAction,
    details: {
      rescueId: args.rescueId,
      versionId: args.versionId,
      versionNumber: args.versionNumber,
    },
  });
}

export function agreementSettingChanged(args: {
  rescueId: string;
  changeId: string;
  enabled: boolean;
  actorUserId: string;
}): PublishEnvelope {
  return buildActionTaken({
    // The same rescue can flip the flag repeatedly, so the caller passes a fresh change id.
    id: `applications.actionTaken.settingChanged.${args.changeId}`,
    aggregateType: 'rescue_agreement_settings',
    aggregateId: args.rescueId,
    actorUserId: args.actorUserId,
    action: 'settingChanged' satisfies AgreementAuditAction,
    details: { rescueId: args.rescueId, enabled: args.enabled },
  });
}

// An adopter signed their adoption agreement (#1952). Ids and the PDF hash only: audit rows
// outlive erasure, so the typed name, the agreement text and the PDF bytes never go in here.
// An application is signed at most once, and the agreement id is unique, so the id alone is a
// deterministic de-dup key.
export function agreementSigned(args: {
  agreementId: string;
  applicationId: string;
  rescueId: string;
  templateVersionId: string;
  pdfSha256: string;
  actorUserId: string;
}): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.agreementSigned.${args.agreementId}`,
    aggregateType: 'adoption_agreement',
    aggregateId: args.agreementId,
    actorUserId: args.actorUserId,
    action: 'agreementSigned' satisfies AgreementAuditAction,
    details: {
      applicationId: args.applicationId,
      rescueId: args.rescueId,
      templateVersionId: args.templateVersionId,
      pdfSha256: args.pdfSha256,
    },
  });
}

// Bulk retention purge: one summary event per run. A run has no single aggregate row, so
// the run's own uuid is the aggregate id (and part of the envelope id, so a job that runs
// again inside JetStream's 2-minute de-dup window is not dropped). Counts only, no PII.
export function draftRetentionPurged(runId: string, deletedCount: number): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.retention_purge.${runId}`,
    aggregateType: 'application_draft_retention_run',
    aggregateId: runId,
    action: 'retention_purge',
    details: { runId, deletedCount },
  });
}

// Landlord consent status change (#1935). One event per change, staged inside the same
// withTransaction as the write so it only fires on commit. `key` must be unique per change
// (the caller passes a fresh uuid; the envelope id is stored in the outbox row, so relay
// retries reuse it). Ids and statuses only: the consent document is personal data and never
// goes in here.
export type LandlordConsentAudit = {
  action: 'update' | 'verify';
  actorUserId: string;
  details: Record<string, unknown>;
};

export function landlordConsentActionTaken(
  applicationId: string,
  key: string,
  audit: LandlordConsentAudit
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.landlord_consent.${audit.action}.${applicationId}:${key}`,
    aggregateType: 'application_landlord_consent',
    aggregateId: applicationId,
    actorUserId: audit.actorUserId,
    action: audit.action,
    details: audit.details,
  });
}

// Waitlist join / leave (#1916). One event per change, staged inside the write's transaction.
// An entry joins once and leaves once (a re-join is a new row), so the entry id plus the action
// is a deterministic de-dup key. Ids and the status only.
//
// `invite` and `expire` (#1918) are system actions with no actor: an invite is staged inside the
// decision (or job run) that freed the slot, and each happens at most once per entry, so the
// same entry-id-plus-action key stays deterministic and never collides with `update` (leave).
export type WaitlistAudit = {
  action: 'create' | 'update' | 'invite' | 'expire';
  actorUserId?: string;
  details: Record<string, unknown>;
};

export function waitlistActionTaken(entryId: string, audit: WaitlistAudit): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.waitlist.${audit.action}.${entryId}`,
    aggregateType: 'application_waitlist_entry',
    aggregateId: entryId,
    actorUserId: audit.actorUserId,
    action: audit.action,
    details: audit.details,
  });
}

// A referee answered a reference request (#1936). The referee has no account, so there is no
// actor. A request is answered at most once, so the request id alone is a deterministic de-dup
// key. Ids only: the answers and the referee's name and email are personal data and never go in
// here.
export function referenceRequestResponded(
  requestId: string,
  details: Record<string, unknown>
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.reference_request.respond.${requestId}`,
    aggregateType: 'application_reference_request',
    aggregateId: requestId,
    action: 'respond',
    details,
  });
}

// Staff emailed a referee a reference request (#1937). The aggregate is the request; its id is
// minted per send, so it is also the de-dup key. Ids and counts only: the referee's name and
// email are personal data, and the token is a credential. Neither ever goes in here.
export function referenceRequestSent(
  requestId: string,
  audit: { actorUserId: string; details: Record<string, unknown> }
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.reference_request.send.${requestId}`,
    aggregateType: 'application_reference_request',
    aggregateId: requestId,
    actorUserId: audit.actorUserId,
    action: 'send',
    details: audit.details,
  });
}

// The reminder job re-sent a referee their link (#1938). System action: no actor. Ids only, as
// for the send event: the referee's details and the token never go in here.
export function referenceRequestReminded(
  requestId: string,
  details: Record<string, unknown>
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.reference_request.remind.${requestId}`,
    aggregateType: 'application_reference_request',
    aggregateId: requestId,
    action: 'remind',
    details,
  });
}

// The job marked an unanswered request expired (#1938). System action, ids only.
export function referenceRequestExpired(
  requestId: string,
  details: Record<string, unknown>
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.reference_request.expire.${requestId}`,
    aggregateType: 'application_reference_request',
    aggregateId: requestId,
    action: 'expire',
    details,
  });
}

// Reference request retention purge (#1936): one summary event per run, like the draft purge.
// The run's own uuid is the aggregate id. Counts only, no PII.
export function referenceRequestRetentionPurged(
  runId: string,
  counts: { deletedCount: number; clearedCount: number }
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.reference_request_retention_purge.${runId}`,
    aggregateType: 'application_reference_request_retention_run',
    aggregateId: runId,
    action: 'retention_purge',
    details: { runId, ...counts },
  });
}

// Signed agreement retention purge (#1954): one event per committed batch, staged in that batch's
// transaction, so the audit trail always equals what was actually deleted even if a later batch
// fails. The run's own uuid is the aggregate id; `batch` makes the de-dup id unique per batch.
// Counts only: audit rows outlive erasure, so nothing about the agreements or their signers.
export function agreementRetentionPurged(
  runId: string,
  batch: number,
  deletedCount: number
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.agreement_retention_purge.${runId}.${batch}`,
    aggregateType: 'adoption_agreement_retention_run',
    aggregateId: runId,
    action: 'agreement_retention_purge',
    details: { runId, batch, deletedCount },
  });
}

// Home-visit checker assignment and outcome (#1929). One event per change, staged inside the
// write's transaction so it only fires on commit. `key` must be unique per logical change (the
// caller passes a fresh uuid): it is the JetStream de-dup id and the outbox row keeps it, so
// relay retries reuse it. Ids, the status and the outcome value only: the notes and the
// adopter's details are personal data and never go in here.
export type HomeVisitAudit = {
  action: 'assign' | 'record_outcome' | 'book' | 'reschedule' | 'cancel';
  // Omitted for a system action (a visit released because its application closed).
  actorUserId?: string;
  details: Record<string, unknown>;
};

export function homeVisitActionTaken(
  visitId: string,
  key: string,
  audit: HomeVisitAudit
): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.home_visit.${audit.action}.${visitId}:${key}`,
    aggregateType: 'home_visit',
    aggregateId: visitId,
    actorUserId: audit.actorUserId,
    action: audit.action,
    details: audit.details,
  });
}

// Home-visit slot published or withdrawn by rescue staff (#1930). A slot is created once and
// deleted once, so the slot id plus the action is a deterministic de-dup key. Ids, type and mode
// only: the video link is never put here.
export type VisitSlotAudit = {
  action: 'create' | 'delete';
  actorUserId: string;
  details: Record<string, unknown>;
};

export function visitSlotActionTaken(slotId: string, audit: VisitSlotAudit): PublishEnvelope {
  return buildActionTaken({
    id: `applications.actionTaken.visit_slot.${audit.action}.${slotId}`,
    aggregateType: 'visit_slot',
    aggregateId: slotId,
    actorUserId: audit.actorUserId,
    action: audit.action,
    details: audit.details,
  });
}
