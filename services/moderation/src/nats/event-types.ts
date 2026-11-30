// Type shapes for the cross-service domain events service.moderation
// consumes to seed auto-reports. Mirrors what each publisher emits.
//
// Producer-side proto types aren't shared yet — these consumer-side
// shapes document the contract the upstream service is expected to
// honour, and give us a single place to fix a mismatch when one drifts.

import type { UserId } from '@adopt-dont-shop/lib.types';

// chat.messageCreated — service.chat publishes after a message lands
// (sendMessage in services/chat/src/grpc/handlers.ts). Used for
// auto-report triggers on inappropriate text content. Field names match
// the producer's payload; it also carries attachments and
// participantUserIds, which moderation does not read.
export type ChatMessageCreatedEvent = {
  messageId: string;
  chatId: string;
  senderUserId: UserId;
  // Empty for an image-only message.
  body: string;
};

// pets.created — service.pets publishes after a new pet record is
// inserted. Used to scan the listing's short/long descriptions for
// disallowed content (e.g. solicitation, scam patterns).
export type PetCreatedEvent = {
  petId: string;
  rescueId: string | null;
  // The pet's user-supplied free text. Either or both may be empty.
  shortDescription?: string | null;
  longDescription?: string | null;
};

// applications.submitted — used to scan adopter-supplied free text in
// the application answers blob for disallowed patterns. This payload
// is also consumed by service.notifications (different reason).
export type ApplicationSubmittedEvent = {
  applicationId: string;
  adopterId: UserId;
  petId: string;
  rescueId: string;
  submittedAt: string;
  // The adopter's why-adopt answer (answers.why_adopt), the free text the
  // scanner inspects. The publisher sends only this answer, to keep PII in
  // the event to a minimum. Optional: absent when unanswered, and an older
  // publisher without it still parses cleanly.
  whyAdopt?: string;
};

// moderation.sanctionRequested: published by service.moderation itself
// (logModeratorAction) in the same transaction as the moderator_actions row,
// and consumed by its own sanction subscriber, which calls auth. A
// command-style event, not an audit event. The free-text reason is read from
// the action row instead of travelling on the bus.
export type SanctionRequestedEvent = {
  actionId: string;
  // The account to restrict.
  userId: string;
  kind: 'ban' | 'suspend';
  // The human moderator, recorded as the audit actor in auth.
  actorUserId: string;
  // RFC 3339; suspend only. Omitted = indefinite.
  expiresAt?: string;
};
