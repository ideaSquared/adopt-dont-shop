// gRPC handler implementations for ChatService.
//
// Discipline matches the other extracted services:
//   - State-changing handlers run the DB write + event publish inside
//     @adopt-dont-shop/events.withTransaction so events fire only after
//     commit (publish-after-commit, CAD pattern).
//   - Permission gating uses @adopt-dont-shop/authz against the
//     principal in gRPC metadata. super_admin short-circuits.
//   - List + send/react/markRead enforce participant-scope: callers can
//     only operate on chats they're a participant of. super_admin
//     bypasses via hasPermission.
//   - Reactions: (message_id, user_id, emoji) UNIQUE — add is idempotent;
//     remove is idempotent (no row → no-op).
//   - MarkRead: idempotent — repeated calls just re-stamp read_at.
//
// Cross-schema reads (auth.users for sender name lookups) live in the
// gateway / consumers. Everything else validates participant membership
// inside its own schema only — EXCEPT OpenChat (ADS-918), which resolves
// the applicationId → {adopterId, rescueId} relationship via a
// service.applications gRPC call (+ service.rescue for the
// adopter-initiates-chat direction) before creating a chat, because
// nothing in this schema can otherwise confirm the caller and
// other_user_id actually belong together.

import { randomUUID } from 'node:crypto';

import { hasPermission, requirePermission, type Principal } from '@adopt-dont-shop/authz';
import { withTransaction, type WithTransactionDeps } from '@adopt-dont-shop/events';
// Canonical permission names from lib.types (rescue-permissions.ts): the RBAC
// matrix (auth migration 016) grants adopters + rescue staff `chats.*` /
// `messages.*`, so the chat service MUST gate on those same strings. It
// previously used ad-hoc `chat.read` / `chat.create` / `chat.send` consts
// re-declared via `as Permission`, which no role was ever granted — so every
// non-super_admin chat op 403'd. CHAT_READ / CHAT_SEND below alias lib.types'
// CHAT_VIEW / MESSAGES_SEND — same permission, names that read more
// naturally for this file's call sites.
import {
  CHAT_CREATE,
  CHAT_MESSAGE_DELETE_ANY,
  CHAT_MODERATE_ANY,
  CHAT_UPDATE,
  CHAT_VIEW as CHAT_READ,
  MESSAGES_SEND as CHAT_SEND,
  type RescueId,
} from '@adopt-dont-shop/lib.types';
import { isSafeImageUrl, principalToMetadata } from '@adopt-dont-shop/service-bootstrap';
import type { ApplicationsClient } from './applications-client.js';
import type { RescueClient } from './rescue-client.js';
import {
  ChatV1,
  type Chat,
  type DeleteChatRequest,
  type DeleteChatResponse,
  type DeleteMessageRequest,
  type DeleteMessageResponse,
  type GetChatRequest,
  type GetChatResponse,
  type GetChatUnreadCountRequest,
  type GetChatUnreadCountResponse,
  type ListChatsRequest,
  type ListChatsResponse,
  type ListMessagesRequest,
  type ListMessagesResponse,
  type MarkReadRequest,
  type MarkReadResponse,
  type Message,
  type MessageAttachment,
  type MessageReaction,
  type OpenChatRequest,
  type OpenChatResponse,
  type ReactRequest,
  type ReactResponse,
  type SearchChatHit,
  type SearchChatsRequest,
  type SearchChatsResponse,
  type SearchMessagesRequest,
  type SearchMessagesResponse,
  type SendMessageRequest,
  type SendMessageResponse,
  type UpdateChatStatusRequest,
  type UpdateChatStatusResponse,
  type GetChatStatsRequest,
  type GetChatStatsResponse,
  type AdminListChatsRequest,
  type AdminListChatsResponse,
} from '@adopt-dont-shop/proto';

// rescueStaffIds lists a rescue's staff user ids. Pet enquiries are a shared
// rescue inbox, so their message events fan out to every staff member, not
// just the chat's participants. Optional: without it (tests, tools) events
// reach participants only.
export type HandlerDeps = WithTransactionDeps & {
  rescueStaffIds?: (rescueId: string) => Promise<string[]>;
};

export type HandlerErrorCode =
  | 'INVALID_ARGUMENT'
  | 'UNAUTHENTICATED'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'FAILED_PRECONDITION'
  // A dependency (another service) is down — the gateway answers 503.
  | 'UNAVAILABLE'
  | 'INTERNAL';

export class HandlerError extends Error {
  constructor(
    public readonly code: HandlerErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'HandlerError';
  }
}

// --- Row shapes ------------------------------------------------------

export type ChatRow = {
  chat_id: string;
  application_id: string | null;
  rescue_id: string;
  pet_id: string | null;
  status: 'active' | 'locked' | 'archived';
  created_at: Date;
  updated_at: Date;
};

type MessageRow = {
  message_id: string;
  chat_id: string;
  sender_id: string;
  content: string;
  // messages.attachments jsonb — the pg driver hands it back already
  // parsed (an array of stored attachment objects).
  attachments: unknown;
  edited_at: Date | null;
  deleted_at: Date | null;
  created_at: Date;
};

type ReactionRow = {
  reaction_id: string;
  message_id: string;
  user_id: string;
  emoji: string;
  created_at: Date;
};

// --- Helpers ---------------------------------------------------------

// A pet enquiry: a chat about a pet that no application anchors.
const PET_ENQUIRY_SQL = 'c.application_id IS NULL AND c.pet_id IS NOT NULL';

// A shared rescue inbox: a pet enquiry, or an application chat an adopter
// opened without naming a staff member (rescue_inbox, migration 010). Every
// staff member of the chat's rescue may use it.
const RESCUE_INBOX_SQL = `((${PET_ENQUIRY_SQL}) OR c.rescue_inbox)`;

// ListChats visibility, with $1 = caller user id and $2 = caller rescue id
// (null for adopters): chats they take part in, plus their rescue's shared
// inbox chats. Always self-scoped — never widens past the caller's own rescue.
const VISIBLE_CHATS_SQL = `c.deleted_at IS NULL AND (
      EXISTS (
        SELECT 1 FROM chat_participants p
        WHERE p.chat_id = c.chat_id AND p.participant_id = $1 AND p.deleted_at IS NULL
      )
      OR (${RESCUE_INBOX_SQL} AND c.rescue_id = $2)
    )`;

// Platform staff who oversee every chat from the admin Messages page: anyone
// holding chat.moderate:any (default roles: moderator, admin; super_admin via
// the authz bypass). They may read any chat (getChat, listMessages,
// adminListChats) but are not participants, so they still cannot post, react
// or mark read.
const isPlatformStaff = (principal: Principal): boolean =>
  hasPermission(principal, CHAT_READ) && hasPermission(principal, CHAT_MODERATE_ANY);

// Who may delete a chat or change its status: platform-wide moderators
// (chat.moderate:any), or a holder of chats.update acting inside the chat's
// own rescue. Permission-based so custom roles can be granted or denied it.
const canManageChat = (principal: Principal, row: ChatRow): boolean =>
  hasPermission(principal, CHAT_MODERATE_ANY) ||
  // chats.rescue_id is NOT NULL, so the scope is always defined and enforced;
  // the cast only brands the DB string as a RescueId.
  requirePermission(principal, CHAT_UPDATE, { rescueId: row.rescue_id as RescueId });

// Who may use a chat: its participants, super_admin, and — for a shared
// rescue inbox (a pet enquiry, or an adopter's rescue-inbox application chat)
// — any staff member of the rescue the chat belongs to.
// Callers check the action's permission (chats.read / messages.create) first.
const isParticipantOrAdmin = async (
  deps: HandlerDeps,
  principal: Principal,
  chatId: string
): Promise<boolean> => {
  if (hasPermission(principal, CHAT_READ) && principal.roles.includes('super_admin')) {
    return true;
  }
  const res = await deps.pool.query<{ ok: number }>(
    `SELECT 1 AS ok FROM chats c
     WHERE c.chat_id = $1
       AND (
         EXISTS (
           SELECT 1 FROM chat_participants p
           WHERE p.chat_id = c.chat_id AND p.participant_id = $2 AND p.deleted_at IS NULL
         )
         OR (${RESCUE_INBOX_SQL} AND c.rescue_id = $3)
       )
     LIMIT 1`,
    [chatId, principal.userId, principal.rescueId ?? null]
  );
  return res.rows.length > 0;
};

// A chat accepts new content only while it exists and is `active`.
// `locked`/`archived` chats are read-only and a soft-deleted chat is gone
// — but isParticipantOrAdmin only checks membership, so without this guard
// messages and reactions silently accrue to chats that the read side
// (getChat/listChats/searchChats) already treats as closed.
type WritableChat = {
  status: string;
  deleted_at: Date | null;
  application_id: string | null;
  pet_id: string | null;
  rescue_id: string;
  rescue_inbox: boolean;
};

