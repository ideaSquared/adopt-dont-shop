import { describe, expect, it } from 'vitest';

import { NewPasswordSchema } from '@adopt-dont-shop/lib.validation';
import { AuthV1, RescueV1 } from '@adopt-dont-shop/proto';
import {
  ErrorResponseSchema,
  InvokeResponseSchema,
  type InvokeResponse,
} from '@adopt-dont-shop/ops-contract';

import type { GrpcCall } from './proto-methods.js';
import { makeHarness, type HarnessOptions } from './test-support.js';

const RESCUE_ID = '44444444-4444-4444-8444-444444444444';
const OWNER_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '66666666-6666-4666-8666-666666666666';
const DEMO_EMAIL = 'demo-abcdef1234@example.com';
const DEMO_EMAIL_PATTERN = /^demo-[a-z0-9]{10}@example\.com$/;

const bodyOf = (res: { json: () => unknown }): InvokeResponse =>
  InvokeResponseSchema.parse(res.json());
const errorOf = (res: { json: () => unknown }) => ErrorResponseSchema.parse(res.json()).error;
const resultOf = (body: InvokeResponse): Record<string, unknown> =>
  (body.kind === 'result' ? body.response : {}) as Record<string, unknown>;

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

const authError = () => Object.assign(new Error('boom'), { code: 13, details: 'boom' });

// Auth remembers the email it was registered with, as the real service would.
const accountScript = (
  override: Record<string, (call: GrpcCall) => unknown> = {}
): ((call: GrpcCall) => unknown) => {
  const registered: { email?: string } = {};
  return call => {
    const custom = override[call.method.rpc];
    if (custom) {
      return custom(call);
    }
    switch (call.method.rpc) {
      case 'auth.Register':
        registered.email = String(requestOf(call).email);
        return AuthV1.RegisterResponse.fromPartial({});
      case 'auth.SearchUsers':
        return AuthV1.SearchUsersResponse.fromPartial({
          users: [{ userId: USER_ID, email: registered.email }],
        });
      case 'auth.AdminGetUser':
        return AuthV1.AdminGetUserResponse.fromPartial({
          user: { userId: String(requestOf(call).userId), email: registered.email ?? DEMO_EMAIL },
        });
      case 'auth.AdminUpdateUser':
        return AuthV1.AdminUpdateUserResponse.fromPartial({});
      case 'auth.DeactivateUser':
        return AuthV1.DeactivateUserResponse.fromPartial({});
      case 'rescue.ListStaffMembers':
        return RescueV1.ListStaffMembersResponse.fromPartial({
          staffMembers: [{ userId: OWNER_ID }],
        });
      case 'rescue.CreateStaffMember':
        return RescueV1.CreateStaffMemberResponse.fromPartial({});
      case 'rescue.RemoveStaffMember':
        return RescueV1.RemoveStaffMemberResponse.fromPartial({ removed: true });
      default:
        throw new Error(`unexpected ${call.method.rpc}`);
    }
  };
};

const notDemo = (user: string): Record<string, (call: GrpcCall) => unknown> => ({
  'auth.AdminGetUser': call =>
    AuthV1.AdminGetUserResponse.fromPartial({
      user: { userId: String(requestOf(call).userId), email: user },
    }),
});

