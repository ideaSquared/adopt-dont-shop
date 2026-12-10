import type { MigrationBuilder } from 'node-pg-migrate';
import { describe, expect, it, vi } from 'vitest';

import { down, up } from './024_create_foster_profiles.js';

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

describe('024_create_foster_profiles', () => {
  it('keys a profile on rescue and user', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(m.addConstraint).toHaveBeenCalledWith('foster_profiles', 'foster_profiles_pkey', {
      primaryKey: ['rescue_id', 'user_id'],
    });
  });

  it('starts a profile paused with no capacity, contactable, and drops it with its rescue', async () => {
    const m = makePgm();
    await up(m.pgm);
    const [, columns] = m.createTable.mock.calls[0] as [string, Record<string, unknown>];
    expect(columns.status).toMatchObject({ default: 'paused', notNull: true });
    expect(columns.capacity).toMatchObject({ default: 0, notNull: true });
    expect(columns.contactable).toMatchObject({ default: true, notNull: true });
    expect(columns.rescue_id).toMatchObject({ onDelete: 'CASCADE' });
  });

  it('only allows available or paused, a bounded capacity and a non-inverted window', async () => {
    const m = makePgm();
    await up(m.pgm);
    const checks = m.addConstraint.mock.calls
      .map(([, , def]) => (def as { check?: string }).check)
      .filter(Boolean);
    expect(checks).toContain("status IN ('available', 'paused')");
    expect(checks).toContain('capacity BETWEEN 0 AND 100');
    expect(checks.join(' ')).toContain('available_until >= available_from');
  });

  it('drops the table on down', async () => {
    const m = makePgm();
    await down(m.pgm);
    expect(m.dropTable).toHaveBeenCalledWith('foster_profiles');
  });
});