const ensureChatWritable = async (deps: HandlerDeps, chatId: string): Promise<WritableChat> => {
  const res = await deps.pool.query<WritableChat>(
    `SELECT status, deleted_at, application_id, pet_id, rescue_id, rescue_inbox FROM chats
     WHERE chat_id = $1 LIMIT 1`,
    [chatId]
  );
  const row = res.rows[0];
  if (!row || row.deleted_at !== null) {
    throw new HandlerError('NOT_FOUND', `chat '${chatId}' not found`);
  }
  if (row.status !== 'active') {
    throw new HandlerError(
      'FAILED_PRECONDITION',
      `chat '${chatId}' is ${row.status} and cannot accept new messages`
    );
  }
  return row;
};

// Extra recipients for a message event: a shared rescue inbox (pet enquiry or
// rescue-inbox application chat) reaches every staff member of its rescue; any
// other chat reaches its participants only.
const rescueInboxRecipients = async (deps: HandlerDeps, chat: WritableChat): Promise<string[]> => {
  const isPetEnquiry = chat.application_id === null && chat.pet_id !== null;
  if (!(isPetEnquiry || chat.rescue_inbox) || !deps.rescueStaffIds) {
    return [];
  }
  // Best effort: the message is stored either way, and staff who miss the
  // live event see it on their next chat-list refresh.
  return deps.rescueStaffIds(chat.rescue_id).catch(() => []);
};

const loadChatParticipants = async (deps: HandlerDeps, chatId: string): Promise<string[]> => {
  const res = await deps.pool.query<{ participant_id: string }>(
    `SELECT participant_id FROM chat_participants
     WHERE chat_id = $1 AND deleted_at IS NULL
     ORDER BY created_at ASC`,
    [chatId]
  );
  return res.rows.map(r => r.participant_id);
};

// Same lookup but on an open transactional client — used by SendMessage /
// MarkRead / React to include the participant list in their NATS event
// payloads so the gateway can fan to every member of the chat without
// calling back into this service.
const loadChatParticipantsTx = async (
  client: Parameters<Parameters<typeof withTransaction>[1]>[0]['client'],
  chatId: string
): Promise<string[]> => {
  const res = await client.query<{ participant_id: string }>(
    `SELECT participant_id FROM chat_participants
     WHERE chat_id = $1 AND deleted_at IS NULL
     ORDER BY created_at ASC`,
    [chatId]
  );
  return res.rows.map(r => r.participant_id);
};

const loadLastMessagePreview = async (
  deps: HandlerDeps,
  chatId: string
): Promise<{ preview: string | null; at: Date | null; senderId: string | null }> => {
  const res = await deps.pool.query<{
    content: string;
    sender_id: string;
    created_at: Date;
  }>(
    `SELECT content, sender_id, created_at FROM messages
     WHERE chat_id = $1 AND deleted_at IS NULL
     ORDER BY created_at DESC
     LIMIT 1`,
    [chatId]
  );
  const row = res.rows[0];
  if (!row) {
    return { preview: null, at: null, senderId: null };
  }
  // Cap preview at 140 chars — same heuristic the monolith uses.
  const preview = row.content.length > 140 ? row.content.slice(0, 140) : row.content;
  return { preview, at: row.created_at, senderId: row.sender_id };
};

const CHAT_STATUS_TO_PROTO: Record<ChatRow['status'], ChatV1.ChatStatus> = {
  active: ChatV1.ChatStatus.CHAT_STATUS_ACTIVE,
  locked: ChatV1.ChatStatus.CHAT_STATUS_LOCKED,
  archived: ChatV1.ChatStatus.CHAT_STATUS_ARCHIVED,
};

const CHAT_STATUS_FROM_PROTO: Partial<Record<ChatV1.ChatStatus, ChatRow['status']>> = {
  [ChatV1.ChatStatus.CHAT_STATUS_ACTIVE]: 'active',
  [ChatV1.ChatStatus.CHAT_STATUS_LOCKED]: 'locked',
  [ChatV1.ChatStatus.CHAT_STATUS_ARCHIVED]: 'archived',
};

export const chatRowToProto = async (deps: HandlerDeps, row: ChatRow): Promise<Chat> => {
  const participants = await loadChatParticipants(deps, row.chat_id);
  const last = await loadLastMessagePreview(deps, row.chat_id);
  return {
    chatId: row.chat_id,
    applicationId: row.application_id ?? '',
    participantUserIds: participants,
    lastMessagePreview: last.preview ?? undefined,
    lastMessageAt: last.at?.toISOString(),
    lastMessageSenderId: last.senderId ?? undefined,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    status: CHAT_STATUS_TO_PROTO[row.status],
    petId: row.pet_id ?? undefined,
    rescueId: row.rescue_id,
  };
};

const loadMessageReactions = async (
  deps: HandlerDeps,
  messageIds: string[]
): Promise<Map<string, MessageReaction[]>> => {
  if (messageIds.length === 0) {
    return new Map();
  }
  const res = await deps.pool.query<ReactionRow>(
    `SELECT * FROM message_reactions WHERE message_id = ANY($1::uuid[]) ORDER BY created_at ASC`,
    [messageIds]
  );
  const byMessage = new Map<string, Map<string, string[]>>();
  for (const row of res.rows) {
    let perEmoji = byMessage.get(row.message_id);
    if (!perEmoji) {
      perEmoji = new Map();
      byMessage.set(row.message_id, perEmoji);
    }
    let list = perEmoji.get(row.emoji);
    if (!list) {
      list = [];
      perEmoji.set(row.emoji, list);
    }
    list.push(row.user_id);
  }
  const out = new Map<string, MessageReaction[]>();
  for (const [messageId, perEmoji] of byMessage) {
    const grouped: MessageReaction[] = [];
    for (const [emoji, userIds] of perEmoji) {
      grouped.push({ emoji, userIds });
    }
    out.set(messageId, grouped);
  }
  return out;
};

const asAttachmentRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};

// Parse one stored jsonb attachment into the proto shape, dropping any
// entry without a usable url. Storage keys mirror the proto keys.
const attachmentFromRow = (raw: unknown): MessageAttachment | null => {
  const rec = asAttachmentRecord(raw);
  const url = typeof rec.url === 'string' ? rec.url : '';
  if (!url) {
    return null;
  }
  return {
    url,
    contentType: typeof rec.contentType === 'string' ? rec.contentType : undefined,
    fileName: typeof rec.fileName === 'string' ? rec.fileName : undefined,
    sizeBytes: typeof rec.sizeBytes === 'number' ? rec.sizeBytes : undefined,
  };
};

const attachmentsFromRow = (raw: unknown): MessageAttachment[] =>
  (Array.isArray(raw) ? raw : [])
    .map(attachmentFromRow)
    .filter((a): a is MessageAttachment => a !== null);

// The shape persisted in messages.attachments — mirrors the proto keys so
// the read path round-trips without a translation table.
const attachmentToStorage = (a: MessageAttachment) => ({
  url: a.url,
  contentType: a.contentType,
  fileName: a.fileName,
  sizeBytes: a.sizeBytes,
});

const messageRowToProto = (row: MessageRow, reactions: MessageReaction[]): Message => ({
  messageId: row.message_id,
  chatId: row.chat_id,
  senderUserId: row.sender_id,
  body: row.content,
  reactions,
  editedAt: row.edited_at?.toISOString(),
  deletedAt: row.deleted_at?.toISOString(),
  createdAt: row.created_at.toISOString(),
  attachments: attachmentsFromRow(row.attachments),
});

// --- OpenChat --------------------------------------------------------

// gRPC numeric status codes surfaced by the cross-service calls below —
// mapped onto our own HandlerError codes the same way
// services/applications/src/grpc/handlers.ts maps service.pets errors.
const CROSS_SERVICE_GRPC_NOT_FOUND = 5;
const CROSS_SERVICE_GRPC_PERMISSION_DENIED = 7;

