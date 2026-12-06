import type { MigrationBuilder } from 'node-pg-migrate';
import { describe, expect, it, vi } from 'vitest';

import { down, up } from './022_create_billing.js';

function makePgm() {
  const m = {
    addColumns: vi.fn(),
    addConstraint: vi.fn(),
    createTable: vi.fn(),
    createIndex: vi.fn(),
    dropColumns: vi.fn(),
    dropTable: vi.fn(),
    sql: vi.fn(),
    func: vi.fn((s: string) => s),
  };
  return { ...m, pgm: m as unknown as MigrationBuilder };
}

const tableDef = (m: ReturnType<typeof makePgm>, name: string): Record<string, unknown> => {
  const call = m.createTable.mock.calls.find(c => c[0] === name);
  return (call?.[1] ?? {}) as Record<string, unknown>;
};

describe('022_create_billing', () => {
  it('adds plan_override, off by default', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(m.addColumns).toHaveBeenCalledWith('rescues', {
      plan_override: { type: 'boolean', notNull: true, default: false },
    });
  });

  it('backfills existing paid plans as overrides, since only admins could assign them', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(m.sql).toHaveBeenCalledWith(
      `UPDATE rescues SET plan_override = true WHERE plan <> 'free'`
    );
  });

  it('keys the event store on the provider event id so a replay is a no-op', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(tableDef(m, 'billing_events').event_id).toMatchObject({ primaryKey: true });
  });

  it('keeps one subscription row per rescue with period end, grace and pending-plan fields', async () => {
    const m = makePgm();
    await up(m.pgm);
    const def = tableDef(m, 'billing_subscriptions');
    expect(def.rescue_id).toMatchObject({ primaryKey: true });
    for (const column of [
      'current_period_end',
      'cancel_at_period_end',
      'pending_plan',
      'past_due_since',
      'promotion_code',
      'price_pence',
    ]) {
      expect(def).toHaveProperty(column);
    }
  });

  it('stores no VAT columns and no personal data', async () => {
    const m = makePgm();
    await up(m.pgm);
    const columns = [
      ...Object.keys(tableDef(m, 'billing_subscriptions')),
      ...Object.keys(tableDef(m, 'billing_events')),
    ];
    expect(columns.filter(c => /vat|tax|user|email|name/.test(c))).toEqual([]);
  });

  it('down drops both tables and the override column', async () => {
    const m = makePgm();
    await down(m.pgm);
    expect(m.dropTable).toHaveBeenCalledWith('billing_events');
    expect(m.dropTable).toHaveBeenCalledWith('billing_subscriptions');
    expect(m.dropColumns).toHaveBeenCalledWith('rescues', ['plan_override']);
  });
});
