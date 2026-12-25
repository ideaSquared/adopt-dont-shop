// NATS → Socket.IO fan-out for chat.* domain events.
//
// service.chat publishes chat.messageCreated / chat.messageRead /
// chat.reactionAdded / chat.reactionRemoved on the bus after every
// committed write. Each event payload includes `participantUserIds`
// so this subscriber can fan to every active member of the chat on
// THIS gateway replica without calling back into the chat service.
//
// SPA-facing event shapes (kebab-case names match the existing
// notification:* convention from notifications-subscriber):
//
//   socket.emit('chat:message:created', { messageId, chatId, senderUserId, body })
//   socket.emit('chat:message:read',    { chatId, userId, upToMessageId })
//   socket.emit('chat:reaction:added',  { messageId, chatId, userId, emoji })
//   socket.emit('chat:reaction:removed',{ messageId, chatId, userId, emoji })
//
// Same no-queue-group fan-out strategy as the notifications subscriber:
// each replica subscribes independently so every replica sees every
// event; the replica that holds a participant's socket emits, others
// no-op via the empty registry lookup.
//
// chat.created is intentionally NOT fanned here — the SPA doesn't need
// to react to a chat being opened in real-time (the user that opened it
// already has the response; the other participant picks it up on their
// next ListChats refresh / chat-list re-fetch).

import { randomUUID } from 'node:crypto';

import type { NatsConnection } from 'nats';

import { subscribe, type SubscriptionHandle } from '@adopt-dont-shop/events';

import { REPLICA_CONSUMER_INACTIVE_THRESHOLD_MS } from './replica-consumer.js';
import type { SocketRegistry } from './socket-registry.js';
import { type ServiceLogger } from '../logger.js';

// Unique per gateway process so replicas fan-out independently (each sees
// every chat event) rather than load-sharing.
const REPLICA_ID = randomUUID();

export type RegisterChatSubscribersOptions = {
  nats: NatsConnection;
  registry: SocketRegistry;
  logger: ServiceLogger;
};

// Common base: every chat.* event carries the participants so the
// gateway can multiplex without a chat-service round-trip.
type ChatEventBase = { participantUserIds: string[] };

type MessageCreatedPayload = ChatEventBase & {
  messageId: string;
  chatId: string;
  senderUserId: string;
  body: string;
};

type MessageReadPayload = ChatEventBase & {
  chatId: string;
  userId: string;
  upToMessageId: string;
};

type ReactionPayload = ChatEventBase & {
  messageId: string;
  chatId: string;
  userId: string;
  emoji: string;
};

// Strip the `participantUserIds` field before emitting to clients —
// the SPA doesn't need to see the fan-out list and including it would
// leak participant identity to anyone with a socket in any chat.
const stripParticipants = <T extends ChatEventBase>(p: T): Omit<T, 'participantUserIds'> => {
  const { participantUserIds: _ignored, ...rest } = p;
  void _ignored;
  return rest;
};

const fanToParticipants = <T extends ChatEventBase>(
  registry: SocketRegistry,
  payload: T,
  eventName: string
): void => {
  const emitPayload = stripParticipants(payload);
  // Dedupe — a participant could (theoretically) appear twice in the
  // event payload. Defensive only; the chat handler should already
  // emit a unique list.
  const seen = new Set<string>();
  for (const userId of payload.participantUserIds) {
    if (seen.has(userId)) {
      continue;
    }
    seen.add(userId);
    for (const socket of registry.socketsFor(userId)) {
      socket.emit(eventName, emitPayload);
    }
  }
};

export const registerChatSubscribers = (
  opts: RegisterChatSubscribersOptions
): SubscriptionHandle[] => {
  const { nats, registry, logger } = opts;

  const onError = (err: unknown, ctx: { subject: string }): void => {
    logger.error('chat ws subscriber failed', { subject: ctx.subject }, err);
  };

  // deliverNew: realtime fan-out — replicas pick up from "now", not replay a
  // backlog of stale chat events on reconnect.
  const durableFor = (subject: string): string =>
    `gw-ws-${subject.replace(/\./g, '-')}-${REPLICA_ID}`;

  const subs: SubscriptionHandle[] = [];

  subs.push(
    subscribe<MessageCreatedPayload>(
      nats,
      {
        subject: 'chat.messageCreated',
        durable: durableFor('chat.messageCreated'),
        deliverNew: true,
        inactiveThresholdMs: REPLICA_CONSUMER_INACTIVE_THRESHOLD_MS,
        onError,
      },
      payload => fanToParticipants(registry, payload, 'chat:message:created')
    )
  );

  subs.push(
    subscribe<MessageReadPayload>(
      nats,
      {
        subject: 'chat.messageRead',
        durable: durableFor('chat.messageRead'),
        deliverNew: true,
        inactiveThresholdMs: REPLICA_CONSUMER_INACTIVE_THRESHOLD_MS,
        onError,
      },
      payload => fanToParticipants(registry, payload, 'chat:message:read')
    )
  );

  subs.push(
    subscribe<ReactionPayload>(
      nats,
      {
        subject: 'chat.reactionAdded',
        durable: durableFor('chat.reactionAdded'),
        deliverNew: true,
        inactiveThresholdMs: REPLICA_CONSUMER_INACTIVE_THRESHOLD_MS,
        onError,
      },
      payload => fanToParticipants(registry, payload, 'chat:reaction:added')
    )
  );

  subs.push(
    subscribe<ReactionPayload>(
      nats,
      {
        subject: 'chat.reactionRemoved',
        durable: durableFor('chat.reactionRemoved'),
        deliverNew: true,
        inactiveThresholdMs: REPLICA_CONSUMER_INACTIVE_THRESHOLD_MS,
        onError,
      },
      payload => fanToParticipants(registry, payload, 'chat:reaction:removed')
    )
  );

  logger.info('gateway chat WS subscribers registered', { count: 4 });

  return subs;
};
