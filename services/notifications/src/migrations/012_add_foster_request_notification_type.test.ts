import { describe, expect, it, vi } from 'vitest';

import { down, up } from './012_add_foster_request_notification_type.js';

describe('012_add_foster_request_notification_type', () => {
  it('adds the foster_request value to the notification_type enum, idempotently', async () => {
    const pgm = { sql: vi.fn() };
    await up(pgm as never);
    expect(pgm.sql).toHaveBeenCalledTimes(1);
    expect(pgm.sql.mock.calls[0]?.[0]).toBe(
      "ALTER TYPE notifications.notification_type ADD VALUE IF NOT EXISTS 'foster_request'"
    );
  });

  it('leaves the enum value in place on down', async () => {
    await expect(down()).resolves.toBeUndefined();
  });
});
