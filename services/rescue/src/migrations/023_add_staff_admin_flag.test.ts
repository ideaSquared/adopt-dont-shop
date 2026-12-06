import type { MigrationBuilder } from 'node-pg-migrate';
import { describe, expect, it, vi } from 'vitest';

import { down, up } from './023_add_staff_admin_flag.js';

function makePgm() {
  const m = {
    addColumns: vi.fn(),
    createIndex: vi.fn(),
    dropColumns: vi.fn(),
    dropIndex: vi.fn(),
    sql: vi.fn(),
  };
  return { ...m, pgm: m as unknown as MigrationBuilder };
}

describe('023_add_staff_admin_flag', () => {
  it('adds is_admin, off by default', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(m.addColumns).toHaveBeenCalledWith('staff_members', {
      is_admin: { type: 'boolean', notNull: true, default: false },
    });
  });

  it('backfills exactly one admin per rescue, ranked creator, then Owner title, then earliest', async () => {
    const m = makePgm();
    await up(m.pgm);
    const sql = String(m.sql.mock.calls[0]?.[0]).replace(/\s+/g, ' ');
    expect(sql).toContain('DISTINCT ON (s.rescue_id)');
    expect(sql).toContain('s.deleted_at IS NULL');
    const creator = sql.indexOf('s.user_id = r.created_by');
    const owner = sql.indexOf("s.title = 'Owner'");
    const earliest = sql.indexOf('s.added_at ASC');
    expect(creator).toBeGreaterThan(-1);
    expect(owner).toBeGreaterThan(creator);
    expect(earliest).toBeGreaterThan(owner);
  });

  it('indexes live admins per rescue for the last-admin check', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(m.createIndex).toHaveBeenCalledWith('staff_members', 'rescue_id', {
      name: 'staff_members_rescue_admin_idx',
      where: 'is_admin AND deleted_at IS NULL',
    });
  });

  it('down drops the index and the column', async () => {
    const m = makePgm();
    await down(m.pgm);
    expect(m.dropIndex).toHaveBeenCalled();
    expect(m.dropColumns).toHaveBeenCalledWith('staff_members', ['is_admin']);
  });
});
