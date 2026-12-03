import { describe, expect, it } from 'vitest';

import { AuthV1, ModerationV1, PetsV1, RescueV1 } from '@adopt-dont-shop/proto';
import {
  ErrorResponseSchema,
  InvokeResponseSchema,
  type InvokeResponse,
} from '@adopt-dont-shop/ops-contract';

import type { GrpcCall } from './proto-methods.js';
import { makeHarness, type HarnessOptions } from './test-support.js';

const RESCUE_ID = '44444444-4444-4444-8444-444444444444';
const REPORTER_ID = '77777777-7777-4777-8777-777777777777';
const PET_IDS = [
  '66666666-6666-4666-8666-666666666661',
  '66666666-6666-4666-8666-666666666662',
  '66666666-6666-4666-8666-666666666663',
];
const REPORT_IDS = [
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
];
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
const callsOf = (h: Harness, rpc: string) => h.grpc.calls.filter(c => c.rpc === rpc);
const rpcsOf = (h: Harness) => h.grpc.calls.map(c => c.rpc);
const resultOf = (res: { json: () => unknown }): Record<string, unknown> => {
  const body = bodyOf(res);
  return (body.kind === 'result' ? body.response : {}) as Record<string, unknown>;
};

const failure = () => Object.assign(new Error('boom'), { code: 13, details: 'boom' });

