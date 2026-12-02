import { z } from 'zod';

import {
  ADMIN_USERS_DEACTIVATE,
  ADMIN_USERS_READ,
  CHAT_CREATE,
  CHAT_UPDATE,
  CHAT_VIEW,
  MESSAGES_SEND,
  PETS_VIEW,
  type Permission,
} from '@adopt-dont-shop/lib.types';

import { createDemoAdopter } from './demo-accounts.js';
import { pickPet, withCleanup } from './demo-application.js';
import { DEMO_EMAIL_PATTERN, objectAt, str } from './demo-rescue.js';
import { OpsError } from './errors.js';
import type { CallDownstream, JsonObject } from './registry.js';

// `pnpm ops demo create-conversation` / `delete-conversation`: a demo adopter
// and a chat between them and a rescue, for testing the chat screens in dev
// and staging. The chat is a pet enquiry (the only chat that needs no
// application): the adopter opens it and posts as themselves, and the rescue's
// side is posted as staff scoped to the rescue, which the chat service treats
// as the rescue's shared inbox. Nothing rolls back across services: a failure
// names what was already created.

const DEFAULT_MESSAGE_COUNT = 4;
const MAX_MESSAGE_COUNT = 10;

const ADOPTER_LINES = [
  '[Demo] Hello, is this pet still available?',
  '[Demo] Great news. Could we arrange a visit this week?',
  '[Demo] Saturday morning works well for me.',
  '[Demo] Thank you, see you then.',
  '[Demo] Is there anything I should bring with me?',
] as const;

const RESCUE_LINES = [
  '[Demo] Hi, yes, this pet is still looking for a home.',
  '[Demo] Of course, we have space on a few days.',
  '[Demo] Saturday at 10am is free, we will book you in.',
  '[Demo] Lovely, we look forward to meeting you.',
  '[Demo] Just a form of ID and any questions you have.',
] as const;

const CreateRequestSchema = z.object({
  rescueId: z.uuid(),
  messageCount: z.number().int().min(1).max(MAX_MESSAGE_COUNT).optional(),
});

const DeleteRequestSchema = z.object({ conversationId: z.uuid(), rescueId: z.uuid() });

const parseRequest = <T>(schema: z.ZodType<T>, request: JsonObject): T => {
  const parsed = schema.safeParse(request);
  if (!parsed.success) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Invalid request: ${parsed.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      `rescueId and conversationId are UUIDs; messageCount is 1 to ${MAX_MESSAGE_COUNT}.`
    );
  }
  return parsed.data;
};

export const validateCreateConversationRequest = (request: JsonObject): void => {
  parseRequest(CreateRequestSchema, request);
};

export const validateDeleteConversationRequest = (request: JsonObject): void => {
  parseRequest(DeleteRequestSchema, request);
};

// Message `index` of the thread: the adopter speaks first, then they alternate.
const messageAt = (index: number): { fromAdopter: boolean; body: string } => {
  const fromAdopter = index % 2 === 0;
  const lines = fromAdopter ? ADOPTER_LINES : RESCUE_LINES;
  return { fromAdopter, body: lines[Math.floor(index / 2) % lines.length] ?? lines[0] };
};

export const createDemoConversation = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const input = parseRequest(CreateRequestSchema, request);
  const { rescueId } = input;
  const messageCount = input.messageCount ?? DEFAULT_MESSAGE_COUNT;

  // Read-only work first, so a rescue with no pet creates nothing.
  const petId = await pickPet(call, rescueId, undefined);

  const adopter = await createDemoAdopter(call);
  const deactivate = `Already created: adopter user ${adopter.userId}. Remove it with \`pnpm ops demo delete-adopter ${adopter.userId}\`.`;
  const asAdopter = (permissions: readonly Permission[]) => ({
    permissions,
    actingUserId: adopter.userId,
  });

  // The enquiry asks the pets service about the pet as the adopter, so the
  // adopter needs the permission to read pets as well.
  const opened = await withCleanup(deactivate, () =>
    call('chat.OpenPetEnquiry', { petId }, asAdopter([CHAT_CREATE, PETS_VIEW]))
  );
  const conversationId = str(objectAt(opened, 'chat').chatId);
  if (conversationId === undefined) {
    throw new OpsError('INTERNAL', 'chat.OpenPetEnquiry returned no chat id', deactivate);
  }

  const created = `Already created: adopter user ${adopter.userId} and conversation ${conversationId}. Remove them with \`pnpm ops demo delete-conversation ${conversationId} --rescue-id ${rescueId}\`.`;
  await Array.from({ length: messageCount }, (_, index) => messageAt(index)).reduce<Promise<void>>(
    async (prev, message) => {
      await prev;
      await withCleanup(created, () =>
        call(
          'chat.SendMessage',
          { chatId: conversationId, body: message.body },
          message.fromAdopter
            ? asAdopter([MESSAGES_SEND])
            : { permissions: [MESSAGES_SEND], rescueId }
        )
      );
    },
    Promise.resolve()
  );

  return {
    conversationId,
    adopterUserId: adopter.userId,
    adopterEmail: adopter.email,
    adopterPassword: adopter.password,
    petId,
    messageCount,
    nextSteps: `Sign in to the client app as the adopter to see the conversation, or open it in the rescue app as that rescue's staff. Remove it later with \`pnpm ops demo delete-conversation ${conversationId} --rescue-id ${rescueId}\`.`,
  };
};

export const deleteDemoConversation = async (
  request: JsonObject,
  call: CallDownstream
): Promise<JsonObject> => {
  const { conversationId, rescueId } = parseRequest(DeleteRequestSchema, request);

  const chat = objectAt(
    await call('chat.GetChat', { chatId: conversationId }, { permissions: [CHAT_VIEW], rescueId }),
    'chat'
  );
  const participants = Array.isArray(chat.participantUserIds)
    ? chat.participantUserIds.filter((id): id is string => typeof id === 'string')
    : [];
  const [adopterId] = participants;
  // create-conversation makes a pet enquiry with the adopter as its only
  // participant; any other shape of chat was not made by it.
  if (
    adopterId === undefined ||
    participants.length !== 1 ||
    str(chat.rescueId) !== rescueId ||
    str(chat.applicationId) !== undefined
  ) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Conversation ${conversationId} is not a demo conversation of rescue ${rescueId}`,
      'delete-conversation only removes chats made by `pnpm ops demo create-conversation`; pass the rescue it was made for (--rescue-id).'
    );
  }

  const adopter = objectAt(
    await call('auth.AdminGetUser', { userId: adopterId }, { permissions: [ADMIN_USERS_READ] }),
    'user'
  );
  if (!DEMO_EMAIL_PATTERN.test(str(adopter.email) ?? '')) {
    throw new OpsError(
      'INVALID_ARGUMENT',
      `Conversation ${conversationId} is not a demo conversation`,
      'delete-conversation only removes chats made by `pnpm ops demo create-conversation`.'
    );
  }

  await call(
    'chat.DeleteChat',
    { chatId: conversationId, reason: 'Demo conversation removed' },
    { permissions: [CHAT_VIEW, CHAT_UPDATE], rescueId }
  );
  await call(
    'auth.DeactivateUser',
    { userId: adopterId, reason: 'Demo conversation removed' },
    { permissions: [ADMIN_USERS_DEACTIVATE] }
  );

  return { conversationId, action: 'deleted', deactivatedUserIds: [adopterId] };
};
