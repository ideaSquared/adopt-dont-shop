import { describe, expect, it } from 'vitest';

import { AuthV1, PetsV1, RescueV1 } from '@adopt-dont-shop/proto';
import {
  ErrorResponseSchema,
  InvokeResponseSchema,
  type InvokeResponse,
} from '@adopt-dont-shop/ops-contract';

import type { GrpcCall } from './proto-methods.js';
import { makeHarness, type HarnessOptions } from './test-support.js';

const RESCUE_ID = '44444444-4444-4444-8444-444444444444';
const OWNER_ID = '33333333-3333-4333-8333-333333333333';
const ADOPTER_ID = '66666666-6666-4666-8666-666666666666';
const ADMIN_ID = '77777777-7777-4777-8777-777777777777';
const MODERATOR_ID = '88888888-8888-4888-8888-888888888888';
// The order create-kit signs accounts up in.
const SIGN_UP_IDS = [ADOPTER_ID, ADMIN_ID, MODERATOR_ID];
const DEMO_EMAIL = /^demo-[a-z0-9]{10}@example\.com$/;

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

const requestOf = (call: { readonly request: unknown } | undefined) =>
  JSON.parse(JSON.stringify(call?.request ?? null)) as Record<string, unknown>;

// Downstream behaviour for a successful create. Auth remembers each sign-up so
// lookups by email or id answer as the real service would.
const createScript = (override: Record<string, (call: GrpcCall) => unknown> = {}) => {
  const emails = new Map<string, string>();
  return (call: GrpcCall): unknown => {
    const custom = override[call.method.rpc];
    if (custom) {
      return custom(call);
    }
    const request = requestOf(call);
    switch (call.method.rpc) {
      case 'auth.RegisterRescueOwner':
        return AuthV1.RegisterRescueOwnerResponse.fromPartial({ user: { userId: OWNER_ID } });
      case 'auth.Register':
        emails.set(SIGN_UP_IDS[emails.size], String(request.email));
        return AuthV1.RegisterResponse.fromPartial({});
      case 'auth.SearchUsers':
        return AuthV1.SearchUsersResponse.fromPartial({
          users: [...emails].map(([userId, email]) => ({ userId, email })),
        });
      case 'auth.AdminGetUser':
        return AuthV1.AdminGetUserResponse.fromPartial({
          user: { userId: String(request.userId), email: emails.get(String(request.userId)) },
        });
      case 'auth.AdminUpdateUser':
        return AuthV1.AdminUpdateUserResponse.fromPartial({});
      case 'rescue.RegisterRescue':
        return RescueV1.RegisterRescueResponse.fromPartial({ rescue: { rescueId: RESCUE_ID } });
      case 'rescue.Verify':
        return RescueV1.VerifyRescueResponse.fromPartial({ rescue: { rescueId: RESCUE_ID } });
      case 'pets.Create':
        return PetsV1.CreatePetResponse.fromPartial({ pet: { petId: 'pet-1' } });
      default:
        throw new Error(`unexpected ${call.method.rpc}`);
    }
  };
};

const DELETE_COMMAND = `pnpm ops demo delete-kit ${RESCUE_ID} --user-ids ${ADOPTER_ID},${ADMIN_ID},${MODERATOR_ID}`;

