import type { MigrationBuilder } from 'node-pg-migrate';
import { describe, expect, it, vi } from 'vitest';

import { down, up } from './025_create_foster_requests.js';

function makePgm() {
  const m = {
    createTable: vi.fn(),
    addConstraint: vi.fn(),
    createIndex: vi.fn(),
    dropTable: vi.fn(),
    func: vi.fn((sql: string) => ({ sql })),
  };
  return { ...m, pgm: m as unknown as MigrationBuilder };
}

describe('025_create_foster_requests', () => {
  it('creates requests, recipients and responses', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(m.createTable.mock.calls.map(([name]) => name)).toEqual([
      'foster_requests',
      'foster_request_recipients',
      'foster_request_responses',
    ]);
  });

  it('opens a request by default and only allows open, filled or cancelled', async () => {
    const m = makePgm();
    await up(m.pgm);
    const [, columns] = m.createTable.mock.calls[0] as [string, Record<string, unknown>];
    expect(columns.status).toMatchObject({ default: 'open', notNull: true });
    expect(columns.rescue_id).toMatchObject({ onDelete: 'CASCADE' });
    const checks = m.addConstraint.mock.calls
      .map(([, , def]) => (def as { check?: string }).check)
      .filter(Boolean);
    expect(checks).toContain("status IN ('open', 'filled', 'cancelled')");
    expect(checks).toContain("answer IN ('can_take', 'cannot')");
  });

  it('lets only a recipient have a response, one per recipient', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(m.addConstraint).toHaveBeenCalledWith(
      'foster_request_responses',
      'foster_request_responses_pkey',
      { primaryKey: ['request_id', 'user_id'] }
    );
    expect(m.addConstraint).toHaveBeenCalledWith(
      'foster_request_responses',
      'foster_request_responses_recipient_fkey',
      {
        foreignKeys: {
          columns: ['request_id', 'user_id'],
          references: 'foster_request_recipients(request_id, user_id)',
          onDelete: 'CASCADE',
        },
      }
    );
  });

  it('drops the tables children first on down', async () => {
    const m = makePgm();
    await down(m.pgm);
    expect(m.dropTable.mock.calls.map(([name]) => name)).toEqual([
      'foster_request_responses',
      'foster_request_recipients',
      'foster_requests',
    ]);
  });
});