export function makeOpenChat(
  applicationsClient: ApplicationsClient,
  rescueClient: RescueClient
): (deps: HandlerDeps, principal: Principal, req: OpenChatRequest) => Promise<OpenChatResponse> {
  return async (deps, principal, req) => {
    if (!req.applicationId) {
      throw new HandlerError('INVALID_ARGUMENT', 'application_id is required');
    }
    if (req.otherUserId === principal.userId) {
      throw new HandlerError('INVALID_ARGUMENT', 'cannot open a chat with yourself');
    }
    if (!hasPermission(principal, CHAT_CREATE)) {
      throw new HandlerError('PERMISSION_DENIED', `'${CHAT_CREATE}' required`);
    }
    if (!req.otherUserId) {
      return openRescueInboxChat(deps, applicationsClient, principal, req.applicationId);
    }

    // ADS-918: never trust applicationId/otherUserId/rescueId verbatim.
    // Resolve the real application and derive rescue_id from it —
    // req.rescueId is ignored entirely — and verify other_user_id is the
    // legitimate other party (rescue staff for an adopter caller, the
    // adopter for a rescue-staff caller).
    const rescueId = await resolveOpenChatRescueId(
      applicationsClient,
      rescueClient,
      principal,
      req.applicationId,
      req.otherUserId
    );

    // Idempotency: look up an existing chat for this application + pair.
    const existing = await findApplicationChat(
      deps,
      req.applicationId,
      principal.userId,
      req.otherUserId
    );
    if (existing) {
      const chat = await chatRowToProto(deps, existing);
      return { chat, created: false };
    }

    const chatId = randomUUID();
    let inserted: ChatRow | undefined;
    await withTransaction(deps, async ({ client, publish }) => {
      // The lookup above is not atomic with this insert, so two concurrent
      // opens can both miss it. The partial unique index on
      // (application_id, participant_pair_key) (migration 009) lets exactly
      // one INSERT through; the loser gets no row back and returns the
      // winner's chat below, publishing nothing.
      const inserted0 = await client.query<ChatRow>(
        `
        INSERT INTO chats (chat_id, application_id, rescue_id, participant_pair_key, created_at, updated_at)
        VALUES ($1, $2, $3, $4, now(), now())
        ON CONFLICT (application_id, participant_pair_key)
          WHERE application_id IS NOT NULL AND participant_pair_key IS NOT NULL AND deleted_at IS NULL
          DO NOTHING
        RETURNING *
        `,
        [chatId, req.applicationId, rescueId, participantPairKey(principal.userId, req.otherUserId)]
      );
      inserted = inserted0.rows[0];
      if (!inserted) {
        return;
      }

      // Two participant rows. Roles default to 'member' — the gateway/
      // service.rescue can promote a rescue-staff participant via a
      // future update.
      await client.query(
        `
        INSERT INTO chat_participants (chat_participant_id, chat_id, participant_id, role)
        VALUES ($1, $2, $3, 'member'), ($4, $2, $5, 'member')
        `,
        [randomUUID(), chatId, principal.userId, randomUUID(), req.otherUserId]
      );

      publish({
        type: 'chat.created',
        id: `chat.created.${chatId}`,
        payload: {
          chatId,
          applicationId: req.applicationId,
          participantUserIds: [principal.userId, req.otherUserId],
        },
      });
    });

    if (inserted) {
      return { chat: await chatRowToProto(deps, inserted), created: true };
    }
    // A concurrent open won the race; its transaction has committed by the
    // time our ON CONFLICT resolved, so its chat is visible now.
    const winner = await findApplicationChat(
      deps,
      req.applicationId,
      principal.userId,
      req.otherUserId
    );
    if (!winner) {
      throw new HandlerError('INTERNAL', 'insert returned no rows');
    }
    return { chat: await chatRowToProto(deps, winner), created: false };
  };
}

// Order-independent identity of a two-party chat, so an adopter-initiated and
// a staff-initiated open for the same application collide on one key. Ids are
// lower-cased first: they are uuids in the database, which compare
// case-insensitively, so differently cased requests name the same participant.
const participantPairKey = (userA: string, userB: string): string =>
  [userA.toLowerCase(), userB.toLowerCase()].sort().join(':');

// The application's chat between the two users, or else the adopter's
// rescue-inbox chat for it (keyed on the adopter alone), so staff answering an
// adopter who already asked the rescue join that thread instead of starting a
// second one. Only the adopter can create an inbox chat, so matching either id
// against its key finds the adopter's. The ::text casts are needed: Postgres
// types $2 and $3 as uuid from the participant_id comparisons, and there is
// no lower(uuid).
async function findApplicationChat(
  deps: HandlerDeps,
  applicationId: string,
  userId: string,
  otherUserId: string
): Promise<ChatRow | undefined> {
  const { rows } = await deps.pool.query<ChatRow>(
    `
    SELECT c.*
    FROM chats c
    WHERE c.application_id = $1
      AND c.deleted_at IS NULL
      AND (
        (
          EXISTS (
            SELECT 1 FROM chat_participants p1
            WHERE p1.chat_id = c.chat_id AND p1.participant_id = $2 AND p1.deleted_at IS NULL
          )
          AND EXISTS (
            SELECT 1 FROM chat_participants p2
            WHERE p2.chat_id = c.chat_id AND p2.participant_id = $3 AND p2.deleted_at IS NULL
          )
        )
        OR (c.rescue_inbox AND c.participant_pair_key IN (lower($2::text), lower($3::text)))
      )
    ORDER BY c.rescue_inbox ASC
    LIMIT 1
    `,
    [applicationId, userId, otherUserId]
  );
  return rows[0];
}

// OpenChat without other_user_id (#1911): the application's adopter asks the
// rescue for help without naming a staff member (the client app cannot learn
// staff user ids). Returns a chat staff already opened with the adopter for
// this application, else the adopter's rescue-inbox chat: the adopter is its
// only participant and every staff member of the application's rescue may
// read and reply (RESCUE_INBOX_SQL). One per application and adopter: the
// pair key holds the adopter id alone, so the unique index from migration 009
// stops duplicates.
async function openRescueInboxChat(
  deps: HandlerDeps,
  applicationsClient: ApplicationsClient,
  principal: Principal,
  applicationId: string
): Promise<OpenChatResponse> {
  const app = await fetchApplication(applicationsClient, principal, applicationId);
  if (principal.userId !== app.adopterId) {
    throw new HandlerError('INVALID_ARGUMENT', 'other_user_id is required');
  }

  const existing = await findAdopterApplicationChat(deps, applicationId, principal.userId);
  if (existing) {
    return { chat: await chatRowToProto(deps, existing), created: false };
  }

  const chatId = randomUUID();
  let inserted: ChatRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    const res = await client.query<ChatRow>(
      `
      INSERT INTO chats (chat_id, application_id, rescue_id, participant_pair_key, rescue_inbox, created_at, updated_at)
      VALUES ($1, $2, $3, $4, true, now(), now())
      ON CONFLICT (application_id, participant_pair_key)
        WHERE application_id IS NOT NULL AND participant_pair_key IS NOT NULL AND deleted_at IS NULL
        DO NOTHING
      RETURNING *
      `,
      [chatId, applicationId, app.rescueId, principal.userId.toLowerCase()]
    );
    inserted = res.rows[0];
    if (!inserted) {
      return;
    }
    await client.query(
      `
      INSERT INTO chat_participants (chat_participant_id, chat_id, participant_id, role)
      VALUES ($1, $2, $3, 'member')
      `,
      [randomUUID(), chatId, principal.userId]
    );
    publish({
      type: 'chat.created',
      id: `chat.created.${chatId}`,
      payload: { chatId, applicationId, participantUserIds: [principal.userId] },
    });
  });

  if (inserted) {
    return { chat: await chatRowToProto(deps, inserted), created: true };
  }
  const winner = await findAdopterApplicationChat(deps, applicationId, principal.userId);
  if (!winner) {
    throw new HandlerError('INTERNAL', 'insert returned no rows');
  }
  return { chat: await chatRowToProto(deps, winner), created: false };
}

// Any live chat on the application the adopter takes part in, preferring one
// staff opened over the adopter's own rescue-inbox chat.
async function findAdopterApplicationChat(
  deps: HandlerDeps,
  applicationId: string,
  adopterId: string
): Promise<ChatRow | undefined> {
  const { rows } = await deps.pool.query<ChatRow>(
    `
    SELECT c.*
    FROM chats c
    WHERE c.application_id = $1
      AND c.deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM chat_participants p
        WHERE p.chat_id = c.chat_id AND p.participant_id = $2 AND p.deleted_at IS NULL
      )
    ORDER BY c.rescue_inbox ASC, c.created_at ASC
    LIMIT 1
    `,
    [applicationId, adopterId]
  );
  return rows[0];
}

// Loads the application under the caller's own principal, so
// GetApplication's authz (adopter-owns OR rescue-staff-of-rescue OR
// super_admin) applies.
async function fetchApplication(
  applicationsClient: ApplicationsClient,
  principal: Principal,
  applicationId: string
): Promise<{ adopterId: string; rescueId: string }> {
  let res;
  try {
    res = await applicationsClient.getApplication(
      { applicationId, includeTimeline: false },
      principalToMetadata(principal)
    );
  } catch (err) {
    const code = (err as { code?: number }).code;
    if (code === CROSS_SERVICE_GRPC_NOT_FOUND) {
      throw new HandlerError('INVALID_ARGUMENT', `application ${applicationId} not found`);
    }
    if (code === CROSS_SERVICE_GRPC_PERMISSION_DENIED) {
      throw new HandlerError('PERMISSION_DENIED', 'not authorized for this application');
    }
    throw new HandlerError('INTERNAL', 'failed to resolve application');
  }

  const app = res.application;
  if (!app) {
    throw new HandlerError('INVALID_ARGUMENT', `application ${applicationId} not found`);
  }
  return app;
}

