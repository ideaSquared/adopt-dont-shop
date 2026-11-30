import { describe, expect, it, vi } from 'vitest';

import type { NatsConnection } from 'nats';
import type { Pool } from 'pg';

import type { Principal } from '@adopt-dont-shop/authz';
import type { Permission, UserId } from '@adopt-dont-shop/lib.types';

import { getLatestQueuedEmail } from './queued-email-handlers.js';

const OPERATOR: Principal = {
  userId: 'operator-1' as UserId,
  roles: [],
  permissions: ['emails.queue.manage' as Permission],
};

const ROW = {
  email_id: 'email-1',
  subject: 'Reset your password',
  html_content:
    '<p>Hello</p><p><a href="https://app.example.com/reset?token=abc&amp;next=%2Fhome">Reset</a></p>' +
    '<p><a href="https://app.example.com/help">Help</a></p>',
  created_at: new Date('2026-11-30T10:00:00.000Z'),
};

const makeDeps = (rows: unknown[] = [ROW], emailDeliveryOff = true) => {
  const query = vi.fn().mockResolvedValue({ rows });
  // Only pool.query is used; nats is never touched by a read.
  const deps = {
    pool: { query } as unknown as Pool,
    nats: {} as unknown as NatsConnection,
    emailDeliveryOff,
  };
  return { deps, query };
};

describe('getLatestQueuedEmail', () => {
  it('returns the subject and every link of the newest email for the address', async () => {
    const { deps, query } = makeDeps();
    const res = await getLatestQueuedEmail(deps, OPERATOR, { toEmail: 'Tester@Example.com' });
    expect(res).toEqual({
      emailId: 'email-1',
      subject: 'Reset your password',
      links: [
        'https://app.example.com/reset?token=abc&next=%2Fhome',
        'https://app.example.com/help',
      ],
      queuedAt: '2026-11-30T10:00:00.000Z',
    });
    expect(query.mock.calls[0]?.[1]).toEqual(['Tester@Example.com']);
    expect(String(query.mock.calls[0]?.[0])).toMatch(/ORDER BY created_at DESC\s+LIMIT 1/);
  });

  it('rejects a caller without emails.queue.manage', async () => {
    const { deps, query } = makeDeps();
    await expect(
      getLatestQueuedEmail(deps, { ...OPERATOR, permissions: [] }, { toEmail: 'a@example.com' })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(query).not.toHaveBeenCalled();
  });

  it('refuses where a real email provider is configured, whatever the permission', async () => {
    const { deps, query } = makeDeps([ROW], false);
    await expect(
      getLatestQueuedEmail(deps, OPERATOR, { toEmail: 'a@example.com' })
    ).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      message: expect.stringContaining('switched off'),
    });
    expect(query).not.toHaveBeenCalled();
  });

  it('requires an address', async () => {
    const { deps } = makeDeps();
    await expect(getLatestQueuedEmail(deps, OPERATOR, { toEmail: '' })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('reports NOT_FOUND when nothing was queued for the address', async () => {
    const { deps } = makeDeps([]);
    await expect(
      getLatestQueuedEmail(deps, OPERATOR, { toEmail: 'nobody@example.com' })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
