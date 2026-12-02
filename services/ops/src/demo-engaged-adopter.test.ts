import { describe, expect, it } from 'vitest';

import { AuthV1, MatchingV1, PetsV1 } from '@adopt-dont-shop/proto';
import {
  ErrorResponseSchema,
  InvokeResponseSchema,
  type InvokeResponse,
} from '@adopt-dont-shop/ops-contract';

import type { GrpcCall } from './proto-methods.js';
import { makeHarness, type HarnessOptions } from './test-support.js';

const RESCUE_ID = '44444444-4444-4444-8444-444444444444';
const ADOPTER_ID = '77777777-7777-4777-8777-777777777777';
const SESSION_ID = '99999999-9999-4999-8999-999999999999';
const DEMO_EMAIL = 'demo-abcdef1234@example.com';

const petId = (n: number): string => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
const petIds = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, i) => petId(i + 1));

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

const jsonOf = (call: { readonly request: unknown }): Record<string, unknown> =>
  JSON.parse(JSON.stringify(call.request)) as Record<string, unknown>;
const callsTo = (h: Harness, rpc: string) => h.grpc.calls.filter(c => c.rpc === rpc);
const rpcsOf = (h: Harness) => h.grpc.calls.map(c => c.rpc);

// Downstream behaviour for a successful create. `available` is how many
// available pets the rescue has; `override` replaces one rpc.
const createScript =
  (available: number, override: Record<string, (call: GrpcCall) => unknown> = {}) =>
  (call: GrpcCall): unknown => {
    const custom = override[call.method.rpc];
    if (custom) {
      return custom(call);
    }
    switch (call.method.rpc) {
      case 'pets.List':
        return PetsV1.ListPetsResponse.fromPartial({
          pets: petIds(available)
            .slice(0, Number(jsonOf(call).limit))
            .map(id => ({ petId: id })),
        });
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
      case 'pets.AddFavorite':
        return PetsV1.AddFavoriteResponse.fromPartial({ favorited: true });
      case 'matching.StartSession':
        return MatchingV1.StartSessionResponse.fromPartial({
          session: { sessionId: SESSION_ID },
          created: true,
        });
      case 'matching.RecordSwipe':
        return MatchingV1.RecordSwipeResponse.fromPartial({});
      default:
        throw new Error(`unexpected ${call.method.rpc}`);
    }
  };