// Resolves the application referenced by OpenChatRequest and validates
// that other_user_id is the legitimate other party:
//   - Caller is the application's adopter → other_user_id MUST be a
//     staff member of the application's rescue.
//   - Caller is staff of the application's rescue → other_user_id MUST
//     be the application's adopter.
//   - Caller is super_admin → trusted bypass (still pins rescue_id).
// GetApplication's own authz (adopter-owns OR rescue-staff-of-rescue OR
// super_admin) rejects everyone else before we get here, so the final
// throw below is defence in depth, not the primary gate.
async function resolveOpenChatRescueId(
  applicationsClient: ApplicationsClient,
  rescueClient: RescueClient,
  principal: Principal,
  applicationId: string,
  otherUserId: string
): Promise<string> {
  const app = await fetchApplication(applicationsClient, principal, applicationId);

  if (principal.userId === app.adopterId) {
    let staff;
    try {
      staff = await rescueClient.listStaffMembers({ rescueId: app.rescueId });
    } catch (err) {
      // ADS-978: mirror the getApplication mapping above — an unmapped
      // failure here (DEADLINE_EXCEEDED under load, UNAVAILABLE, a
      // signing-key-rotation PERMISSION_DENIED on svc-chat's system
      // principal) would otherwise surface as an opaque INTERNAL with the
      // raw @grpc/grpc-js message attached. Both branches stay INTERNAL —
      // this is an infra fault, not a user-input error — but the message
      // is stable and distinguishes an auth-token rejection from a plain
      // availability blip for on-call.
      const code = (err as { code?: number }).code;
      if (code === CROSS_SERVICE_GRPC_PERMISSION_DENIED) {
        throw new HandlerError('INTERNAL', 'failed to resolve rescue staff (auth)');
      }
      throw new HandlerError('INTERNAL', 'failed to resolve rescue staff');
    }
    const isStaff = staff.staffMembers.some(member => member.userId === otherUserId);
    if (!isStaff) {
      throw new HandlerError('INVALID_ARGUMENT', 'other_user_id must be rescue staff');
    }
    return app.rescueId;
  }

  if (principal.rescueId !== undefined && principal.rescueId === app.rescueId) {
    if (otherUserId !== app.adopterId) {
      throw new HandlerError('INVALID_ARGUMENT', 'other_user_id must be the application adopter');
    }
    return app.rescueId;
  }

  if (principal.roles.includes('super_admin')) {
    return app.rescueId;
  }

  throw new HandlerError('PERMISSION_DENIED', 'not authorized to open a chat for this application');
}

// --- SendMessage -----------------------------------------------------

const MAX_MESSAGE_LENGTH = 10_000;

export async function sendMessage(
  deps: HandlerDeps,
  principal: Principal,
  req: SendMessageRequest
): Promise<SendMessageResponse> {
  if (!req.chatId) {
    throw new HandlerError('INVALID_ARGUMENT', 'chat_id is required');
  }
  const body = req.body ?? '';
  const attachments = req.attachments ?? [];
  // A message needs either text or at least one attachment (image-only
  // messages are allowed); every attachment must carry a url.
  if (body.trim().length === 0 && attachments.length === 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'body or attachments is required');
  }
  if (body.length > MAX_MESSAGE_LENGTH) {
    throw new HandlerError(
      'INVALID_ARGUMENT',
      `body exceeds ${MAX_MESSAGE_LENGTH} character limit`
    );
  }
  if (attachments.some(a => !a.url || a.url.trim().length === 0)) {
    throw new HandlerError('INVALID_ARGUMENT', 'each attachment requires a url');
  }
  // Attachments render in every participant's browser, so only platform-hosted
  // URLs (same-origin upload paths or the platform's storage host) are stored.
  if (attachments.some(a => !isSafeImageUrl(a.url))) {
    throw new HandlerError('INVALID_ARGUMENT', 'attachment url must be a platform upload');
  }
  if (!hasPermission(principal, CHAT_SEND)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_SEND}' required`);
  }
  if (!(await isParticipantOrAdmin(deps, principal, req.chatId))) {
    throw new HandlerError('PERMISSION_DENIED', 'only chat participants may send messages');
  }
  const chat = await ensureChatWritable(deps, req.chatId);
  // Resolved before the transaction so no network call holds it open.
  const inboxStaffIds = await rescueInboxRecipients(deps, chat);

  const messageId = randomUUID();
  const storedAttachments = attachments.map(attachmentToStorage);
  let inserted: MessageRow | undefined;

  await withTransaction(deps, async ({ client, publish }) => {
    const res = await client.query<MessageRow>(
      `
      INSERT INTO messages (
        message_id, chat_id, sender_id, content, attachments, created_at, updated_at
      )
      VALUES ($1, $2, $3, $4, $5::jsonb, now(), now())
      RETURNING *
      `,
      [messageId, req.chatId, principal.userId, body, JSON.stringify(storedAttachments)]
    );
    inserted = res.rows[0];

    // Bump the chat's updated_at so ListChats's most-recent ordering
    // surfaces it. messages_chat_created_idx handles the actual sort.
    await client.query(`UPDATE chats SET updated_at = now() WHERE chat_id = $1`, [req.chatId]);

    const participants = await loadChatParticipantsTx(client, req.chatId);
    const participantUserIds = [...new Set([...participants, ...inboxStaffIds])];
    publish({
      type: 'chat.messageCreated',
      id: `chat.messageCreated.${messageId}`,
      payload: {
        messageId,
        chatId: req.chatId,
        senderUserId: principal.userId,
        body,
        attachments: storedAttachments,
        participantUserIds,
      },
    });
  });

  if (!inserted) {
    throw new HandlerError('INTERNAL', 'insert returned no rows');
  }
  return { message: messageRowToProto(inserted, []) };
}

// --- ListMessages ----------------------------------------------------

type MessageCursor = { createdAt: string; messageId: string };

const DEFAULT_MESSAGE_LIMIT = 50;
const MAX_MESSAGE_LIMIT = 200;

const decodeCursor = <T>(raw: string): T => {
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    return JSON.parse(json) as T;
  } catch {
    throw new HandlerError('INVALID_ARGUMENT', 'cursor is not a valid keyset cursor');
  }
};

const encodeCursor = <T>(cursor: T): string =>
  Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');

const clampLimit = (requested: number, def: number, max: number): number => {
  if (requested <= 0) {
    return def;
  }
  if (requested > max) {
    throw new HandlerError('INVALID_ARGUMENT', `limit exceeds max of ${max}`);
  }
  return requested;
};

export async function listMessages(
  deps: HandlerDeps,
  principal: Principal,
  req: ListMessagesRequest
): Promise<ListMessagesResponse> {
  if (!req.chatId) {
    throw new HandlerError('INVALID_ARGUMENT', 'chat_id is required');
  }
  if (!hasPermission(principal, CHAT_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_READ}' required`);
  }
  if (!isPlatformStaff(principal) && !(await isParticipantOrAdmin(deps, principal, req.chatId))) {
    throw new HandlerError('PERMISSION_DENIED', 'only chat participants may list messages');
  }

  const limit = clampLimit(req.limit, DEFAULT_MESSAGE_LIMIT, MAX_MESSAGE_LIMIT);
  const cursor = req.cursor ? decodeCursor<MessageCursor>(req.cursor) : null;

  // Newest-first keyset pagination: (created_at, message_id) DESC.
  // Cursor encodes the LAST item we returned; the next page picks up
  // strictly older items.
  const res = await deps.pool.query<MessageRow>(
    cursor
      ? `
        SELECT * FROM messages
        WHERE chat_id = $1
          AND deleted_at IS NULL
          AND (created_at, message_id) < ($2::timestamptz, $3::uuid)
        ORDER BY created_at DESC, message_id DESC
        LIMIT $4
        `
      : `
        SELECT * FROM messages
        WHERE chat_id = $1 AND deleted_at IS NULL
        ORDER BY created_at DESC, message_id DESC
        LIMIT $2
        `,
    cursor ? [req.chatId, cursor.createdAt, cursor.messageId, limit] : [req.chatId, limit]
  );

  const reactions = await loadMessageReactions(
    deps,
    res.rows.map(r => r.message_id)
  );
  const messages = res.rows.map(row => messageRowToProto(row, reactions.get(row.message_id) ?? []));

  let nextCursor: string | undefined;
  if (res.rows.length === limit) {
    const last = res.rows[res.rows.length - 1];
    nextCursor = encodeCursor<MessageCursor>({
      createdAt: last.created_at.toISOString(),
      messageId: last.message_id,
    });
  }

  return { messages, nextCursor };
}

// --- ListChats -------------------------------------------------------