describe('demo create-kit', () => {
  it('is refused in prod before anything runs', async () => {
    const h = await setup({ env: 'prod', grpc: createScript() });
    const res = await h.invoke({ rpc: 'demo.CreateKit', request: {} });
    expect(errorOf(res).code).toBe('NOT_ENABLED');
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('previews as a plan without calling any service', async () => {
    const h = await setup({ grpc: createScript() });
    const plan = bodyOf(await h.invoke({ rpc: 'demo.CreateKit', request: {} }));
    expect(plan).toMatchObject({ kind: 'plan', dryRun: 'preview-only', response: null });
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('creates a login for every app and shows each one once', async () => {
    const h = await setup({ env: 'staging', grpc: createScript() });
    const body = bodyOf(await h.previewThenExecute('demo.CreateKit', {}));
    expect(body.kind).toBe('result');
    const result = (body.kind === 'result' ? body.response : {}) as Record<string, unknown>;

    expect(result).toMatchObject({
      rescueId: RESCUE_ID,
      rescueOwnerUserId: OWNER_ID,
      adopterUserId: ADOPTER_ID,
      adminUserId: ADMIN_ID,
      moderatorUserId: MODERATOR_ID,
    });
    const logins = ['adopter', 'rescueOwner', 'admin', 'moderator'].map(role => ({
      email: String(result[`${role}Email`]),
      password: String(result[`${role}Password`]),
    }));
    logins.forEach(login => {
      expect(login.email).toMatch(DEMO_EMAIL);
      expect(login.password.length).toBeGreaterThanOrEqual(8);
    });
    expect(new Set(logins.map(l => l.email)).size).toBe(4);
    expect(body.hidden).toEqual([]);
    expect(String(result.nextSteps)).toContain(DELETE_COMMAND);

    const persisted = JSON.stringify({
      log: h.store.accessLog,
      events: h.store.events,
      plans: [...h.store.plans.values()],
    });
    logins.forEach(login => expect(persisted).not.toContain(login.password));
  });

  it('makes the admin and the moderator with the matching role', async () => {
    const h = await setup({ grpc: createScript() });
    await h.previewThenExecute('demo.CreateKit', {});
    const promotions = h.grpc.calls
      .filter(c => c.rpc === 'auth.AdminUpdateUser')
      .map(requestOf)
      .filter(r => r.userType !== AuthV1.UserRole.USER_ROLE_UNSPECIFIED)
      .map(r => [r.userId, r.userType]);
    expect(promotions).toEqual([
      [ADMIN_ID, AuthV1.UserRole.USER_ROLE_ADMIN],
      [MODERATOR_ID, AuthV1.UserRole.USER_ROLE_MODERATOR],
    ]);
  });

  it('acts as a super admin only to promote, and only over a demo account', async () => {
    const h = await setup({ grpc: createScript() });
    await h.previewThenExecute('demo.CreateKit', {});
    const elevated = h.grpc.calls.filter(c => c.headers['x-user-roles'] !== '');
    expect(elevated.map(c => [c.rpc, c.headers['x-user-roles']])).toEqual([
      ['auth.AdminUpdateUser', 'super_admin'],
      ['auth.AdminUpdateUser', 'super_admin'],
    ]);
    expect(elevated.map(c => c.headers['x-user-permissions'])).toEqual([
      'admin.users.update',
      'admin.users.update',
    ]);
    expect(elevated.map(c => requestOf(c).userId)).toEqual([ADMIN_ID, MODERATOR_ID]);
  });

  it('refuses to act as a super admin over an account that is not a demo account', async () => {
    const h = await setup({
      grpc: createScript({
        'auth.AdminGetUser': () =>
          AuthV1.AdminGetUserResponse.fromPartial({
            user: { userId: ADMIN_ID, email: 'jo@realperson.org' },
          }),
      }),
    });
    const res = await h.previewThenExecute('demo.CreateKit', {});
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('not a generated demo account');
    expect(h.grpc.calls.filter(c => c.headers['x-user-roles'] !== '')).toEqual([]);
  });

  it('names what it already created and how to remove it when a later step fails', async () => {
    const signUps = { count: 0 };
    const script = createScript();
    const h = await setup({
      grpc: call => {
        if (call.method.rpc === 'auth.Register' && ++signUps.count === 3) {
          throw Object.assign(new Error('boom'), { code: 13, details: 'boom' });
        }
        return script(call);
      },
    });
    const error = errorOf(await h.previewThenExecute('demo.CreateKit', {}));
    expect(error.hint).toContain(
      `pnpm ops demo delete-kit ${RESCUE_ID} --user-ids ${ADOPTER_ID},${ADMIN_ID}`
    );
  });
});

describe('demo delete-kit', () => {
  const USER_IDS = [ADOPTER_ID, ADMIN_ID, MODERATOR_ID];

  const deleteScript =
    (emailOf: (userId: string) => string = () => 'demo-abcdef1234@example.com') =>
    (call: GrpcCall): unknown => {
      switch (call.method.rpc) {
        case 'auth.AdminGetUser': {
          const userId = String(requestOf(call).userId);
          return AuthV1.AdminGetUserResponse.fromPartial({
            user: { userId, email: emailOf(userId) },
          });
        }
        case 'auth.DeactivateUser':
          return AuthV1.DeactivateUserResponse.fromPartial({});
        case 'rescue.ListStaffMembers':
          return RescueV1.ListStaffMembersResponse.fromPartial({
            staffMembers: [{ userId: OWNER_ID }],
          });
        case 'pets.List':
          return PetsV1.ListPetsResponse.fromPartial({ pets: [{ petId: 'pet-1' }] });
        case 'pets.Delete':
          return PetsV1.DeletePetResponse.fromPartial({});
        case 'rescue.Delete':
          return RescueV1.DeleteRescueResponse.fromPartial({});
        default:
          throw new Error(`unexpected ${call.method.rpc}`);
      }
    };

  it('previews without calling any service and rejects a non-UUID id', async () => {
    const h = await setup({ grpc: deleteScript() });
    const plan = bodyOf(
      await h.invoke({ rpc: 'demo.DeleteKit', request: { rescueId: RESCUE_ID, userIds: USER_IDS } })
    );
    expect(plan).toMatchObject({ kind: 'plan', response: null });
    expect(h.grpc.calls).toHaveLength(0);
    const bad = await h.invoke({
      rpc: 'demo.DeleteKit',
      request: { rescueId: RESCUE_ID, userIds: ['nope'] },
    });
    expect(errorOf(bad).code).toBe('INVALID_ARGUMENT');
  });

  it('deactivates every listed account, admins included, and removes the rescue', async () => {
    const h = await setup({ env: 'staging', grpc: deleteScript() });
    const body = bodyOf(
      await h.previewThenExecute('demo.DeleteKit', { rescueId: RESCUE_ID, userIds: USER_IDS })
    );
    expect(body.kind === 'result' && body.response).toEqual({
      rescueId: RESCUE_ID,
      deletedPetIds: ['pet-1'],
      deactivatedUserIds: [...USER_IDS, OWNER_ID],
    });

    const deactivations = h.grpc.calls.filter(c => c.rpc === 'auth.DeactivateUser');
    expect(
      deactivations.map(c => [
        requestOf(c).userId,
        c.headers['x-user-roles'],
        c.headers['x-user-permissions'],
      ])
    ).toEqual([
      [ADOPTER_ID, 'super_admin', 'admin.users.deactivate'],
      [ADMIN_ID, 'super_admin', 'admin.users.deactivate'],
      [MODERATOR_ID, 'super_admin', 'admin.users.deactivate'],
      [OWNER_ID, '', 'admin.users.deactivate'],
    ]);
    expect(h.grpc.calls.at(-1)?.rpc).toBe('rescue.Delete');
  });

  it('refuses an account that is not a demo address and changes nothing', async () => {
    const h = await setup({ grpc: deleteScript(() => 'jo@realperson.org') });
    const res = await h.previewThenExecute('demo.DeleteKit', {
      rescueId: RESCUE_ID,
      userIds: [ADMIN_ID],
    });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('not a generated demo account');
    expect(h.grpc.calls.map(c => c.rpc)).toEqual(['auth.AdminGetUser']);
  });
});
