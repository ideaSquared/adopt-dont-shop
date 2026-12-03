import { describe, expect, it } from 'vitest';

import { AuthV1, ChatV1, PetsV1 } from '@adopt-dont-shop/proto';
import {
  ErrorResponseSchema,
  InvokeResponseSchema,
  type InvokeResponse,
} from '@adopt-dont-shop/ops-contract';

import type { GrpcCall } from './proto-methods.js';
import { makeHarness, type HarnessOptions, type RecordedGrpcCall } from './test-support.js';

const RESCUE_ID = '44444444-4444-4444-8444-444444444444';
const PET_ID = '66666666-6666-4666-8666-666666666666';
const ADOPTER_ID = '77777777-7777-4777-8777-777777777777';
const CHAT_ID = '99999999-9999-4999-8999-999999999999';
const DEMO_EMAIL = 'demo-abcdef1234@example.com';

const bodyOf = (res: { json: () => unknown }): InvokeResponse =>
  InvokeResponseSchema.parse(res.json());
const errorOf = (res: { json: () => unknown }) => ErrorResponseSchema.parse(res.json()).error;

const setup = async (opts: HarnessOptions = {}) => {
  const h = makeHarness(opts);
  const session = await h.loginLocal();
  const invoke = (payload: Record<string, unknown>) => h.post(session.token, '/v1/invoke', payload);
  const previewThenExecute = async (rpc: string, request: Record<string, unknown>) => {
    const plan = bodyOf(await invoke({ rpc, request }));
    const planId = plan.kind === 'plan' ? plan.planId : '';
    return invoke({ rpc, request, mode: 'execute', planId });
  };
  return { ...h, session, invoke, previewThenExecute };
};
type Harness = Awaited<ReturnType<typeof setup>>;

const jsonOf = (call: { request: unknown }): Record<string, unknown> =>
  JSON.parse(JSON.stringify(call.request)) as Record<string, unknown>;
const callsTo = (h: Harness, rpc: string) => h.grpc.calls.filter(c => c.rpc === rpc);
const requestOf = (h: Harness, rpc: string) =>
  JSON.parse(JSON.stringify(callsTo(h, rpc)[0]?.request ?? null)) as Record<string, unknown>;
const headersOf = (call: RecordedGrpcCall | undefined) => call?.headers ?? {};
const rpcsOf = (h: Harness) => h.grpc.calls.map(c => c.rpc);

const createScript =
  (override: Record<string, (call: GrpcCall) => unknown> = {}) =>
  (call: GrpcCall): unknown => {
    const custom = override[call.method.rpc];
    if (custom) {
      return custom(call);
    }
    switch (call.method.rpc) {
      case 'pets.List':
        return PetsV1.ListPetsResponse.fromPartial({ pets: [{ petId: PET_ID }] });
      case 'auth.Register':
        return AuthV1.RegisterResponse.fromPartial({});
      case 'auth.SearchUsers':
        return AuthV1.SearchUsersResponse.fromPartial({
          users: [{ userId: ADOPTER_ID, email: String(jsonOf(call).search) }],
        });
      case 'auth.AdminGetUser':
        return AuthV1.AdminGetUserResponse.fromPartial({
          user: {
            userId: ADOPTER_ID,
            email: DEMO_EMAIL,
            userType: AuthV1.UserRole.USER_ROLE_ADOPTER,
          },
        });
      case 'auth.AdminUpdateUser':
        return AuthV1.AdminUpdateUserResponse.fromPartial({ user: { userId: ADOPTER_ID } });
      case 'chat.OpenPetEnquiry':
        return ChatV1.OpenChatResponse.fromPartial({ chat: { chatId: CHAT_ID }, created: true });
      case 'chat.SendMessage':
        return ChatV1.SendMessageResponse.fromPartial({ message: { messageId: 'm' } });
      default:
        throw new Error(`unexpected ${call.method.rpc}`);
    }
  };

const boom = () => {
  throw Object.assign(new Error('boom'), { code: 13, details: 'boom' });
};