describe('demo create-engaged-adopter', () => {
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
    const expected = ['create-engaged-adopter', 'delete-engaged-adopter'];
    expect(await commandsIn('dev')).toEqual(expect.arrayContaining(expected));
    expect(await commandsIn('staging')).toEqual(expect.arrayContaining(expected));
    expect(await commandsIn('prod')).toEqual([]);
  });

  it('is refused in prod before anything runs', async () => {
    const h = await setup({ env: 'prod', grpc: createScript(10) });
    const res = await h.invoke({
      rpc: 'demo.CreateEngagedAdopter',
      request: { rescueId: RESCUE_ID },
    });
    expect(errorOf(res).code).toBe('NOT_ENABLED');
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('previews as a plan without calling any service', async () => {
    const h = await setup({ grpc: createScript(10) });
    const plan = bodyOf(
      await h.invoke({ rpc: 'demo.CreateEngagedAdopter', request: { rescueId: RESCUE_ID } })
    );
    expect(plan).toMatchObject({ kind: 'plan', dryRun: 'preview-only', response: null });
    expect(h.grpc.calls).toHaveLength(0);
  });

  it.each([
    ['a non-UUID rescue', { rescueId: 'nope' }],
    ['no favourites', { rescueId: RESCUE_ID, favouriteCount: 0 }],
    ['too many favourites', { rescueId: RESCUE_ID, favouriteCount: 11 }],
    ['no swipes', { rescueId: RESCUE_ID, swipeCount: 0 }],
    ['too many swipes', { rescueId: RESCUE_ID, swipeCount: 11 }],
  ])('rejects %s before planning', async (_name, request) => {
    const h = await setup({ grpc: createScript(10) });
    const res = await h.invoke({ rpc: 'demo.CreateEngagedAdopter', request });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(h.store.plans.size).toBe(0);
  });

  it('favourites some pets and swipes on others as the adopter, showing the login once', async () => {
    const h = await setup({ env: 'staging', grpc: createScript(10) });
    const body = bodyOf(
      await h.previewThenExecute('demo.CreateEngagedAdopter', {
        rescueId: RESCUE_ID,
        favouriteCount: 2,
        swipeCount: 3,
      })
    );
    expect(body.kind).toBe('result');
    const result = (body.kind === 'result' ? body.response : {}) as Record<string, unknown>;

    expect(rpcsOf(h)).toEqual([
      'pets.List',
      'auth.Register',
      'auth.SearchUsers',
      'auth.AdminUpdateUser',
      'auth.AdminGetUser',
      'pets.AddFavorite',
      'pets.AddFavorite',
      'matching.StartSession',
      'matching.RecordSwipe',
      'matching.RecordSwipe',
      'matching.RecordSwipe',
    ]);

    // One unscoped read for exactly the pets needed, available ones only.
    const list = callsTo(h, 'pets.List')[0];
    expect(list && jsonOf(list)).toMatchObject({
      rescueIdFilter: RESCUE_ID,
      statusFilter: PetsV1.PetStatus.PET_STATUS_AVAILABLE,
      limit: 5,
    });
    expect(list?.headers['x-rescue-id']).toBeUndefined();

    // Favourites come first, swipes go to different pets, likes alternate with passes.
    expect(callsTo(h, 'pets.AddFavorite').map(c => jsonOf(c).petId)).toEqual([petId(1), petId(2)]);
    expect(callsTo(h, 'matching.RecordSwipe').map(c => jsonOf(c))).toEqual([
      { sessionId: SESSION_ID, petId: petId(3), action: MatchingV1.SwipeAction.SWIPE_ACTION_LIKE },
      { sessionId: SESSION_ID, petId: petId(4), action: MatchingV1.SwipeAction.SWIPE_ACTION_PASS },
      { sessionId: SESSION_ID, petId: petId(5), action: MatchingV1.SwipeAction.SWIPE_ACTION_LIKE },
    ]);

    // Favouriting and swiping run as the adopter.
    const asAdopter = [
      ...callsTo(h, 'pets.AddFavorite'),
      ...callsTo(h, 'matching.StartSession'),
      ...callsTo(h, 'matching.RecordSwipe'),
    ];
    expect(asAdopter.every(c => c.headers['x-user-id'] === ADOPTER_ID)).toBe(true);
    expect(callsTo(h, 'matching.StartSession')[0]?.headers['x-user-permissions']).toBe('pets.read');
    expect(callsTo(h, 'matching.RecordSwipe')[0]?.headers['x-user-permissions']).toBe('pets.read');

    const registered = jsonOf(callsTo(h, 'auth.Register')[0] ?? { request: null });
    expect(result).toMatchObject({
      userId: ADOPTER_ID,
      email: registered.email,
      password: registered.password,
      favouritePetIds: [petId(1), petId(2)],
      likedPetIds: [petId(3), petId(5)],
      passedPetIds: [petId(4)],
    });
    expect(String(result.nextSteps)).toContain(
      `pnpm ops demo delete-engaged-adopter ${ADOPTER_ID}`
    );
    expect(body.hidden).toEqual([]);

    const persisted = JSON.stringify({
      log: h.store.accessLog,
      events: h.store.events,
      plans: [...h.store.plans.values()],
    });
    expect(persisted).not.toContain(String(registered.password));
  });

  it('uses defaults of 3 favourites and 4 swipes', async () => {
    const h = await setup({ grpc: createScript(10) });
    await h.previewThenExecute('demo.CreateEngagedAdopter', { rescueId: RESCUE_ID });
    expect(callsTo(h, 'pets.AddFavorite')).toHaveLength(3);
    expect(callsTo(h, 'matching.RecordSwipe')).toHaveLength(4);
  });

  it('is bounded by the available pets, favouriting first', async () => {
    const h = await setup({ grpc: createScript(4) });
    const body = bodyOf(
      await h.previewThenExecute('demo.CreateEngagedAdopter', { rescueId: RESCUE_ID })
    );
    const result = (body.kind === 'result' ? body.response : {}) as Record<string, unknown>;
    expect(callsTo(h, 'pets.AddFavorite')).toHaveLength(3);
    expect(callsTo(h, 'matching.RecordSwipe')).toHaveLength(1);
    expect(result.likedPetIds).toEqual([petId(4)]);
  });

  it('skips the swipe session when no pets are left to swipe on', async () => {
    const h = await setup({ grpc: createScript(2) });
    const body = bodyOf(
      await h.previewThenExecute('demo.CreateEngagedAdopter', { rescueId: RESCUE_ID })
    );
    expect(body.kind).toBe('result');
    expect(callsTo(h, 'pets.AddFavorite')).toHaveLength(2);
    expect(rpcsOf(h)).not.toContain('matching.StartSession');
  });

  it('creates nothing when the rescue has no available pet', async () => {
    const h = await setup({ grpc: createScript(0) });
    const res = await h.previewThenExecute('demo.CreateEngagedAdopter', { rescueId: RESCUE_ID });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('no available pet');
    expect(rpcsOf(h)).toEqual(['pets.List']);
  });

  it.each([
    ['pets.AddFavorite', 'favouriting'],
    ['matching.StartSession', 'starting the swipe session'],
    ['matching.RecordSwipe', 'swiping'],
  ])('names the adopter and the delete command when %s fails (%s)', async rpc => {
    const h = await setup({
      grpc: createScript(10, {
        [rpc]: () => {
          throw Object.assign(new Error('boom'), { code: 13, details: 'boom' });
        },
      }),
    });
    const res = await h.previewThenExecute('demo.CreateEngagedAdopter', { rescueId: RESCUE_ID });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(errorOf(res).hint).toContain(ADOPTER_ID);
    expect(errorOf(res).hint).toContain(`pnpm ops demo delete-engaged-adopter ${ADOPTER_ID}`);
  });
});