type ChatCursor = { updatedAt: string; chatId: string };

const DEFAULT_CHAT_LIMIT = 20;
const MAX_CHAT_LIMIT = 100;

export async function listChats(
  deps: HandlerDeps,
  principal: Principal,
  req: ListChatsRequest
): Promise<ListChatsResponse> {
  if (!hasPermission(principal, CHAT_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_READ}' required`);
  }
  const limit = clampLimit(req.limit, DEFAULT_CHAT_LIMIT, MAX_CHAT_LIMIT);
  const cursor = req.cursor ? decodeCursor<ChatCursor>(req.cursor) : null;
  // Staff also see their rescue's pet enquiries (the shared inbox).
  const rescueId = principal.rescueId ?? null;

  // Offset mode: the admin chats datatable passes `page` and needs a real
  // total so the shared DataTable can render "Page X of Y". Keyset cursors
  // can't cheaply produce a count, so this path issues a COUNT over the same
  // participant-scoped filter. Offset callers never send a cursor. The filter
  // is identical to the keyset path below — always self-scoped by
  // participant_id, so this never widens who can see which chats.
  if (req.page !== undefined && req.page > 0) {
    const offset = (req.page - 1) * limit;
    const pageResult = await deps.pool.query<ChatRow>(
      `
      SELECT c.*
      FROM chats c
      WHERE ${VISIBLE_CHATS_SQL}
      ORDER BY c.updated_at DESC, c.chat_id DESC
      LIMIT $3 OFFSET $4
      `,
      [principal.userId, rescueId, limit, offset]
    );
    const countResult = await deps.pool.query<{ total: string }>(
      `
      SELECT COUNT(DISTINCT c.chat_id)::text AS total
      FROM chats c
      WHERE ${VISIBLE_CHATS_SQL}
      `,
      [principal.userId, rescueId]
    );
    const chats = await Promise.all(pageResult.rows.map(row => chatRowToProto(deps, row)));
    return {
      chats: await withUnreadCounts(deps, principal.userId, chats),
      // COUNT(*) always returns exactly one row.
      total: Number.parseInt(countResult.rows[0].total, 10),
    };
  }

  // Always self-scoped by participant_id. super_admin still goes
  // through the participant filter — staff-tooling that needs to see
  // all chats should call a different RPC (not exposed today).
  const baseSql = `
    SELECT c.*
    FROM chats c
    WHERE ${VISIBLE_CHATS_SQL}
    ${cursor ? 'AND (c.updated_at, c.chat_id) < ($3::timestamptz, $4::uuid)' : ''}
    ORDER BY c.updated_at DESC, c.chat_id DESC
    LIMIT $${cursor ? 5 : 3}
  `;
  const params = cursor
    ? [principal.userId, rescueId, cursor.updatedAt, cursor.chatId, limit]
    : [principal.userId, rescueId, limit];
  const res = await deps.pool.query<ChatRow>(baseSql, params);

  // unread_only filter is a follow-on — requires aggregating reads vs
  // messages per chat. For now, return rows and let the caller filter
  // (the SPA already does this via the unread badge calculation).
  const chats = await withUnreadCounts(
    deps,
    principal.userId,
    await Promise.all(res.rows.map(row => chatRowToProto(deps, row)))
  );

  let nextCursor: string | undefined;
  if (res.rows.length === limit) {
    const last = res.rows[res.rows.length - 1];
    nextCursor = encodeCursor<ChatCursor>({
      updatedAt: last.updated_at.toISOString(),
      chatId: last.chat_id,
    });
  }

  return { chats, nextCursor };
}

// Stamps each chat with the caller's unread count, using the same rule as
// GetChatUnreadCount (messages from others with no message_reads row for the
// caller) but aggregated for the whole page in one query.
async function withUnreadCounts(deps: HandlerDeps, userId: string, chats: Chat[]): Promise<Chat[]> {
  if (chats.length === 0) {
    return chats;
  }
  const { rows } = await deps.pool.query<{ chat_id: string; count: string }>(
    `
    SELECT m.chat_id, COUNT(*)::text AS count
    FROM messages m
    LEFT JOIN message_reads r ON r.message_id = m.message_id AND r.user_id = $2
    WHERE m.chat_id = ANY($1::uuid[])
      AND m.sender_id <> $2
      AND m.deleted_at IS NULL
      AND r.read_id IS NULL
    GROUP BY m.chat_id
    `,
    [chats.map(chat => chat.chatId), userId]
  );
  const counts = new Map(rows.map(row => [row.chat_id, Number.parseInt(row.count, 10)]));
  return chats.map(chat => ({ ...chat, unreadCount: counts.get(chat.chatId) ?? 0 }));
}

// --- MarkRead --------------------------------------------------------

export async function markRead(
  deps: HandlerDeps,
  principal: Principal,
  req: MarkReadRequest
): Promise<MarkReadResponse> {
  if (!req.chatId) {
    throw new HandlerError('INVALID_ARGUMENT', 'chat_id is required');
  }
  if (!req.upToMessageId) {
    throw new HandlerError('INVALID_ARGUMENT', 'up_to_message_id is required');
  }
  if (!hasPermission(principal, CHAT_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_READ}' required`);
  }
  if (!(await isParticipantOrAdmin(deps, principal, req.chatId))) {
    throw new HandlerError('PERMISSION_DENIED', 'only chat participants may mark messages read');
  }

  // Verify the message belongs to the chat (caller bug or stale UI
  // shouldn't allow drifting reads onto an unrelated chat).
  const target = await deps.pool.query<{ ok: number }>(
    `SELECT 1 AS ok FROM messages WHERE message_id = $1 AND chat_id = $2 LIMIT 1`,
    [req.upToMessageId, req.chatId]
  );
  if (!target.rows[0]) {
    throw new HandlerError(
      'NOT_FOUND',
      `message '${req.upToMessageId}' not found in chat '${req.chatId}'`
    );
  }

  await withTransaction(deps, async ({ client, publish }) => {
    // Insert read receipts for every message in the chat created at or
    // before the target's timestamp that the user hasn't already read.
    // ON CONFLICT DO NOTHING preserves idempotency without serialising.
    // The bound is the target's created_at read in SQL, never a JS Date:
    // Postgres keeps microseconds and a Date only milliseconds, so a Date
    // bound falls just below the target and leaves it unread.
    await client.query(
      `
      INSERT INTO message_reads (read_id, message_id, user_id, read_at)
      SELECT gen_random_uuid(), m.message_id, $1, now()
      FROM messages m
      WHERE m.chat_id = $2
        AND m.deleted_at IS NULL
        AND m.created_at <= (SELECT created_at FROM messages WHERE message_id = $3)
      ON CONFLICT (message_id, user_id) DO NOTHING
      `,
      [principal.userId, req.chatId, req.upToMessageId]
    );

    // Advance the participant's last_read_at watermark to the TARGET
    // message's timestamp — not now(). now() would swallow any message that
    // arrives between the target lookup and this write (its created_at falls
    // in (target, now()] yet would read as "below the watermark"). GREATEST
    // keeps the watermark monotonic so out-of-order marks never rewind it.
    await client.query(
      `
      UPDATE chat_participants
      SET last_read_at = GREATEST(
            last_read_at,
            (SELECT created_at FROM messages WHERE message_id = $3)
          ),
          updated_at = now()
      WHERE chat_id = $1 AND participant_id = $2
      `,
      [req.chatId, principal.userId, req.upToMessageId]
    );

    const participantUserIds = await loadChatParticipantsTx(client, req.chatId);
    publish({
      type: 'chat.messageRead',
      id: `chat.messageRead.${req.chatId}.${principal.userId}.${req.upToMessageId}`,
      payload: {
        chatId: req.chatId,
        userId: principal.userId,
        upToMessageId: req.upToMessageId,
        participantUserIds,
      },
    });
  });

  return { upToMessageId: req.upToMessageId };
}

// --- React -----------------------------------------------------------

// The emoji column is varchar(32). Postgres counts code points; JS string
// length counts UTF-16 code units (>= code points), so a length <= 32 here
// can never overflow the column. Guarding in the handler turns a would-be
// DB 22001 (surfaced as INTERNAL) into a clean INVALID_ARGUMENT.
const MAX_EMOJI_LENGTH = 32;