describe('demo create-conversation', () => {
  it('is listed in the dev and staging catalogs but not in prod', async () => {
    const commandsIn = async (env: 'dev' | 'staging' | 'prod') => {
      const h = await setup({ env });
      const res = await h.inject({
        method: 'GET',
        url: '/v1/catalog',
        headers: { authorization: `Bearer ${h.session.token}` },
      });
      const demo = res
        .json<{ services: { name: string; methods: { command: string }[] }[] }>()
        .services.find(s => s.name === 'demo');
      return demo?.methods.map(m => m.command) ?? [];
    };
    const both = ['create-conversation', 'delete-conversation'];
    expect(await commandsIn('dev')).toEqual(expect.arrayContaining(both));
    expect(await commandsIn('staging')).toEqual(expect.arrayContaining(both));
    expect(await commandsIn('prod')).toEqual([]);
  });

  it('previews as a plan without calling any service', async () => {
    const h = await setup({ grpc: createScript() });
    const plan = bodyOf(
      await h.invoke({ rpc: 'demo.CreateConversation', request: { rescueId: RESCUE_ID } })
    );
    expect(plan).toMatchObject({ kind: 'plan', dryRun: 'preview-only', response: null });
    expect(h.grpc.calls).toHaveLength(0);
  });

  it.each([
    ['a missing rescue id', {}],
    ['a rescue id that is not a UUID', { rescueId: 'nope' }],
    ['zero messages', { rescueId: RESCUE_ID, messageCount: 0 }],
    ['more than 10 messages', { rescueId: RESCUE_ID, messageCount: 11 }],
  ])('rejects %s before planning', async (_name, request) => {
    const h = await setup({ grpc: createScript() });
    const res = await h.invoke({ rpc: 'demo.CreateConversation', request });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(h.store.plans.size).toBe(0);
  });

  it('opens an enquiry about the rescue pet as the adopter and posts four alternating messages', async () => {
    const h = await setup({ env: 'staging', grpc: createScript() });
    const body = bodyOf(
      await h.previewThenExecute('demo.CreateConversation', { rescueId: RESCUE_ID })
    );
    expect(body.kind).toBe('result');
    const result = (body.kind === 'result' ? body.response : {}) as Record<string, unknown>;

    expect(rpcsOf(h)).toEqual([
      'pets.List',
      'auth.Register',
      'auth.SearchUsers',
      'auth.AdminUpdateUser',
      'auth.AdminGetUser',
      'chat.OpenPetEnquiry',
      ...Array<string>(4).fill('chat.SendMessage'),
    ]);
    expect(requestOf(h, 'pets.List')).toMatchObject({
      rescueIdFilter: RESCUE_ID,
      statusFilter: PetsV1.PetStatus.PET_STATUS_AVAILABLE,
    });
    expect(requestOf(h, 'chat.OpenPetEnquiry')).toEqual({ petId: PET_ID });

    const registered = requestOf(h, 'auth.Register');
    expect(result).toMatchObject({
      conversationId: CHAT_ID,
      adopterUserId: ADOPTER_ID,
      adopterEmail: registered.email,
      adopterPassword: registered.password,
      petId: PET_ID,
      messageCount: 4,
    });
    expect(String(result.nextSteps)).toContain(
      `pnpm ops demo delete-conversation ${CHAT_ID} --rescue-id ${RESCUE_ID}`
    );
    expect(body.hidden).toEqual([]);

    // The password exists only in the execute result.
    const persisted = JSON.stringify({
      log: h.store.accessLog,
      events: h.store.events,
      plans: [...h.store.plans.values()],
    });
    expect(persisted).not.toContain(String(registered.password));
  });

  it('sends the adopter messages as the adopter and the rescue messages as scoped staff', async () => {
    const h = await setup({ grpc: createScript() });
    await h.previewThenExecute('demo.CreateConversation', { rescueId: RESCUE_ID });

    const open = callsTo(h, 'chat.OpenPetEnquiry')[0];
    expect(headersOf(open)['x-user-id']).toBe(ADOPTER_ID);
    expect(headersOf(open)['x-user-permissions']).toBe('chats.create,pets.read');
    expect(headersOf(open)['x-rescue-id']).toBeUndefined();

    const sends = callsTo(h, 'chat.SendMessage');
    sends.forEach((call, index) => {
      expect(jsonOf(call).chatId).toBe(CHAT_ID);
      expect(String(jsonOf(call).body)).toMatch(/^\[Demo\]/);
      expect(headersOf(call)['x-user-permissions']).toBe('messages.create');
      const fromAdopter = index % 2 === 0;
      expect(headersOf(call)['x-user-id'] === ADOPTER_ID).toBe(fromAdopter);
      expect(headersOf(call)['x-rescue-id']).toBe(fromAdopter ? undefined : RESCUE_ID);
    });
    expect(new Set(sends.map(c => jsonOf(c).body)).size).toBe(sends.length);
  });

  it('posts the number of messages asked for', async () => {
    const h = await setup({ grpc: createScript() });
    const body = bodyOf(
      await h.previewThenExecute('demo.CreateConversation', {
        rescueId: RESCUE_ID,
        messageCount: 7,
      })
    );
    expect(callsTo(h, 'chat.SendMessage')).toHaveLength(7);
    expect(body.kind === 'result' && body.response).toMatchObject({ messageCount: 7 });
  });

  it('creates nothing when the rescue has no available pet', async () => {
    const h = await setup({
      grpc: createScript({ 'pets.List': () => PetsV1.ListPetsResponse.fromPartial({}) }),
    });
    const res = await h.previewThenExecute('demo.CreateConversation', { rescueId: RESCUE_ID });
    expect(errorOf(res).message).toContain('no available pet');
    expect(rpcsOf(h)).toEqual(['pets.List']);
  });

  it('points at removing the adopter when the chat cannot be opened', async () => {
    const h = await setup({ grpc: createScript({ 'chat.OpenPetEnquiry': boom }) });
    const res = await h.previewThenExecute('demo.CreateConversation', { rescueId: RESCUE_ID });
    expect(errorOf(res).hint).toContain(`pnpm ops demo delete-adopter ${ADOPTER_ID}`);
    expect(rpcsOf(h)).not.toContain('chat.SendMessage');
  });

  it('names the conversation to remove when a message fails', async () => {
    const h = await setup({ grpc: createScript({ 'chat.SendMessage': boom }) });
    const res = await h.previewThenExecute('demo.CreateConversation', { rescueId: RESCUE_ID });
    expect(errorOf(res).hint).toContain(
      `pnpm ops demo delete-conversation ${CHAT_ID} --rescue-id ${RESCUE_ID}`
    );
  });

  it('refuses to act as an account that is not a generated demo adopter', async () => {
    const h = await setup({
      grpc: createScript({
        'auth.AdminGetUser': () =>
          AuthV1.AdminGetUserResponse.fromPartial({
            user: {
              userId: ADOPTER_ID,
              email: 'jo@realrescue.org',
              userType: AuthV1.UserRole.USER_ROLE_ADOPTER,
            },
          }),
      }),
    });
    const res = await h.previewThenExecute('demo.CreateConversation', { rescueId: RESCUE_ID });
    expect(errorOf(res).message).toContain('not a generated demo adopter');
    expect(rpcsOf(h)).not.toContain('chat.OpenPetEnquiry');
  });
});