describe('demo create-reports', () => {
  const createScript = (override: Record<string, (call: GrpcCall) => unknown> = {}) => {
    let filed = 0;
    return (call: GrpcCall): unknown => {
      const custom = override[call.method.rpc];
      if (custom) {
        return custom(call);
      }
      switch (call.method.rpc) {
        case 'rescue.Get':
          return RescueV1.GetRescueResponse.fromPartial({ rescue: { rescueId: RESCUE_ID } });
        case 'pets.List':
          return PetsV1.ListPetsResponse.fromPartial({
            pets: PET_IDS.slice(0, Number(jsonOf(call).limit)).map(petId => ({ petId })),
          });
        case 'auth.Register':
          return AuthV1.RegisterResponse.fromPartial({});
        case 'auth.SearchUsers':
          return AuthV1.SearchUsersResponse.fromPartial({
            users: [{ userId: REPORTER_ID, email: String(jsonOf(call).search) }],
          });
        case 'auth.AdminUpdateUser':
          return AuthV1.AdminUpdateUserResponse.fromPartial({ user: { userId: REPORTER_ID } });
        case 'auth.AdminGetUser':
          return AuthV1.AdminGetUserResponse.fromPartial({
            user: {
              userId: REPORTER_ID,
              email: DEMO_EMAIL,
              userType: AuthV1.UserRole.USER_ROLE_ADOPTER,
            },
          });
        case 'moderation.FileReport':
          filed += 1;
          return ModerationV1.FileReportResponse.fromPartial({
            report: { reportId: REPORT_IDS[filed - 1] },
          });
        default:
          throw new Error(`unexpected ${call.method.rpc}`);
      }
    };
  };
  let current: Harness | undefined;
  const run = async (
    request: Record<string, unknown>,
    override: Record<string, (call: GrpcCall) => unknown> = {},
    opts: HarnessOptions = {}
  ) => {
    current = await setup({ ...opts, grpc: createScript(override) });
    const res = await current.previewThenExecute('demo.CreateReports', request);
    return { harness: current, res };
  };

  it('is listed in the dev and staging catalogs but not in prod', async () => {
    const commandsIn = async (env: 'dev' | 'staging' | 'prod') => {
      const t = await setup({ env });
      const res = await t.inject({
        method: 'GET',
        url: '/v1/catalog',
        headers: { authorization: `Bearer ${t.session.token}` },
      });
      const demo = res
        .json<{ services: { name: string; methods: { command: string }[] }[] }>()
        .services.find(s => s.name === 'demo');
      return demo?.methods.map(m => m.command) ?? [];
    };
    const expected = ['create-reports', 'delete-reports'];
    expect(await commandsIn('dev')).toEqual(expect.arrayContaining(expected));
    expect(await commandsIn('staging')).toEqual(expect.arrayContaining(expected));
    expect(await commandsIn('prod')).toEqual([]);
  });

  it('is refused in prod before anything runs', async () => {
    current = await setup({ env: 'prod', grpc: createScript() });
    const res = await current.invoke({
      rpc: 'demo.CreateReports',
      request: { rescueId: RESCUE_ID },
    });
    expect(errorOf(res).code).toBe('NOT_ENABLED');
    expect(current.grpc.calls).toHaveLength(0);
  });

  it('previews as a plan without calling any service', async () => {
    current = await setup({ grpc: createScript() });
    const plan = bodyOf(
      await current.invoke({ rpc: 'demo.CreateReports', request: { rescueId: RESCUE_ID } })
    );
    expect(plan).toMatchObject({ kind: 'plan', dryRun: 'preview-only', response: null });
    expect(current.grpc.calls).toHaveLength(0);
  });

  it.each([
    { rescueId: 'not-a-uuid' },
    { rescueId: RESCUE_ID, count: 11 },
    { rescueId: RESCUE_ID, count: 0 },
  ])('rejects %j before planning', async request => {
    current = await setup({ grpc: createScript() });
    const res = await current.invoke({ rpc: 'demo.CreateReports', request });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(current.store.plans.size).toBe(0);
  });

  it('files reports as a new demo adopter and shows the login once', async () => {
    const { harness, res } = await run({ rescueId: RESCUE_ID }, {}, { env: 'staging' });
    const result = resultOf(res);

    expect(rpcsOf(harness)).toEqual([
      'rescue.Get',
      'pets.List',
      'auth.Register',
      'auth.SearchUsers',
      'auth.AdminUpdateUser',
      'auth.AdminGetUser',
      'moderation.FileReport',
      'moderation.FileReport',
      'moderation.FileReport',
    ]);

    const registered = jsonOf(callsOf(harness, 'auth.Register')[0]);
    expect(registered.email).toMatch(/^demo-[a-z0-9]{10}@example\.com$/);
    expect(result).toMatchObject({
      rescueId: RESCUE_ID,
      reporterUserId: REPORTER_ID,
      reporterEmail: registered.email,
      reporterPassword: registered.password,
      reportIds: REPORT_IDS,
    });
    expect(String(result.nextSteps)).toContain(
      `pnpm ops demo delete-reports ${REPORTER_ID} --report-ids ${REPORT_IDS.join(',')}`
    );

    // The password exists only in the execute result.
    const persisted = JSON.stringify({
      log: harness.store.accessLog,
      events: harness.store.events,
      plans: [...harness.store.plans.values()],
    });
    expect(persisted).not.toContain(String(registered.password));
  });

  it('reports pets of the rescue, then the rescue itself, as the adopter', async () => {
    const { harness } = await run({ rescueId: RESCUE_ID, count: 3 });

    expect(jsonOf(callsOf(harness, 'pets.List')[0])).toMatchObject({
      rescueIdFilter: RESCUE_ID,
      statusFilter: PetsV1.PetStatus.PET_STATUS_AVAILABLE,
      limit: 2,
    });
    const filed = callsOf(harness, 'moderation.FileReport').map(jsonOf);
    expect(filed.map(r => [r.reportedEntityType, r.reportedEntityId])).toEqual([
      [ModerationV1.ReportEntityType.REPORT_ENTITY_TYPE_PET, PET_IDS[0]],
      [ModerationV1.ReportEntityType.REPORT_ENTITY_TYPE_PET, PET_IDS[1]],
      [ModerationV1.ReportEntityType.REPORT_ENTITY_TYPE_RESCUE, RESCUE_ID],
    ]);
    for (const report of filed) {
      expect(report.title).toEqual(expect.stringContaining('Demo report'));
      expect(report.category).not.toBe(0);
      expect(report.severity).not.toBe(0);
    }
    for (const call of callsOf(harness, 'moderation.FileReport')) {
      expect(call.headers['x-user-id']).toBe(REPORTER_ID);
      expect(call.headers['x-user-permissions']).toBe('');
    }
  });

  it('reports only the rescue when asked for one report', async () => {
    const { harness, res } = await run({ rescueId: RESCUE_ID, count: 1 });
    expect(rpcsOf(harness)).not.toContain('pets.List');
    expect(resultOf(res).reportIds).toEqual([REPORT_IDS[0]]);
    expect(jsonOf(callsOf(harness, 'moderation.FileReport')[0])).toMatchObject({
      reportedEntityType: ModerationV1.ReportEntityType.REPORT_ENTITY_TYPE_RESCUE,
    });
  });

  it('files fewer reports than asked when the rescue has too few pets', async () => {
    const { harness, res } = await run(
      { rescueId: RESCUE_ID, count: 10 },
      {
        'pets.List': () => PetsV1.ListPetsResponse.fromPartial({ pets: [{ petId: PET_IDS[0] }] }),
      }
    );
    expect(callsOf(harness, 'moderation.FileReport')).toHaveLength(2);
    expect(resultOf(res).reportIds).toEqual(REPORT_IDS.slice(0, 2));
  });

  it('creates nothing when the rescue does not exist or is not verified', async () => {
    const { harness, res } = await run(
      { rescueId: RESCUE_ID },
      {
        'rescue.Get': () => {
          throw Object.assign(new Error('missing'), { code: 5, details: 'missing' });
        },
      }
    );
    expect(errorOf(res).code).toBe('NOT_FOUND');
    expect(rpcsOf(harness)).toEqual(['rescue.Get']);
  });

  it('refuses to act as an account that is not a generated demo adopter', async () => {
    const { harness, res } = await run(
      { rescueId: RESCUE_ID },
      {
        'auth.AdminGetUser': () =>
          AuthV1.AdminGetUserResponse.fromPartial({
            user: {
              userId: REPORTER_ID,
              email: 'jo@realrescue.org',
              userType: AuthV1.UserRole.USER_ROLE_ADOPTER,
            },
          }),
      }
    );
    expect(errorOf(res).message).toContain('not a generated demo adopter');
    expect(rpcsOf(harness)).not.toContain('moderation.FileReport');
  });

  it('names the reporter and the reports filed so far when a filing fails', async () => {
    const { res } = await run(
      { rescueId: RESCUE_ID },
      {
        'moderation.FileReport': call => {
          if (jsonOf(call).reportedEntityId === PET_IDS[1]) {
            throw failure();
          }
          return ModerationV1.FileReportResponse.fromPartial({
            report: { reportId: REPORT_IDS[0] },
          });
        },
      }
    );
    const { hint } = errorOf(res);
    expect(hint).toContain(REPORTER_ID);
    expect(hint).toContain(REPORT_IDS[0]);
    expect(hint).toContain('pnpm ops demo delete-reports');
  });

  it('points at removing the reporter when the first filing fails', async () => {
    const { res } = await run(
      { rescueId: RESCUE_ID },
      {
        'moderation.FileReport': () => {
          throw failure();
        },
      }
    );
    expect(errorOf(res).hint).toContain(`pnpm ops demo delete-adopter ${REPORTER_ID}`);
  });
});

