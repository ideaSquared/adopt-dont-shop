import { describe, expect, it } from 'vitest';

import { AuthV1, PetsV1, RescueV1 } from '@adopt-dont-shop/proto';
import {
  ErrorResponseSchema,
  InvokeResponseSchema,
  type InvokeResponse,
} from '@adopt-dont-shop/ops-contract';

import type { GrpcCall } from './proto-methods.js';
import { makeHarness, type HarnessOptions } from './test-support.js';

const rescueIdAt = (n: number): string => `44444444-4444-4444-8444-44444444444${n}`;
const ownerIdAt = (n: number): string => `33333333-3333-4333-8333-33333333333${n}`;
const DEMO_EMAIL = /^demo-[a-z0-9]{10}@example\.com$/;

const bodyOf = (res: { json: () => unknown }): InvokeResponse =>
  InvokeResponseSchema.parse(res.json());
const errorOf = (res: { json: () => unknown }) => ErrorResponseSchema.parse(res.json()).error;
const resultOf = (res: { json: () => unknown }): Record<string, unknown> => {
  const body = bodyOf(res);
  return body.kind === 'result' ? (body.response as Record<string, unknown>) : {};
};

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

// A successful create where every rescue and owner gets its own id.
const createScript = (override: Record<string, (call: GrpcCall) => unknown> = {}) => {
  const counts = { owners: 0, rescues: 0 };
  return (call: GrpcCall): unknown => {
    const custom = override[call.method.rpc];
    if (custom) {
      return custom(call);
    }
    switch (call.method.rpc) {
      case 'auth.RegisterRescueOwner':
        return AuthV1.RegisterRescueOwnerResponse.fromPartial({
          user: { userId: ownerIdAt(counts.owners++) },
        });
      case 'auth.AdminUpdateUser':
        return AuthV1.AdminUpdateUserResponse.fromPartial({});
      case 'rescue.RegisterRescue':
        return RescueV1.RegisterRescueResponse.fromPartial({
          rescue: { rescueId: rescueIdAt(counts.rescues++) },
        });
      case 'rescue.Verify':
        return RescueV1.VerifyRescueResponse.fromPartial({});
      case 'pets.Create':
        return PetsV1.CreatePetResponse.fromPartial({
          pet: { petId: `pet-${String(requestOf(call).name)}` },
        });
      default:
        throw new Error(`unexpected ${call.method.rpc}`);
    }
  };
};