describe('demo create-staff', () => {
  it('is refused in prod, and previews as a plan without calling any service', async () => {
    const prod = await setup({ env: 'prod', grpc: accountScript() });
    const refused = await prod.invoke({
      rpc: 'demo.CreateStaff',
      request: { role: 'DEMO_STAFF_ROLE_ADMIN' },
    });
    expect(errorOf(refused).code).toBe('NOT_ENABLED');

    const h = await setup({ grpc: accountScript() });
    const plan = bodyOf(
      await h.invoke({ rpc: 'demo.CreateStaff', request: { role: 'DEMO_STAFF_ROLE_ADMIN' } })
    );
    expect(plan).toMatchObject({ kind: 'plan', dryRun: 'preview-only', response: null });
    expect(h.grpc.calls).toHaveLength(0);
    expect(prod.grpc.calls).toHaveLength(0);
  });

  it('requires a role before planning', async () => {
    const h = await setup({ grpc: accountScript() });
    const res = await h.invoke({ rpc: 'demo.CreateStaff', request: {} });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).hint).toContain('admin or moderator');
    expect(h.store.plans.size).toBe(0);
  });

  it.each([
    ['DEMO_STAFF_ROLE_ADMIN', 'admin', AuthV1.UserRole.USER_ROLE_ADMIN],
    ['DEMO_STAFF_ROLE_MODERATOR', 'moderator', AuthV1.UserRole.USER_ROLE_MODERATOR],
  ])('makes a %s login and shows it once', async (role, key, userType) => {
    const h = await setup({ env: 'staging', grpc: accountScript() });
    const body = bodyOf(await h.previewThenExecute('demo.CreateStaff', { role }));
    expect(body.kind).toBe('result');
    const result = resultOf(body);

    expect(result[`${key}UserId`]).toBe(USER_ID);
    expect(result[`${key}Email`]).toMatch(DEMO_EMAIL_PATTERN);
    const password = String(result[`${key}Password`]);
    expect(NewPasswordSchema.safeParse(password).success).toBe(true);
    expect(String(result.nextSteps)).toContain(`pnpm ops demo delete-staff ${USER_ID}`);
    expect(body.hidden).toEqual([]);

    const promotion = h.grpc.calls.find(
      c => c.rpc === 'auth.AdminUpdateUser' && requestOf(c).userType === userType
    );
    expect(requestOf(promotion)).toMatchObject({ userId: USER_ID, userType });
    const persisted = JSON.stringify({
      log: h.store.accessLog,
      events: h.store.events,
      plans: [...h.store.plans.values()],
    });
    expect(persisted).not.toContain(password);
  });

  it('acts as a super admin only to promote, and only over a demo account', async () => {
    const h = await setup({ grpc: accountScript() });
    await h.previewThenExecute('demo.CreateStaff', { role: 'DEMO_STAFF_ROLE_MODERATOR' });
    const elevated = h.grpc.calls.filter(c => c.headers['x-user-roles'] !== '');
    expect(elevated.map(c => [c.rpc, c.headers['x-user-roles']])).toEqual([
      ['auth.AdminUpdateUser', 'super_admin'],
    ]);
  });

  it('refuses to promote an account that is not a demo account', async () => {
    const h = await setup({ grpc: accountScript(notDemo('jo@realperson.org')) });
    const res = await h.previewThenExecute('demo.CreateStaff', { role: 'DEMO_STAFF_ROLE_ADMIN' });
    expect(errorOf(res).message).toContain('not a generated demo account');
    expect(h.grpc.calls.filter(c => c.headers['x-user-roles'] !== '')).toEqual([]);
  });

  it('names the account and the cleanup command when promotion fails', async () => {
    const h = await setup({
      grpc: accountScript({
        'auth.AdminUpdateUser': call => {
          if (requestOf(call).userType === AuthV1.UserRole.USER_ROLE_UNSPECIFIED) {
            return AuthV1.AdminUpdateUserResponse.fromPartial({});
          }
          throw authError();
        },
      }),
    });
    const error = errorOf(
      await h.previewThenExecute('demo.CreateStaff', { role: 'DEMO_STAFF_ROLE_ADMIN' })
    );
    expect(error.hint).toContain(USER_ID);
  });
});

describe('demo delete-staff', () => {
  it('previews without calling any service and rejects a non-UUID id', async () => {
    const h = await setup({ grpc: accountScript() });
    const plan = bodyOf(await h.invoke({ rpc: 'demo.DeleteStaff', request: { userId: USER_ID } }));
    expect(plan).toMatchObject({ kind: 'plan', response: null });
    expect(h.grpc.calls).toHaveLength(0);
    const bad = await h.invoke({ rpc: 'demo.DeleteStaff', request: { userId: 'nope' } });
    expect(errorOf(bad).code).toBe('INVALID_ARGUMENT');
  });

  it('deactivates a demo admin as a super admin over that one account', async () => {
    const h = await setup({ env: 'staging', grpc: accountScript(notDemo(DEMO_EMAIL)) });
    const body = bodyOf(await h.previewThenExecute('demo.DeleteStaff', { userId: USER_ID }));
    expect(resultOf(body)).toEqual({ userId: USER_ID, status: 'deactivated' });
    const deactivation = h.grpc.calls.find(c => c.rpc === 'auth.DeactivateUser');
    expect(deactivation?.headers['x-user-roles']).toBe('super_admin');
    expect(deactivation?.headers['x-user-permissions']).toBe('admin.users.deactivate');
  });

  it('refuses an account that is not a demo address and changes nothing', async () => {
    const h = await setup({ grpc: accountScript(notDemo('jo@realperson.org')) });
    const res = await h.previewThenExecute('demo.DeleteStaff', { userId: USER_ID });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('not a generated demo account');
    expect(h.grpc.calls.map(c => c.rpc)).toEqual(['auth.AdminGetUser']);
  });
});

