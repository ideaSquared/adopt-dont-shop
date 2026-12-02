import { describe, expect, it } from 'vitest';

import { AuthV1, NotificationsV1 } from '@adopt-dont-shop/proto';
import {
  ErrorResponseSchema,
  InvokeResponseSchema,
  type InvokeResponse,
} from '@adopt-dont-shop/ops-contract';

import type { GrpcCall } from './proto-methods.js';
import { makeHarness, type HarnessOptions } from './test-support.js';

const USER_ID = '66666666-6666-4666-8666-666666666666';
const DEMO_EMAIL = 'demo-abcdef1234@example.com';
const NOTIFICATION_IDS = [1, 2, 3, 4, 5, 6].map(n => `00000000-0000-4000-8000-00000000000${n}`);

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

const jsonOf = (call: { readonly request: unknown } | undefined): Record<string, unknown> =>
  JSON.parse(JSON.stringify(call?.request ?? null)) as Record<string, unknown>;

const adopterRecord = (email: string) =>
  AuthV1.AdminGetUserResponse.fromPartial({
    user: { userId: USER_ID, email, userType: AuthV1.UserRole.USER_ROLE_ADOPTER },
  });

const downstreamError = () => Object.assign(new Error('boom'), { code: 13, details: 'boom' });

// Downstream behaviour for a successful create; `override` replaces one rpc.
const createScript = (override: Record<string, (call: GrpcCall) => unknown> = {}) => {
  const created: string[] = [];
  return (call: GrpcCall): unknown => {
    const custom = override[call.method.rpc];
    if (custom) {
      return custom(call);
    }
    switch (call.method.rpc) {
      case 'auth.Register':
        return AuthV1.RegisterResponse.fromPartial({});
      case 'auth.SearchUsers':
        return AuthV1.SearchUsersResponse.fromPartial({
          users: [{ userId: USER_ID, email: String(jsonOf(call).search) }],
        });
      case 'auth.AdminUpdateUser':
        return AuthV1.AdminUpdateUserResponse.fromPartial({ user: { userId: USER_ID } });
      case 'auth.AdminGetUser':
        return adopterRecord(DEMO_EMAIL);
      case 'notifications.Create': {
        const notificationId = NOTIFICATION_IDS[created.length];
        created.push(notificationId);
        return NotificationsV1.CreateNotificationResponse.fromPartial({
          notification: { notificationId, userId: USER_ID },
        });
      }
      case 'notifications.MarkRead':
        return NotificationsV1.MarkReadResponse.fromPartial({ affectedCount: 1 });
      default:
        throw new Error(`unexpected ${call.method.rpc}`);
    }
  };
};

const resultOf = (res: { json: () => unknown }): Record<string, unknown> => {
  const body = bodyOf(res);
  return body.kind === 'result' && typeof body.response === 'object' && body.response !== null
    ? (body.response as Record<string, unknown>)
    : {};
};