export async function react(
  deps: HandlerDeps,
  principal: Principal,
  req: ReactRequest
): Promise<ReactResponse> {
  if (!req.messageId) {
    throw new HandlerError('INVALID_ARGUMENT', 'message_id is required');
  }
  if (!req.emoji) {
    throw new HandlerError('INVALID_ARGUMENT', 'emoji is required');
  }
  if (req.emoji.length > MAX_EMOJI_LENGTH) {
    throw new HandlerError('INVALID_ARGUMENT', `emoji exceeds ${MAX_EMOJI_LENGTH} character limit`);
  }
  if (!hasPermission(principal, CHAT_SEND)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_SEND}' required`);
  }

  // Load the message to find its chat, so we can enforce participant
  // scope (you can only react inside chats you're a member of).
  const msg = await deps.pool.query<{ chat_id: string }>(
    `SELECT chat_id FROM messages WHERE message_id = $1 AND deleted_at IS NULL LIMIT 1`,
    [req.messageId]
  );
  if (!msg.rows[0]) {
    throw new HandlerError('NOT_FOUND', `message '${req.messageId}' not found`);
  }
  const chatId = msg.rows[0].chat_id;
  if (!(await isParticipantOrAdmin(deps, principal, chatId))) {
    throw new HandlerError('PERMISSION_DENIED', 'only chat participants may react to messages');
  }
  // Adding a reaction is new content — block it on closed chats. Removing
  // a reaction stays allowed so cleanup still works on an archived thread.
  if (!req.remove) {
    await ensureChatWritable(deps, chatId);
  }

  await withTransaction(deps, async ({ client, publish }) => {
    const participantUserIds = await loadChatParticipantsTx(client, chatId);
    if (req.remove) {
      await client.query(
        `DELETE FROM message_reactions
         WHERE message_id = $1 AND user_id = $2 AND emoji = $3`,
        [req.messageId, principal.userId, req.emoji]
      );
      publish({
        type: 'chat.reactionRemoved',
        // Discriminate per action with a fresh uuid (same id scheme as
        // sendMessage's messageId): a constant id would let JetStream's 2-min
        // duplicate window drop the second half of an add→remove→re-add cycle,
        // so the WS fan-out never reaches participants.
        id: `chat.reactionRemoved.${req.messageId}.${principal.userId}.${req.emoji}.${randomUUID()}`,
        payload: {
          messageId: req.messageId,
          chatId,
          userId: principal.userId,
          emoji: req.emoji,
          participantUserIds,
        },
      });
    } else {
      // ON CONFLICT preserves idempotency — a repeated React with the
      // same (message, user, emoji) is a no-op.
      await client.query(
        `INSERT INTO message_reactions (reaction_id, message_id, user_id, emoji)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (message_id, user_id, emoji) DO NOTHING`,
        [randomUUID(), req.messageId, principal.userId, req.emoji]
      );
      publish({
        type: 'chat.reactionAdded',
        // Discriminate per action with a fresh uuid (same id scheme as
        // sendMessage's messageId): a constant id would let JetStream's 2-min
        // duplicate window drop the second half of an add→remove→re-add cycle,
        // so the WS fan-out never reaches participants.
        id: `chat.reactionAdded.${req.messageId}.${principal.userId}.${req.emoji}.${randomUUID()}`,
        payload: {
          messageId: req.messageId,
          chatId,
          userId: principal.userId,
          emoji: req.emoji,
          participantUserIds,
        },
      });
    }
  });

  // Re-fetch the message + aggregated reactions to return the canonical
  // post-mutation shape.
  const after = await deps.pool.query<MessageRow>(
    `SELECT * FROM messages WHERE message_id = $1 LIMIT 1`,
    [req.messageId]
  );
  if (!after.rows[0]) {
    throw new HandlerError('INTERNAL', 'message disappeared mid-call');
  }
  const reactions = await loadMessageReactions(deps, [req.messageId]);
  return {
    message: messageRowToProto(after.rows[0], reactions.get(req.messageId) ?? []),
  };
}

// --- SearchChats -----------------------------------------------------

const DEFAULT_SEARCH_LIMIT = 20;
const MAX_SEARCH_LIMIT = 100;
const MAX_QUERY_LEN = 100;

export async function searchChats(
  deps: HandlerDeps,
  principal: Principal,
  req: SearchChatsRequest
): Promise<SearchChatsResponse> {
  if (!req.query || req.query.trim().length === 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'query is required');
  }
  const query = req.query.trim();
  if (query.length > MAX_QUERY_LEN) {
    throw new HandlerError('INVALID_ARGUMENT', `query must be <= ${MAX_QUERY_LEN} chars`);
  }
  if (!hasPermission(principal, CHAT_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_READ}' required`);
  }

  const limit = clampLimit(req.limit, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT);
  const page = Math.max(req.page || 1, 1);
  const offset = (page - 1) * limit;

  // websearch_to_tsquery understands quoted phrases + "or" + leading "-"
  // exclusion the way users expect from a search box, without the strict
  // syntax to_tsquery requires. It returns no rows on an empty parse,
  // which is the right behaviour for a stray punctuation-only query.
  const tsQuery = 'websearch_to_tsquery($1, $2)';

  // Self-scope: a message-content match still has to be in a chat the
  // caller participates in. The `archived` filter mirrors the monolith.
  const baseWhere: string[] = [
    `c.status <> 'archived'`,
    `c.deleted_at IS NULL`,
    `p.participant_id = $3`,
    `p.deleted_at IS NULL`,
    `m.deleted_at IS NULL`,
    `m.search_vector @@ ${tsQuery}`,
  ];
  const params: unknown[] = ['english', query, principal.userId];
  let nextParam = 4;

  if (req.rescueId) {
    baseWhere.push(`c.rescue_id = $${nextParam}`);
    params.push(req.rescueId);
    nextParam += 1;
  }

  // Total distinct chat count — drives the SPA pagination ribbon.
  const countSql = `
    SELECT COUNT(DISTINCT c.chat_id)::text AS total
    FROM chats c
    JOIN chat_participants p ON p.chat_id = c.chat_id
    JOIN messages m ON m.chat_id = c.chat_id
    WHERE ${baseWhere.join(' AND ')}
  `;
  const countRes = await deps.pool.query<{ total: string }>(countSql, params);
  const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

  if (total === 0) {
    return { hits: [], page, limit, total: 0 };
  }

  // For each matching chat, surface the most recent matching message
  // (DISTINCT ON ordered by chat + created_at DESC). Sort the outer
  // result by that match's recency so the SPA gets the freshest matches
  // first, then deterministic chat_id tiebreaker.
  const hitsSql = `
    SELECT DISTINCT ON (c.chat_id)
      c.chat_id AS c_chat_id, c.application_id AS c_application_id,
      c.rescue_id AS c_rescue_id, c.pet_id AS c_pet_id,
      c.status AS c_status,
      c.created_at AS c_created_at, c.updated_at AS c_updated_at,
      m.message_id AS m_message_id, m.chat_id AS m_chat_id,
      m.sender_id AS m_sender_id, m.content AS m_content,
      m.attachments AS m_attachments,
      m.deleted_at AS m_deleted_at,
      m.created_at AS m_created_at
    FROM chats c
    JOIN chat_participants p ON p.chat_id = c.chat_id
    JOIN messages m ON m.chat_id = c.chat_id
    WHERE ${baseWhere.join(' AND ')}
    ORDER BY c.chat_id, m.created_at DESC
    LIMIT $${nextParam}
    OFFSET $${nextParam + 1}
  `;
  // Wrap the DISTINCT ON in an outer SELECT so we can order by match
  // recency without violating DISTINCT ON's ordering rule.
  const orderedSql = `
    SELECT * FROM (${hitsSql.replace(/LIMIT.*$/s, '')}) hits
    ORDER BY m_created_at DESC, c_chat_id ASC
    LIMIT $${nextParam}
    OFFSET $${nextParam + 1}
  `;
  const hitsRes = await deps.pool.query<{
    c_chat_id: string;
    c_application_id: string | null;
    c_rescue_id: string;
    c_pet_id: string | null;
    c_status: ChatRow['status'];
    c_created_at: Date;
    c_updated_at: Date;
    m_message_id: string;
    m_chat_id: string;
    m_sender_id: string;
    m_content: string;
    m_attachments: unknown;
    m_deleted_at: Date | null;
    m_created_at: Date;
  }>(orderedSql, [...params, limit, offset]);

  // Reactions: load all matching message ids in one shot.
  const messageIds = hitsRes.rows.map(r => r.m_message_id);
  const reactionMap = await loadMessageReactions(deps, messageIds);

  const hits: SearchChatHit[] = await Promise.all(
    hitsRes.rows.map(async row => {
      const chatRow: ChatRow = {
        chat_id: row.c_chat_id,
        application_id: row.c_application_id,
        rescue_id: row.c_rescue_id,
        pet_id: row.c_pet_id,
        status: row.c_status,
        created_at: row.c_created_at,
        updated_at: row.c_updated_at,
      };
      const msgRow: MessageRow = {
        message_id: row.m_message_id,
        chat_id: row.m_chat_id,
        sender_id: row.m_sender_id,
        content: row.m_content,
        attachments: row.m_attachments,
        // messages has no edited_at column (never migrated); searchChats must
        // not select it or Postgres 42703's the whole query. The read side
        // (messageRowToProto) tolerates a null here.
        edited_at: null,
        deleted_at: row.m_deleted_at,
        created_at: row.m_created_at,
      };
      return {
        chat: await chatRowToProto(deps, chatRow),
        match: messageRowToProto(msgRow, reactionMap.get(row.m_message_id) ?? []),
      };
    })
  );

  return { hits, page, limit, total };
}

