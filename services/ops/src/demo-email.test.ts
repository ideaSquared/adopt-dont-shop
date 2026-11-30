import { describe, expect, it } from 'vitest';

import { NotificationsV1 } from '@adopt-dont-shop/proto';
import {
  ErrorResponseSchema,
  InvokeResponseSchema,
  type InvokeResponse,
} from '@adopt-dont-shop/ops-contract';

import type { GrpcCall } from './proto-methods.js';
import { makeHarness, type HarnessOptions } from './test-support.js';

const LINK = 'https://staging.example.com/reset-password?token=one-time-token';
const ADDRESS = 'tester@example.com';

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

const script = (call: GrpcCall): unknown => {
  if (call.method.rpc !== 'notifications.GetLatestQueuedEmail') {
    throw new Error(`unexpected ${call.method.rpc}`);
  }
  return NotificationsV1.GetLatestQueuedEmailResponse.fromPartial({
    emailId: 'email-1',
    subject: 'Reset your password',
    links: [LINK],
    queuedAt: '2026-11-30T10:00:00.000Z',
  });
};

describe('demo latest-email', () => {
  it('is refused in prod before anything runs', async () => {
    const h = await setup({ env: 'prod', grpc: script });
    const res = await h.invoke({ rpc: 'demo.LatestEmail', request: { toEmail: ADDRESS } });
    expect(errorOf(res).code).toBe('NOT_ENABLED');
    expect(h.grpc.calls).toHaveLength(0);
  });

  it('shows the links of the latest email for the address, with only the permission it needs', async () => {
    const h = await setup({ env: 'staging', grpc: script });
    const body = bodyOf(await h.previewThenExecute('demo.LatestEmail', { toEmail: ADDRESS }));
    expect(body.kind === 'result' && body.response).toEqual({
      subject: 'Reset your password',
      links: [LINK],
      queuedAt: '2026-11-30T10:00:00.000Z',
    });
    expect(body.hidden).toEqual([]);
    expect(h.grpc.calls.map(c => [c.rpc, c.headers['x-user-permissions']])).toEqual([
      ['notifications.GetLatestQueuedEmail', 'emails.queue.manage'],
    ]);
    expect(JSON.parse(JSON.stringify(h.grpc.calls[0]?.request))).toMatchObject({
      toEmail: ADDRESS,
    });
  });

  it('keeps the links and the address out of the plan, the access log and events', async () => {
    const h = await setup({ grpc: script });
    await h.previewThenExecute('demo.LatestEmail', { toEmail: ADDRESS });
    const persisted = JSON.stringify({
      log: h.store.accessLog,
      events: h.store.events,
      plans: [...h.store.plans.values()],
    });
    expect(persisted).not.toContain('one-time-token');
    expect(persisted).not.toContain(ADDRESS);
  });

  it('rejects something that is not an email address before planning', async () => {
    const h = await setup({ grpc: script });
    const res = await h.invoke({ rpc: 'demo.LatestEmail', request: { toEmail: 'nope' } });
    expect(errorOf(res).code).toBe('INVALID_ARGUMENT');
    expect(h.store.plans.size).toBe(0);
  });
});