describe('demo delete-conversation', () => {
  const deleteScript =
    (
      options: {
        email?: string;
        rescueId?: string;
        applicationId?: string;
        participants?: string[];
      } = {}
    ) =>
    (call: GrpcCall): unknown => {
      switch (call.method.rpc) {
        case 'chat.GetChat':
          return ChatV1.GetChatResponse.fromPartial({
            chat: {
              chatId: CHAT_ID,
              rescueId: options.rescueId ?? RESCUE_ID,
              petId: PET_ID,
              applicationId: options.applicationId ?? '',
              participantUserIds: options.participants ?? [ADOPTER_ID],
            },
          });
        case 'auth.AdminGetUser':
          return AuthV1.AdminGetUserResponse.fromPartial({
            user: { userId: ADOPTER_ID, email: options.email ?? DEMO_EMAIL },
          });
        case 'chat.DeleteChat':
          return ChatV1.DeleteChatResponse.fromPartial({});
        case 'auth.DeactivateUser':
          return AuthV1.DeactivateUserResponse.fromPartial({});
        default:
          throw new Error(`unexpected ${call.method.rpc}`);
      }
    };
  const request = { conversationId: CHAT_ID, rescueId: RESCUE_ID };

  it('deletes the chat as rescue staff and deactivates the demo adopter', async () => {
    const h = await setup({ grpc: deleteScript() });
    const body = bodyOf(await h.previewThenExecute('demo.DeleteConversation', request));
    expect(body.kind === 'result' && body.response).toEqual({
      conversationId: CHAT_ID,
      action: 'deleted',
      deactivatedUserIds: [ADOPTER_ID],
    });
    expect(rpcsOf(h)).toEqual([
      'chat.GetChat',
      'auth.AdminGetUser',
      'chat.DeleteChat',
      'auth.DeactivateUser',
    ]);
    expect(headersOf(callsTo(h, 'chat.GetChat')[0])['x-user-permissions']).toBe('chats.read');
    expect(headersOf(callsTo(h, 'chat.GetChat')[0])['x-rescue-id']).toBe(RESCUE_ID);
    expect(headersOf(callsTo(h, 'chat.DeleteChat')[0])['x-user-permissions']).toBe(
      'chats.read,chats.update'
    );
    expect(headersOf(callsTo(h, 'chat.DeleteChat')[0])['x-rescue-id']).toBe(RESCUE_ID);
    expect(requestOf(h, 'chat.DeleteChat')).toMatchObject({ chatId: CHAT_ID });
    expect(requestOf(h, 'auth.DeactivateUser')).toMatchObject({ userId: ADOPTER_ID });
  });

  it('refuses a chat whose adopter is not a demo account and changes nothing', async () => {
    const h = await setup({ grpc: deleteScript({ email: 'jo@realrescue.org' }) });
    const res = await h.previewThenExecute('demo.DeleteConversation', request);
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('not a demo conversation');
    expect(rpcsOf(h)).toEqual(['chat.GetChat', 'auth.AdminGetUser']);
  });

  it.each([
    ['belongs to a different rescue', { rescueId: '55555555-5555-4555-8555-555555555555' }],
    ['is anchored to an application', { applicationId: '88888888-8888-4888-8888-888888888888' }],
    ['has more than one participant', { participants: [ADOPTER_ID, CHAT_ID] }],
  ])('refuses a chat that %s', async (_name, options) => {
    const h = await setup({ grpc: deleteScript(options) });
    const res = await h.previewThenExecute('demo.DeleteConversation', request);
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(rpcsOf(h)).toEqual(['chat.GetChat']);
  });

  it('rejects ids that are not UUIDs before planning', async () => {
    const h = await setup({ grpc: deleteScript() });
    const res = await h.invoke({
      rpc: 'demo.DeleteConversation',
      request: { conversationId: 'x', rescueId: RESCUE_ID },
    });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(h.store.plans.size).toBe(0);
  });
});