describe('demo create-rescue-staff', () => {
  it('requires a rescue id and previews without calling any service', async () => {
    const h = await setup({ grpc: accountScript() });
    const bad = await h.invoke({ rpc: 'demo.CreateRescueStaff', request: {} });
    expect(errorOf(bad).code).toBe('INVALID_ARGUMENT');
    const plan = bodyOf(
      await h.invoke({ rpc: 'demo.CreateRescueStaff', request: { rescueId: RESCUE_ID } })
    );
    expect(plan).toMatchObject({ kind: 'plan', dryRun: 'preview-only', response: null });
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('is refused in prod before anything runs', async () => {
    const h = await setup({ env: 'prod', grpc: accountScript() });
    const res = await h.invoke({ rpc: 'demo.CreateRescueStaff', request: { rescueId: RESCUE_ID } });
    expect(errorOf(res).code).toBe('NOT_ENABLED');
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('adds a rescue staff login, not an owner, and shows it once', async () => {
    const h = await setup({ env: 'staging', grpc: accountScript() });
    const body = bodyOf(
      await h.previewThenExecute('demo.CreateRescueStaff', { rescueId: RESCUE_ID })
    );
    expect(body.kind).toBe('result');
    const result = resultOf(body);

    expect(result).toMatchObject({ rescueId: RESCUE_ID, rescueStaffUserId: USER_ID });
    expect(result.rescueStaffEmail).toMatch(DEMO_EMAIL_PATTERN);
    expect(NewPasswordSchema.safeParse(result.rescueStaffPassword).success).toBe(true);
    expect(result).not.toHaveProperty('rescueVolunteerEmail');
    expect(String(result.nextSteps)).toContain(
      `pnpm ops demo delete-rescue-staff ${RESCUE_ID} ${USER_ID}`
    );
    expect(body.hidden).toEqual([]);

    const rpcs = h.grpc.calls.map(c => c.rpc);
    expect(rpcs).toContain('rescue.CreateStaffMember');
    expect(rpcs).not.toContain('auth.RegisterRescueOwner');
    expect(rpcs.at(-1)).toBe('rescue.CreateStaffMember');
    const role = h.grpc.calls
      .filter(c => c.rpc === 'auth.AdminUpdateUser')
      .map(requestOf)
      .find(r => r.userType !== AuthV1.UserRole.USER_ROLE_UNSPECIFIED);
    expect(role).toMatchObject({
      userId: USER_ID,
      userType: AuthV1.UserRole.USER_ROLE_RESCUE_STAFF,
    });
    const membership = h.grpc.calls.find(c => c.rpc === 'rescue.CreateStaffMember');
    expect(requestOf(membership)).toMatchObject({ rescueId: RESCUE_ID, userId: USER_ID });
    expect(membership?.headers['x-user-permissions']).toBe('admin.security.manage');
    expect(h.grpc.calls.filter(c => c.headers['x-user-roles'] !== '')).toEqual([]);

    const persisted = JSON.stringify({
      log: h.store.accessLog,
      events: h.store.events,
      plans: [...h.store.plans.values()],
    });
    expect(persisted).not.toContain(String(result.rescueStaffPassword));
  });

  it('gives a volunteer the read-only rescue role', async () => {
    const h = await setup({ grpc: accountScript() });
    const body = bodyOf(
      await h.previewThenExecute('demo.CreateRescueStaff', {
        rescueId: RESCUE_ID,
        role: 'DEMO_RESCUE_STAFF_ROLE_VOLUNTEER',
      })
    );
    const result = resultOf(body);
    expect(result.rescueVolunteerEmail).toMatch(DEMO_EMAIL_PATTERN);
    expect(result).not.toHaveProperty('rescueStaffEmail');
    expect(
      h.grpc.calls.some(
        c =>
          c.rpc === 'auth.AdminUpdateUser' &&
          requestOf(c).userType === AuthV1.UserRole.USER_ROLE_RESCUE_VOLUNTEER
      )
    ).toBe(true);
  });

  it('refuses a rescue that is not a demo rescue before creating anything', async () => {
    const h = await setup({ grpc: accountScript(notDemo('jo@realperson.org')) });
    const res = await h.previewThenExecute('demo.CreateRescueStaff', { rescueId: RESCUE_ID });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('not a demo rescue');
    expect(h.grpc.calls.map(c => c.rpc)).not.toContain('auth.Register');
  });

  it('names the account and the cleanup command when adding it to the rescue fails', async () => {
    const h = await setup({
      grpc: accountScript({
        'rescue.CreateStaffMember': () => {
          throw authError();
        },
      }),
    });
    const error = errorOf(
      await h.previewThenExecute('demo.CreateRescueStaff', { rescueId: RESCUE_ID })
    );
    expect(error.hint).toContain(USER_ID);
    expect(error.hint).toContain('pnpm ops demo delete-adopter');
  });
});

describe('demo delete-rescue-staff', () => {
  const request = { rescueId: RESCUE_ID, userId: USER_ID };
  const twoStaff = (emailOf: (userId: string) => string = () => DEMO_EMAIL) =>
    accountScript({
      'rescue.ListStaffMembers': () =>
        RescueV1.ListStaffMembersResponse.fromPartial({
          staffMembers: [{ userId: OWNER_ID }, { userId: USER_ID }],
        }),
      'auth.AdminGetUser': call =>
        AuthV1.AdminGetUserResponse.fromPartial({
          user: {
            userId: String(requestOf(call).userId),
            email: emailOf(String(requestOf(call).userId)),
          },
        }),
    });

  it('previews without calling any service and rejects a non-UUID id', async () => {
    const h = await setup({ grpc: twoStaff() });
    const plan = bodyOf(await h.invoke({ rpc: 'demo.DeleteRescueStaff', request }));
    expect(plan).toMatchObject({ kind: 'plan', response: null });
    expect(h.grpc.calls).toHaveLength(0);
    const bad = await h.invoke({
      rpc: 'demo.DeleteRescueStaff',
      request: { rescueId: RESCUE_ID, userId: 'nope' },
    });
    expect(errorOf(bad).code).toBe('INVALID_ARGUMENT');
  });

  it('deactivates the login, then removes its membership', async () => {
    const h = await setup({ env: 'staging', grpc: twoStaff() });
    const body = bodyOf(await h.previewThenExecute('demo.DeleteRescueStaff', request));
    expect(resultOf(body)).toEqual({ rescueId: RESCUE_ID, userId: USER_ID, status: 'deactivated' });

    const writes = h.grpc.calls.filter(
      c => c.rpc === 'auth.DeactivateUser' || c.rpc === 'rescue.RemoveStaffMember'
    );
    expect(writes.map(c => [c.rpc, c.headers['x-user-permissions'], requestOf(c)])).toEqual([
      [
        'auth.DeactivateUser',
        'admin.users.deactivate',
        expect.objectContaining({ userId: USER_ID }),
      ],
      [
        'rescue.RemoveStaffMember',
        'admin.security.manage',
        expect.objectContaining({ rescueId: RESCUE_ID, userId: USER_ID }),
      ],
    ]);
    expect(h.grpc.calls.filter(c => c.headers['x-user-roles'] !== '')).toEqual([]);
  });

  it('refuses a rescue with a non-demo staff member and changes nothing', async () => {
    const h = await setup({
      grpc: twoStaff(userId => (userId === OWNER_ID ? 'jo@realperson.org' : DEMO_EMAIL)),
    });
    const res = await h.previewThenExecute('demo.DeleteRescueStaff', request);
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('not a demo rescue');
    expect(h.grpc.calls.map(c => c.rpc)).not.toContain('auth.DeactivateUser');
  });

  it('refuses a user who is not staff of the rescue', async () => {
    const h = await setup({ grpc: accountScript() });
    const res = await h.previewThenExecute('demo.DeleteRescueStaff', request);
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('is not staff of demo rescue');
    expect(h.grpc.calls.map(c => c.rpc)).not.toContain('auth.DeactivateUser');
  });

  it('refuses to remove the last staff member and points at delete-rescue', async () => {
    const h = await setup({
      grpc: accountScript({
        'rescue.ListStaffMembers': () =>
          RescueV1.ListStaffMembersResponse.fromPartial({ staffMembers: [{ userId: USER_ID }] }),
      }),
    });
    const res = await h.previewThenExecute('demo.DeleteRescueStaff', request);
    expect(errorOf(res).code).toBe('FAILED_PRECONDITION');
    expect(errorOf(res).hint).toContain(`pnpm ops demo delete-rescue ${RESCUE_ID}`);
    expect(h.grpc.calls.map(c => c.rpc)).not.toContain('auth.DeactivateUser');
  });
});
