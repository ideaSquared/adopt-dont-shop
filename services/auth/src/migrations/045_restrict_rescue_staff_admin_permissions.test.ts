import { describe, expect, it, vi } from 'vitest';

import { down, up } from './045_restrict_rescue_staff_admin_permissions.js';

function makePgm() {
  const calls: string[] = [];
  const pgm = { sql: vi.fn((text: string) => calls.push(text.replace(/\s+/g, ' ').trim())) };
  return { pgm, calls };
}

// The permissions that become rescue-admin-only. The gateway derives the same list for admins
// (services/gateway/src/middleware/rescue-admin-permissions.ts), minus staff.admin.manage, which
// no role ever held.
const ADMIN_ONLY = [
  'staff.create',
  'staff.update',
  'staff.delete',
  'staff.suspend',
  'rescues.update',
];

const quotedNames = (sql: string): string[] =>
  [...sql.matchAll(/'([a-z]+\.[a-z_.]+)'/g)].map(match => match[1] as string);

describe('045_restrict_rescue_staff_admin_permissions', () => {
  it('removes exactly the five admin-only permissions from rescue_staff, and from no other role', async () => {
    const { pgm, calls } = makePgm();

    await up(pgm as never);

    expect(calls).toHaveLength(1);
    const sql = calls[0] as string;
    expect(sql).toContain('DELETE FROM auth.role_permissions');
    expect(sql).toContain("r.role_name = 'rescue_staff'");
    expect([...new Set(quotedNames(sql))].sort()).toEqual([...ADMIN_ONLY].sort());
  });

  it('keeps the permission registry rows, which admins and platform roles still use', async () => {
    const { pgm, calls } = makePgm();
    await up(pgm as never);
    expect(calls.some(sql => sql.includes('DELETE FROM auth.permissions'))).toBe(false);
    expect(calls.some(sql => sql.includes('permission_grants'))).toBe(false);
  });

  it('down gives the five permissions back to rescue_staff, idempotently', async () => {
    const { pgm, calls } = makePgm();

    await down(pgm as never);

    expect(calls).toHaveLength(ADMIN_ONLY.length);
    for (const sql of calls) {
      expect(sql).toContain('INSERT INTO auth.role_permissions');
      expect(sql).toContain("r.role_name = 'rescue_staff'");
      expect(sql).toContain('ON CONFLICT (role_id, permission_id) DO NOTHING');
    }
    expect(
      calls
        .flatMap(quotedNames)
        .filter(name => name !== 'rescue_staff')
        .sort()
    ).toEqual([...ADMIN_ONLY].sort());
  });
});