describe('demo delete-reports', () => {
  const { REPORT_STATUS_PENDING, REPORT_STATUS_DISMISSED } = ModerationV1.ReportStatus;
  const deleteScript =
    (
      options: {
        email?: string;
        reporterOf?: (reportId: string) => string;
        statusOf?: (reportId: string) => ModerationV1.ReportStatus;
      } = {}
    ) =>
    (call: GrpcCall): unknown => {
      switch (call.method.rpc) {
        case 'auth.AdminGetUser':
          return AuthV1.AdminGetUserResponse.fromPartial({
            user: { userId: REPORTER_ID, email: options.email ?? DEMO_EMAIL },
          });
        case 'moderation.GetReport': {
          const reportId = String(jsonOf(call).reportId);
          return ModerationV1.GetReportResponse.fromPartial({
            report: {
              reportId,
              reporterId: options.reporterOf?.(reportId) ?? REPORTER_ID,
              status: options.statusOf?.(reportId) ?? REPORT_STATUS_PENDING,
            },
          });
        }
        case 'moderation.ResolveReport':
          return ModerationV1.ResolveReportResponse.fromPartial({});
        case 'auth.DeactivateUser':
          return AuthV1.DeactivateUserResponse.fromPartial({});
        default:
          throw new Error(`unexpected ${call.method.rpc}`);
      }
    };
  const request = { reporterUserId: REPORTER_ID, reportIds: REPORT_IDS.slice(0, 2) };

  it('refuses a reporter that is not a demo account and changes nothing', async () => {
    const h = await setup({ grpc: deleteScript({ email: 'jo@realrescue.org' }) });
    const res = await h.previewThenExecute('demo.DeleteReports', request);
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('not a demo account');
    expect(rpcsOf(h)).toEqual(['auth.AdminGetUser']);
  });

  it('refuses a report filed by someone else before dismissing anything', async () => {
    const h = await setup({
      grpc: deleteScript({
        reporterOf: id =>
          id === REPORT_IDS[1] ? '99999999-9999-4999-8999-999999999999' : REPORTER_ID,
      }),
    });
    const res = await h.previewThenExecute('demo.DeleteReports', request);
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain(REPORT_IDS[1]);
    expect(rpcsOf(h)).not.toContain('moderation.ResolveReport');
    expect(rpcsOf(h)).not.toContain('auth.DeactivateUser');
  });

  it('dismisses the reports and deactivates the demo reporter', async () => {
    const h = await setup({ grpc: deleteScript() });
    const body = bodyOf(await h.previewThenExecute('demo.DeleteReports', request));
    expect(body.kind === 'result' && body.response).toEqual({
      reporterUserId: REPORTER_ID,
      dismissedReportIds: REPORT_IDS.slice(0, 2),
      deactivatedUserIds: [REPORTER_ID],
    });
    expect(rpcsOf(h)).toEqual([
      'auth.AdminGetUser',
      'moderation.GetReport',
      'moderation.GetReport',
      'moderation.ResolveReport',
      'moderation.ResolveReport',
      'auth.DeactivateUser',
    ]);
    expect(callsOf(h, 'moderation.GetReport')[0].headers['x-user-permissions']).toBe(
      'moderation.reports.view'
    );
    const resolve = callsOf(h, 'moderation.ResolveReport')[0];
    expect(resolve.headers['x-user-permissions']).toBe('moderation.reports.manage');
    expect(jsonOf(resolve)).toMatchObject({ reportId: REPORT_IDS[0], resolution: 'dismissed' });
    expect(callsOf(h, 'auth.DeactivateUser')[0].headers['x-user-permissions']).toBe(
      'admin.users.deactivate'
    );
  });

  it('leaves a report that is already closed as it is', async () => {
    const h = await setup({
      grpc: deleteScript({
        statusOf: id => (id === REPORT_IDS[0] ? REPORT_STATUS_DISMISSED : REPORT_STATUS_PENDING),
      }),
    });
    const body = bodyOf(await h.previewThenExecute('demo.DeleteReports', request));
    expect(body.kind === 'result' && body.response).toMatchObject({
      dismissedReportIds: [REPORT_IDS[1]],
    });
    expect(callsOf(h, 'moderation.ResolveReport')).toHaveLength(1);
    expect(rpcsOf(h)).toContain('auth.DeactivateUser');
  });

  it.each([
    { reporterUserId: 'nope', reportIds: [REPORT_IDS[0]] },
    { reporterUserId: REPORTER_ID, reportIds: [] },
    { reporterUserId: REPORTER_ID },
  ])('rejects %j before planning', async bad => {
    const h = await setup({ grpc: deleteScript() });
    const res = await h.invoke({ rpc: 'demo.DeleteReports', request: bad });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(h.store.plans.size).toBe(0);
  });
});