describe('demo create-volume', () => {
  it('is refused in prod before anything runs', async () => {
    const h = await setup({ env: 'prod', grpc: createScript() });
    const res = await h.invoke({ rpc: 'demo.CreateVolume', request: {} });
    expect(errorOf(res).code).toBe('NOT_ENABLED');
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('previews as a plan without calling any service', async () => {
    const h = await setup({ grpc: createScript() });
    const plan = bodyOf(await h.invoke({ rpc: 'demo.CreateVolume', request: { rescueCount: 2 } }));
    expect(plan).toMatchObject({ kind: 'plan', dryRun: 'preview-only', response: null });
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('creates 3 rescues of 40 pets by default and returns every rescue id as one string', async () => {
    const h = await setup({ env: 'staging', grpc: createScript() });
    const result = resultOf(await h.previewThenExecute('demo.CreateVolume', {}));

    expect(h.grpc.calls.filter(c => c.rpc === 'rescue.Verify')).toHaveLength(3);
    expect(h.grpc.calls.filter(c => c.rpc === 'pets.Create')).toHaveLength(120);
    expect(result).toMatchObject({
      rescueIds: [0, 1, 2].map(rescueIdAt).join(','),
      rescueCount: 3,
      petCount: 120,
    });
    expect(String(result.nextSteps)).toContain(
      `pnpm ops demo delete-volume ${[0, 1, 2].map(rescueIdAt).join(',')}`
    );
  });

  it('honours rescueCount and petsPerRescue', async () => {
    const h = await setup({ grpc: createScript() });
    const result = resultOf(
      await h.previewThenExecute('demo.CreateVolume', { rescueCount: 2, petsPerRescue: 5 })
    );
    expect(result).toMatchObject({ rescueCount: 2, petCount: 10 });
    expect(h.grpc.calls.filter(c => c.rpc === 'pets.Create')).toHaveLength(10);
    const rescuesOfPets = h.grpc.calls
      .filter(c => c.rpc === 'pets.Create')
      .map(c => requestOf(c).rescueId);
    expect(rescuesOfPets.filter(id => id === rescueIdAt(0))).toHaveLength(5);
    expect(rescuesOfPets.filter(id => id === rescueIdAt(1))).toHaveLength(5);
  });

  it('shows only the first rescue owner login, once', async () => {
    const h = await setup({ grpc: createScript() });
    const body = bodyOf(
      await h.previewThenExecute('demo.CreateVolume', { rescueCount: 3, petsPerRescue: 1 })
    );
    const result = (body.kind === 'result' ? body.response : {}) as Record<string, unknown>;
    const owners = h.grpc.calls.filter(c => c.rpc === 'auth.RegisterRescueOwner').map(requestOf);

    expect(result.ownerEmail).toBe(owners[0].email);
    expect(result.ownerEmail).toMatch(DEMO_EMAIL);
    expect(result.ownerPassword).toBe(owners[0].password);
    expect(body.hidden).toEqual([]);
    const persisted = JSON.stringify({
      log: h.store.accessLog,
      events: h.store.events,
      plans: [...h.store.plans.values()],
    });
    owners.forEach(owner => expect(persisted).not.toContain(String(owner.password)));
    expect(JSON.stringify(result)).not.toContain(String(owners[1].password));
  });

  it('spreads type, size, gender, age and name so search and filters have variety', async () => {
    const h = await setup({ grpc: createScript() });
    await h.previewThenExecute('demo.CreateVolume', { rescueCount: 2, petsPerRescue: 30 });
    const pets = h.grpc.calls.filter(c => c.rpc === 'pets.Create').map(requestOf);
    const distinct = (key: string) => new Set(pets.map(p => p[key]));

    expect(distinct('type').size).toBeGreaterThanOrEqual(4);
    expect(distinct('size').size).toBeGreaterThanOrEqual(4);
    expect(distinct('gender').size).toBeGreaterThanOrEqual(3);
    expect(distinct('ageGroup').size).toBeGreaterThanOrEqual(3);
    expect(distinct('name').size).toBe(pets.length);
    pets.forEach(p => expect(JSON.parse(String(p.tagsJson))).toEqual(['demo']));
  });

  it('creates one rescue at a time, never overlapping', async () => {
    const h = await setup({
      grpc: createScript(),
    });
    await h.previewThenExecute('demo.CreateVolume', { rescueCount: 3, petsPerRescue: 2 });
    const order = h.grpc.calls.map(c => c.rpc);
    expect(order.slice(0, 6)).toEqual([
      'auth.RegisterRescueOwner',
      'auth.AdminUpdateUser',
      'rescue.RegisterRescue',
      'rescue.Verify',
      'pets.Create',
      'pets.Create',
    ]);
    expect(order.filter(rpc => rpc === 'auth.RegisterRescueOwner')).toHaveLength(3);
  });

  it('rejects counts outside the allowed ranges before planning', async () => {
    const h = await setup({ grpc: createScript() });
    const bad = [
      { rescueCount: 0 },
      { rescueCount: 11 },
      { petsPerRescue: 0 },
      { petsPerRescue: 51 },
    ];
    const codes = await Promise.all(
      bad.map(async request => errorOf(await h.invoke({ rpc: 'demo.CreateVolume', request })).code)
    );
    expect(codes).toEqual(bad.map(() => 'INVALID_ARGUMENT'));
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('names the rescues already finished, and the one in progress, when a step fails midway', async () => {
    const script = createScript();
    const h = await setup({
      grpc: call => {
        if (call.method.rpc === 'rescue.Verify' && requestOf(call).rescueId === rescueIdAt(1)) {
          throw Object.assign(new Error('boom'), { code: 13, details: 'boom' });
        }
        return script(call);
      },
    });
    const error = errorOf(
      await h.previewThenExecute('demo.CreateVolume', { rescueCount: 3, petsPerRescue: 2 })
    );
    expect(error.hint).toContain(`rescue ${rescueIdAt(1)}`);
    expect(error.hint).toContain(`pnpm ops demo delete-volume ${rescueIdAt(0)}`);
  });
});

describe('demo delete-volume', () => {
  const IDS = [0, 1].map(rescueIdAt);

  const deleteScript =
    (emailOf: (userId: string) => string = () => 'demo-abcdef1234@example.com') =>
    (call: GrpcCall): unknown => {
      const request = requestOf(call);
      switch (call.method.rpc) {
        case 'rescue.ListStaffMembers':
          return RescueV1.ListStaffMembersResponse.fromPartial({
            staffMembers: [{ userId: `owner-of-${String(request.rescueId)}` }],
          });
        case 'auth.AdminGetUser':
          return AuthV1.AdminGetUserResponse.fromPartial({
            user: { userId: String(request.userId), email: emailOf(String(request.userId)) },
          });
        case 'pets.List':
          return PetsV1.ListPetsResponse.fromPartial({
            pets: [{ petId: `a-${String(request.rescueIdFilter)}` }, { petId: 'b' }],
          });
        case 'pets.Delete':
          return PetsV1.DeletePetResponse.fromPartial({});
        case 'auth.DeactivateUser':
          return AuthV1.DeactivateUserResponse.fromPartial({});
        case 'rescue.Delete':
          return RescueV1.DeleteRescueResponse.fromPartial({});
        default:
          throw new Error(`unexpected ${call.method.rpc}`);
      }
    };

  it('previews without calling any service and rejects bad ids', async () => {
    const h = await setup({ grpc: deleteScript() });
    const plan = bodyOf(await h.invoke({ rpc: 'demo.DeleteVolume', request: { rescueIds: IDS } }));
    expect(plan).toMatchObject({ kind: 'plan', response: null });
    expect(h.grpc.calls).toHaveLength(0);
    const bad = [{ rescueIds: ['nope'] }, { rescueIds: [] }, {}];
    const codes = await Promise.all(
      bad.map(async request => errorOf(await h.invoke({ rpc: 'demo.DeleteVolume', request })).code)
    );
    expect(codes).toEqual(bad.map(() => 'INVALID_ARGUMENT'));
  });

  it('removes each rescue with its pets and demo owner, one rescue after another', async () => {
    const h = await setup({ env: 'staging', grpc: deleteScript() });
    const result = resultOf(await h.previewThenExecute('demo.DeleteVolume', { rescueIds: IDS }));

    expect(result).toEqual({
      rescueIds: IDS,
      deletedPetCount: 4,
      deactivatedUserCount: 2,
    });
    const deleted = h.grpc.calls.filter(c => c.rpc === 'rescue.Delete').map(requestOf);
    expect(deleted.map(r => r.rescueId)).toEqual(IDS);
    expect(h.grpc.calls.map(c => c.rpc).lastIndexOf('rescue.Delete')).toBe(h.grpc.calls.length - 1);
  });

  it('refuses a rescue that is not a demo rescue and says what was already removed', async () => {
    const h = await setup({
      grpc: deleteScript(userId =>
        userId.includes(rescueIdAt(1)) ? 'jo@realperson.org' : 'demo-abcdef1234@example.com'
      ),
    });
    const error = errorOf(await h.previewThenExecute('demo.DeleteVolume', { rescueIds: IDS }));

    expect(error.code).toBe('INVALID_ARGUMENT');
    expect(error.message).toContain(rescueIdAt(1));
    expect(error.hint).toContain(`Already removed: ${rescueIdAt(0)}`);
    expect(
      h.grpc.calls.filter(c => c.rpc === 'rescue.Delete').map(c => requestOf(c).rescueId)
    ).toEqual([rescueIdAt(0)]);
  });

  it('is refused in prod', async () => {
    const h = await setup({ env: 'prod', grpc: deleteScript() });
    const res = await h.invoke({ rpc: 'demo.DeleteVolume', request: { rescueIds: IDS } });
    expect(errorOf(res).code).toBe('NOT_ENABLED');
    expect(h.grpc.calls).toHaveLength(0);
  });
});