describe('demo delete-engaged-adopter', () => {
  const FAVOURITES = petIds(2);

  const deleteScript =
    (email: string, favourites: readonly string[] = FAVOURITES) =>
    (call: GrpcCall): unknown => {
      switch (call.method.rpc) {
        case 'auth.AdminGetUser':
          return AuthV1.AdminGetUserResponse.fromPartial({
            user: { userId: ADOPTER_ID, email, userType: AuthV1.UserRole.USER_ROLE_ADOPTER },
          });
        case 'pets.ListUserFavorites':
          return PetsV1.ListUserFavoritesResponse.fromPartial({
            pets: favourites.map(id => ({ petId: id })),
          });
        case 'pets.RemoveFavorite':
          return PetsV1.RemoveFavoriteResponse.fromPartial({ removed: true });
        case 'auth.DeactivateUser':
          return AuthV1.DeactivateUserResponse.fromPartial({});
        default:
          throw new Error(`unexpected ${call.method.rpc}`);
      }
    };

  it('refuses an account that is not a demo address and changes nothing', async () => {
    const h = await setup({ grpc: deleteScript('jo@realperson.org') });
    const res = await h.previewThenExecute('demo.DeleteEngagedAdopter', { userId: ADOPTER_ID });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('not a demo account');
    expect(rpcsOf(h)).toEqual(['auth.AdminGetUser']);
  });

  it('clears the favourites as the adopter, then deactivates the account', async () => {
    const h = await setup({ grpc: deleteScript(DEMO_EMAIL) });
    const body = bodyOf(
      await h.previewThenExecute('demo.DeleteEngagedAdopter', { userId: ADOPTER_ID })
    );
    expect(body.kind === 'result' && body.response).toEqual({
      userId: ADOPTER_ID,
      status: 'deactivated',
      removedFavouriteCount: 2,
    });
    expect(callsTo(h, 'pets.RemoveFavorite').map(c => jsonOf(c).petId)).toEqual(FAVOURITES);
    expect(
      [...callsTo(h, 'pets.ListUserFavorites'), ...callsTo(h, 'pets.RemoveFavorite')].every(
        c => c.headers['x-user-id'] === ADOPTER_ID
      )
    ).toBe(true);
    expect(rpcsOf(h).at(-1)).toBe('auth.DeactivateUser');
    expect(callsTo(h, 'auth.DeactivateUser')[0]?.headers['x-user-permissions']).toBe(
      'admin.users.deactivate'
    );
  });

  it('deactivates an adopter who has no favourites', async () => {
    const h = await setup({ grpc: deleteScript(DEMO_EMAIL, []) });
    await h.previewThenExecute('demo.DeleteEngagedAdopter', { userId: ADOPTER_ID });
    expect(rpcsOf(h)).not.toContain('pets.RemoveFavorite');
    expect(rpcsOf(h).at(-1)).toBe('auth.DeactivateUser');
  });

  it('previews without calling any service and rejects a non-UUID id', async () => {
    const h = await setup({ grpc: deleteScript(DEMO_EMAIL) });
    const plan = bodyOf(
      await h.invoke({ rpc: 'demo.DeleteEngagedAdopter', request: { userId: ADOPTER_ID } })
    );
    expect(plan).toMatchObject({ kind: 'plan', response: null });
    expect(h.grpc.calls).toHaveLength(0);
    const bad = await h.invoke({ rpc: 'demo.DeleteEngagedAdopter', request: { userId: 'nope' } });
    expect(errorOf(bad).code).toBe('INVALID_ARGUMENT');
  });
});