describe('demo create-notifications', () => {
  it('previews as a plan without calling any service', async () => {
    const h = await setup({ grpc: createScript() });
    const plan = bodyOf(await h.invoke({ rpc: 'demo.CreateNotifications', request: {} }));
    expect(plan).toMatchObject({ kind: 'plan', dryRun: 'preview-only', response: null });
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('is refused in prod before anything runs', async () => {
    const h = await setup({ env: 'prod', grpc: createScript() });
    const res = await h.invoke({ rpc: 'demo.CreateNotifications', request: {} });
    expect(errorOf(res).code).toBe('NOT_ENABLED');
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('creates an adopter with five varied in-app notifications for that user only, some read', async () => {
    const h = await setup({ env: 'staging', grpc: createScript() });
    const res = await h.previewThenExecute('demo.CreateNotifications', {});
    const result = resultOf(res);

    const creates = h.grpc.calls.filter(c => c.rpc === 'notifications.Create');
    expect(creates).toHaveLength(5);
    creates.forEach(c =>
      expect(jsonOf(c)).toMatchObject({
        userId: USER_ID,
        channel: NotificationsV1.NotificationChannel.NOTIFICATION_CHANNEL_IN_APP,
      })
    );
    expect(new Set(creates.map(c => jsonOf(c).type)).size).toBe(5);
    expect(h.grpc.calls.map(c => c.rpc)).not.toContain('notifications.Broadcast');
    expect(h.grpc.calls.map(c => c.rpc)).not.toContain('notifications.BulkCreateNotifications');

    const markRead = h.grpc.calls.find(c => c.rpc === 'notifications.MarkRead');
    expect(jsonOf(markRead).notificationIds).toEqual([NOTIFICATION_IDS[1], NOTIFICATION_IDS[3]]);

    expect(result).toMatchObject({
      userId: USER_ID,
      email: expect.stringMatching(/^demo-[a-z0-9]{10}@example\.com$/),
      password: expect.any(String),
      notificationIds: NOTIFICATION_IDS.slice(0, 5),
      readCount: 2,
    });
    expect(String(result.nextSteps)).toContain(`pnpm ops demo delete-notifications ${USER_ID}`);
    expect(bodyOf(res).hidden).toEqual([]);
  });

  it('gives each step only the permissions it needs, marking read as the adopter', async () => {
    const h = await setup({ grpc: createScript() });
    await h.previewThenExecute('demo.CreateNotifications', {});
    const headersOf = (rpc: string) => h.grpc.calls.find(c => c.rpc === rpc)?.headers ?? {};
    expect(headersOf('notifications.Create')['x-user-permissions']).toBe('notifications.create');
    expect(headersOf('notifications.Create')['x-user-id']).not.toBe(USER_ID);
    expect(headersOf('notifications.MarkRead')['x-user-permissions']).toBe('notifications.update');
    expect(headersOf('notifications.MarkRead')['x-user-id']).toBe(USER_ID);
  });

  it('honours count, and leaves a single notification unread', async () => {
    const h = await setup({ grpc: createScript() });
    const result = resultOf(await h.previewThenExecute('demo.CreateNotifications', { count: 1 }));
    expect(h.grpc.calls.filter(c => c.rpc === 'notifications.Create')).toHaveLength(1);
    expect(h.grpc.calls.map(c => c.rpc)).not.toContain('notifications.MarkRead');
    expect(result).toMatchObject({ notificationIds: [NOTIFICATION_IDS[0]] });
    expect(result.readCount).toBeUndefined(); // the response pipeline omits zero
  });

  it.each([0, 7, 'many'])('rejects count %s before planning', async count => {
    const h = await setup({ grpc: createScript() });
    const res = await h.invoke({ rpc: 'demo.CreateNotifications', request: { count } });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(h.store.plans.size).toBe(0);
  });

  it('names the account and the cleanup command when a notification fails', async () => {
    const h = await setup({
      grpc: createScript({
        'notifications.Create': () => {
          throw downstreamError();
        },
      }),
    });
    const error = errorOf(await h.previewThenExecute('demo.CreateNotifications', {}));
    expect(error.hint).toContain(`pnpm ops demo delete-notifications ${USER_ID}`);
  });

  it('names the account and the cleanup command when marking read fails', async () => {
    const h = await setup({
      grpc: createScript({
        'notifications.MarkRead': () => {
          throw downstreamError();
        },
      }),
    });
    const error = errorOf(await h.previewThenExecute('demo.CreateNotifications', {}));
    expect(error.hint).toContain(`pnpm ops demo delete-notifications ${USER_ID}`);
  });
});

describe('demo delete-notifications', () => {
  const deleteScript =
    (email: string, listed: readonly string[] = NOTIFICATION_IDS.slice(0, 2)) =>
    (call: GrpcCall): unknown => {
      switch (call.method.rpc) {
        case 'auth.AdminGetUser':
          return adopterRecord(email);
        case 'notifications.List':
          return NotificationsV1.ListNotificationsResponse.fromPartial({
            notifications: listed.map(notificationId => ({ notificationId, userId: USER_ID })),
          });
        case 'notifications.DeleteNotification':
          return NotificationsV1.DeleteNotificationResponse.fromPartial({});
        case 'auth.DeactivateUser':
          return AuthV1.DeactivateUserResponse.fromPartial({});
        default:
          throw new Error(`unexpected ${call.method.rpc}`);
      }
    };

  it('refuses an account that is not a demo address and changes nothing', async () => {
    const h = await setup({ grpc: deleteScript('jo@realperson.org') });
    const res = await h.previewThenExecute('demo.DeleteNotifications', { userId: USER_ID });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(errorOf(res).message).toContain('not a demo account');
    expect(h.grpc.calls.map(c => c.rpc)).toEqual(['auth.AdminGetUser']);
  });

  it('deletes the adopter notifications as the adopter, then deactivates the account', async () => {
    const h = await setup({ grpc: deleteScript(DEMO_EMAIL) });
    const result = resultOf(
      await h.previewThenExecute('demo.DeleteNotifications', { userId: USER_ID })
    );
    expect(result).toEqual({
      userId: USER_ID,
      deletedNotificationIds: NOTIFICATION_IDS.slice(0, 2),
      status: 'deactivated',
    });
    const deletes = h.grpc.calls.filter(c => c.rpc === 'notifications.DeleteNotification');
    expect(deletes.map(c => jsonOf(c).notificationId)).toEqual(NOTIFICATION_IDS.slice(0, 2));
    deletes.forEach(c => {
      expect(c.headers['x-user-id']).toBe(USER_ID);
      expect(c.headers['x-user-permissions']).toBe('notifications.delete');
    });
    expect(h.grpc.calls.at(-1)?.rpc).toBe('auth.DeactivateUser');
    expect(h.grpc.calls.at(-1)?.headers['x-user-permissions']).toBe('admin.users.deactivate');
  });

  it('still deactivates an adopter that has no notifications', async () => {
    const h = await setup({ grpc: deleteScript(DEMO_EMAIL, []) });
    const result = resultOf(
      await h.previewThenExecute('demo.DeleteNotifications', { userId: USER_ID })
    );
    // The response pipeline omits empty arrays.
    expect(result).toEqual({ userId: USER_ID, status: 'deactivated' });
    expect(h.grpc.calls.map(c => c.rpc)).not.toContain('notifications.DeleteNotification');
  });

  it('refuses a demo-looking account that is not an adopter without deactivating it', async () => {
    const h = await setup({
      grpc: (call: GrpcCall) =>
        call.method.rpc === 'auth.AdminGetUser'
          ? AuthV1.AdminGetUserResponse.fromPartial({
              user: {
                userId: USER_ID,
                email: DEMO_EMAIL,
                userType: AuthV1.UserRole.USER_ROLE_ADMIN,
              },
            })
          : deleteScript(DEMO_EMAIL)(call),
    });
    const res = await h.previewThenExecute('demo.DeleteNotifications', { userId: USER_ID });
    expect(errorOf(res).message).toContain('not a generated demo adopter');
    expect(h.grpc.calls.map(c => c.rpc)).not.toContain('auth.DeactivateUser');
  });

  it('previews without calling any service and rejects a non-UUID id', async () => {
    const h = await setup({ grpc: deleteScript(DEMO_EMAIL) });
    const plan = bodyOf(
      await h.invoke({ rpc: 'demo.DeleteNotifications', request: { userId: USER_ID } })
    );
    expect(plan).toMatchObject({ kind: 'plan', response: null });
    expect(h.grpc.calls).toHaveLength(0);
    const bad = await h.invoke({ rpc: 'demo.DeleteNotifications', request: { userId: 'nope' } });
    expect(errorOf(bad).code).toBe('INVALID_ARGUMENT');
  });
});