// --- SearchMessages ----------------------------------------------------

// Flat counterpart to SearchChats: one row per matching message instead
// of one row per matching chat. Shares the same tsvector match, query
// validation, permission gate, and self-scoping (participant or
// super_admin) — just without SearchChats' DISTINCT-ON-per-chat grouping.
export async function searchMessages(
  deps: HandlerDeps,
  principal: Principal,
  req: SearchMessagesRequest
): Promise<SearchMessagesResponse> {
  if (!req.query || req.query.trim().length === 0) {
    throw new HandlerError('INVALID_ARGUMENT', 'query is required');
  }
  const query = req.query.trim();
  if (query.length > MAX_QUERY_LEN) {
    throw new HandlerError('INVALID_ARGUMENT', `query must be <= ${MAX_QUERY_LEN} chars`);
  }
  if (!hasPermission(principal, CHAT_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_READ}' required`);
  }

  const limit = clampLimit(req.limit, DEFAULT_SEARCH_LIMIT, MAX_SEARCH_LIMIT);
  const page = Math.max(req.page || 1, 1);
  const offset = (page - 1) * limit;

  const tsQuery = 'websearch_to_tsquery($1, $2)';

  const baseWhere: string[] = [
    `c.status <> 'archived'`,
    `c.deleted_at IS NULL`,
    `p.participant_id = $3`,
    `p.deleted_at IS NULL`,
    `m.deleted_at IS NULL`,
    `m.search_vector @@ ${tsQuery}`,
  ];
  const params: unknown[] = ['english', query, principal.userId];
  let nextParam = 4;

  if (req.chatId) {
    baseWhere.push(`m.chat_id = $${nextParam}`);
    params.push(req.chatId);
    nextParam += 1;
  }

  const countSql = `
    SELECT COUNT(*)::text AS total
    FROM messages m
    JOIN chats c ON c.chat_id = m.chat_id
    JOIN chat_participants p ON p.chat_id = m.chat_id
    WHERE ${baseWhere.join(' AND ')}
  `;
  const countRes = await deps.pool.query<{ total: string }>(countSql, params);
  const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

  if (total === 0) {
    return { hits: [], page, limit, total: 0 };
  }

  const hitsSql = `
    SELECT m.*
    FROM messages m
    JOIN chats c ON c.chat_id = m.chat_id
    JOIN chat_participants p ON p.chat_id = m.chat_id
    WHERE ${baseWhere.join(' AND ')}
    ORDER BY m.created_at DESC
    LIMIT $${nextParam}
    OFFSET $${nextParam + 1}
  `;
  const hitsRes = await deps.pool.query<MessageRow>(hitsSql, [...params, limit, offset]);

  const messageIds = hitsRes.rows.map(row => row.message_id);
  const reactionMap = await loadMessageReactions(deps, messageIds);
  const hits = hitsRes.rows.map(row =>
    messageRowToProto(row, reactionMap.get(row.message_id) ?? [])
  );

  return { hits, page, limit, total };
}

// --- GetChatUnreadCount ---------------------------------------------

export async function getChatUnreadCount(
  deps: HandlerDeps,
  principal: Principal,
  req: GetChatUnreadCountRequest
): Promise<GetChatUnreadCountResponse> {
  if (!req.chatId) {
    throw new HandlerError('INVALID_ARGUMENT', 'chat_id is required');
  }
  if (!hasPermission(principal, CHAT_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_READ}' required`);
  }
  if (!(await isParticipantOrAdmin(deps, principal, req.chatId))) {
    // Don't enumerate — same response shape as a missing chat.
    throw new HandlerError('NOT_FOUND', `chat ${req.chatId} not found`);
  }

  // "Unread for user" = messages in the chat NOT authored by the user
  // that have no matching message_reads row for the user. The LEFT
  // JOIN-NULL pattern keeps the count in SQL without loading message
  // rows into Node memory. deleted_at is filtered out — soft-deleted
  // messages don't count toward unread.
  const result = await deps.pool.query<{ count: string }>(
    `
    SELECT COUNT(*)::text AS count
    FROM messages m
    LEFT JOIN message_reads r ON r.message_id = m.message_id AND r.user_id = $2
    WHERE m.chat_id = $1
      AND m.sender_id <> $2
      AND m.deleted_at IS NULL
      AND r.read_id IS NULL
    `,
    [req.chatId, principal.userId]
  );

  return { unreadCount: Number.parseInt(result.rows[0]?.count ?? '0', 10) };
}

// --- DeleteMessage ---------------------------------------------------

export async function deleteMessage(
  deps: HandlerDeps,
  principal: Principal,
  req: DeleteMessageRequest
): Promise<DeleteMessageResponse> {
  if (!req.messageId) {
    throw new HandlerError('INVALID_ARGUMENT', 'message_id is required');
  }

  // Fetch the row to determine ownership + chat scope.
  const existing = await deps.pool.query<MessageRow>(
    `SELECT * FROM messages WHERE message_id = $1 LIMIT 1`,
    [req.messageId]
  );
  if (existing.rows.length === 0) {
    throw new HandlerError('NOT_FOUND', `message ${req.messageId} not found`);
  }
  const row = existing.rows[0];

  // The sender may always delete their own message. Moderators / admins
  // need chat.message.delete:any to delete someone else's.
  const isSender = row.sender_id === principal.userId;
  if (!isSender && !hasPermission(principal, CHAT_MESSAGE_DELETE_ANY)) {
    // Non-sender without admin perm. Use NOT_FOUND posture so we don't
    // confirm message existence to non-participants — but still allow
    // participants to learn it exists by hitting other RPCs they're
    // entitled to call.
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${CHAT_MESSAGE_DELETE_ANY}' required to delete another user's message`
    );
  }

  // Idempotent — return the already-deleted row without re-publishing.
  if (row.deleted_at) {
    const reactions = await loadMessageReactions(deps, [row.message_id]);
    return {
      message: messageRowToProto(row, reactions.get(row.message_id) ?? []),
    };
  }

  // A plain sender can only delete within a writable (active) chat — a
  // closed / locked / archived chat is immutable. Moderators with
  // delete:any bypass this so they can still remove content from a
  // closed chat.
  if (!hasPermission(principal, CHAT_MESSAGE_DELETE_ANY)) {
    await ensureChatWritable(deps, row.chat_id);
  }

  let updated: MessageRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    const result = await client.query<MessageRow>(
      `
      UPDATE messages
      SET deleted_at = now()
      WHERE message_id = $1
      RETURNING *
      `,
      [req.messageId]
    );
    updated = result.rows[0];

    const participantUserIds = await loadChatParticipantsTx(client, row.chat_id);

    publish({
      type: 'chat.messageDeleted',
      id: `chat.messageDeleted.${req.messageId}`,
      payload: {
        messageId: req.messageId,
        chatId: row.chat_id,
        deletedBy: principal.userId,
        reason: req.reason ?? null,
        participantUserIds,
      },
    });
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'delete returned no rows');
  }
  const reactions = await loadMessageReactions(deps, [updated.message_id]);
  return {
    message: messageRowToProto(updated, reactions.get(updated.message_id) ?? []),
  };
}

// --- GetChat --------------------------------------------------------

export async function getChat(
  deps: HandlerDeps,
  principal: Principal,
  req: GetChatRequest
): Promise<GetChatResponse> {
  if (!req.chatId) {
    throw new HandlerError('INVALID_ARGUMENT', 'chat_id is required');
  }
  if (!hasPermission(principal, CHAT_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_READ}' required`);
  }

  // Participant-or-admin gate first so non-participants get NOT_FOUND
  // posture without learning whether the row exists.
  if (!isPlatformStaff(principal) && !(await isParticipantOrAdmin(deps, principal, req.chatId))) {
    throw new HandlerError('NOT_FOUND', `chat ${req.chatId} not found`);
  }

  const result = await deps.pool.query<ChatRow>(
    `SELECT * FROM chats WHERE chat_id = $1 AND deleted_at IS NULL LIMIT 1`,
    [req.chatId]
  );
  if (result.rows.length === 0) {
    throw new HandlerError('NOT_FOUND', `chat ${req.chatId} not found`);
  }

  return { chat: await chatRowToProto(deps, result.rows[0]) };
}

// --- DeleteChat -----------------------------------------------------

export async function deleteChat(
  deps: HandlerDeps,
  principal: Principal,
  req: DeleteChatRequest
): Promise<DeleteChatResponse> {
  if (!req.chatId) {
    throw new HandlerError('INVALID_ARGUMENT', 'chat_id is required');
  }
  if (!hasPermission(principal, CHAT_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_READ}' required`);
  }

  // Fetch the row first — the rescue-staff privilege check below needs
  // its rescue_id.
  const existing = await deps.pool.query<ChatRow & { deleted_at: Date | null }>(
    `SELECT * FROM chats WHERE chat_id = $1 LIMIT 1`,
    [req.chatId]
  );
  if (existing.rows.length === 0) {
    throw new HandlerError('NOT_FOUND', `chat ${req.chatId} not found`);
  }
  const row = existing.rows[0];

  // ADS-923: chat-wide delete erases the thread for every participant —
  // a plain adopter participant could use it to destroy adoption-workflow
  // evidence the rescue relies on. Deleting is a staff/safety-team
  // primitive: chat.moderate:any (platform), or chats.update within this
  // chat's own rescue. A regular participant (e.g. the adopter) is denied
  // even though they can otherwise read the chat.
  if (!canManageChat(principal, row)) {
    // Non-participants still get NOT_FOUND posture so the row's
    // existence isn't enumerable; a participant who simply lacks the
    // role learns the real reason.
    if (!(await isParticipantOrAdmin(deps, principal, req.chatId))) {
      throw new HandlerError('NOT_FOUND', `chat ${req.chatId} not found`);
    }
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${CHAT_UPDATE}' for this rescue, or '${CHAT_MODERATE_ANY}', required to delete a chat`
    );
  }

  // Idempotent — already deleted.
  if (row.deleted_at) {
    return { chat: await chatRowToProto(deps, row) };
  }

  let updated: ChatRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    const result = await client.query<ChatRow>(
      `
      UPDATE chats
      SET deleted_at = now(), updated_at = now()
      WHERE chat_id = $1
      RETURNING *
      `,
      [req.chatId]
    );
    updated = result.rows[0];

    const participantUserIds = await loadChatParticipantsTx(client, req.chatId);

    publish({
      type: 'chat.deleted',
      id: `chat.deleted.${req.chatId}`,
      payload: {
        chatId: req.chatId,
        deletedBy: principal.userId,
        reason: req.reason ?? null,
        participantUserIds,
      },
    });
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'delete returned no rows');
  }
  return { chat: await chatRowToProto(deps, updated) };
}

// --- UpdateChatStatus ------------------------------------------------
//
// Lifecycle status change (active / locked / archived). Same authz as
// DeleteChat: a staff/safety primitive, never a plain participant — a
// locked or archived thread stops accepting new messages, so an adopter
// must not be able to silence a rescue's evidence trail.

export async function updateChatStatus(
  deps: HandlerDeps,
  principal: Principal,
  req: UpdateChatStatusRequest
): Promise<UpdateChatStatusResponse> {
  if (!req.chatId) {
    throw new HandlerError('INVALID_ARGUMENT', 'chat_id is required');
  }
  const nextStatus = CHAT_STATUS_FROM_PROTO[req.status];
  if (!nextStatus) {
    throw new HandlerError('INVALID_ARGUMENT', 'a valid status is required');
  }
  if (!hasPermission(principal, CHAT_READ)) {
    throw new HandlerError('PERMISSION_DENIED', `'${CHAT_READ}' required`);
  }

  const existing = await deps.pool.query<ChatRow & { deleted_at: Date | null }>(
    `SELECT * FROM chats WHERE chat_id = $1 LIMIT 1`,
    [req.chatId]
  );
  if (existing.rows.length === 0 || existing.rows[0].deleted_at) {
    throw new HandlerError('NOT_FOUND', `chat ${req.chatId} not found`);
  }
  const row = existing.rows[0];

  if (!canManageChat(principal, row)) {
    if (!(await isParticipantOrAdmin(deps, principal, req.chatId))) {
      throw new HandlerError('NOT_FOUND', `chat ${req.chatId} not found`);
    }
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${CHAT_UPDATE}' for this rescue, or '${CHAT_MODERATE_ANY}', required to change a chat status`
    );
  }

  // Idempotent — already in the requested status.
  if (row.status === nextStatus) {
    return { chat: await chatRowToProto(deps, row) };
  }

  let updated: ChatRow | undefined;
  await withTransaction(deps, async ({ client, publish }) => {
    const result = await client.query<ChatRow>(
      `UPDATE chats SET status = $2, updated_at = now() WHERE chat_id = $1 RETURNING *`,
      [req.chatId, nextStatus]
    );
    updated = result.rows[0];

    const participantUserIds = await loadChatParticipantsTx(client, req.chatId);

    publish({
      type: 'chat.statusChanged',
      id: `chat.statusChanged.${req.chatId}.${nextStatus}.${randomUUID()}`,
      payload: {
        chatId: req.chatId,
        status: nextStatus,
        changedBy: principal.userId,
        participantUserIds,
      },
    });
  });

  if (!updated) {
    throw new HandlerError('INTERNAL', 'status update returned no rows');
  }
  return { chat: await chatRowToProto(deps, updated) };
}

// --- GetChatStats ----------------------------------------------------
//
// Cross-chat aggregate counts for the admin Messages dashboard. A global
// staff view, not per-chat, so it requires chat.moderate:any (default roles:
// moderator, admin; super_admin via bypass); a plain participant is denied.
// Counts exclude soft-deleted chats and messages.

export async function getChatStats(
  deps: HandlerDeps,
  principal: Principal,
  _req: GetChatStatsRequest
): Promise<GetChatStatsResponse> {
  if (!isPlatformStaff(principal)) {
    throw new HandlerError(
      'PERMISSION_DENIED',
      `'${CHAT_READ}' and '${CHAT_MODERATE_ANY}' required`
    );
  }

  const { rows } = await deps.pool.query<{
    total_chats: string;
    active_chats: string;
    total_messages: string;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM chats WHERE deleted_at IS NULL) AS total_chats,
       (SELECT COUNT(*) FROM chats WHERE deleted_at IS NULL AND status = 'active') AS active_chats,
       (SELECT COUNT(*) FROM messages WHERE deleted_at IS NULL) AS total_messages`
  );

  // COUNT(*) comes back as a bigint string from pg; Number() is safe here —
  // chat/message counts won't approach 2^53.
  const totalChats = Number(rows[0].total_chats);
  const totalMessages = Number(rows[0].total_messages);
  const activeChats = Number(rows[0].active_chats);
  const averageMessagesPerChat = totalChats > 0 ? totalMessages / totalChats : 0;

  return { totalChats, totalMessages, activeChats, averageMessagesPerChat };
}

// --- AdminListChats --------------------------------------------------
//
// Every chat on the platform, for the admin Messages page. ListChats is
// always participant-scoped, so staff who take part in no chat saw an empty
// list; this is the separate privileged read. Unread counts are left at 0 —
// they are per-participant and the caller is not one.

export async function adminListChats(
  deps: HandlerDeps,
  principal: Principal,
  req: AdminListChatsRequest
): Promise<AdminListChatsResponse> {
  if (!isPlatformStaff(principal)) {
    throw new HandlerError('PERMISSION_DENIED', 'a moderator/admin/super_admin role is required');
  }
  const query = req.query?.trim() ?? '';
  if (query.length > MAX_QUERY_LEN) {
    throw new HandlerError('INVALID_ARGUMENT', `query must be <= ${MAX_QUERY_LEN} chars`);
  }
  const limit = clampLimit(req.limit, DEFAULT_CHAT_LIMIT, MAX_CHAT_LIMIT);
  const page = Math.max(req.page || 1, 1);
  const status = req.status === undefined ? undefined : CHAT_STATUS_FROM_PROTO[req.status];

  const filters = [
    ...(status ? [{ sql: 'c.status = $?', value: status }] : []),
    ...(query
      ? [
          {
            sql: `EXISTS (
              SELECT 1 FROM messages m
              WHERE m.chat_id = c.chat_id AND m.deleted_at IS NULL
                AND m.search_vector @@ websearch_to_tsquery('english', $?)
            )`,
            value: query,
          },
        ]
      : []),
  ];
  const params = filters.map(f => f.value);
  const where = [
    'c.deleted_at IS NULL',
    ...filters.map((f, i) => f.sql.replace('$?', `$${i + 1}`)),
  ].join(' AND ');

  const pageResult = await deps.pool.query<ChatRow>(
    `SELECT c.* FROM chats c
     WHERE ${where}
     ORDER BY c.updated_at DESC, c.chat_id DESC
     LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, (page - 1) * limit]
  );
  const countResult = await deps.pool.query<{ total: string }>(
    `SELECT COUNT(*)::text AS total FROM chats c WHERE ${where}`,
    params
  );

  return {
    chats: await Promise.all(pageResult.rows.map(row => chatRowToProto(deps, row))),
    page,
    limit,
    total: Number.parseInt(countResult.rows[0]?.total ?? '0', 10),
  };
}
