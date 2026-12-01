import { describe, expect, it, vi } from 'vitest';

import { down, up } from './040_drop_events_permissions.js';

function makePgm() {
  const calls: string[] = [];
  const pgm = { sql: vi.fn((text: string) => calls.push(text)) };
  return { pgm, calls };
}

const EVENT_PERMISSIONS = ['events.read', 'events.create', 'events.update', 'events.delete'];

describe('040_drop_events_permissions', () => {
  it('removes role grants and per-user grants before the permission rows they reference', async () => {
    const { pgm, calls } = makePgm();

    await up(pgm as never);

    const roleGrants = calls.findIndex(sql => sql.includes('DELETE FROM auth.role_permissions'));
    const userGrants = calls.findIndex(sql => sql.includes('DELETE FROM auth.permission_grants'));
    const permissionsDelete = calls.findIndex(sql => sql.includes('DELETE FROM auth.permissions'));
    expect(roleGrants).toBeGreaterThanOrEqual(0);
    expect(userGrants).toBeGreaterThanOrEqual(0);
    expect(permissionsDelete).toBeGreaterThan(Math.max(roleGrants, userGrants));
  });

  it('removes exactly the four events.* permissions and nothing else', async () => {
    const { pgm, calls } = makePgm();

    await up(pgm as never);

    const mentioned = new Set(calls.flatMap(sql => sql.match(/'[a-z_.:-]+\.[a-z_.:-]+'/g) ?? []));
    expect([...mentioned].sort()).toEqual(EVENT_PERMISSIONS.map(p => `'${p}'`).sort());
  });

  it('down re-seeds the permissions and grants them to rescue_staff and super_admin only', async () => {
    const { pgm, calls } = makePgm();

    await down(pgm as never);

    for (const permission of EVENT_PERMISSIONS) {
      expect(calls).toContainEqual(
        `INSERT INTO auth.permissions (permission_name) VALUES ('${permission}') ON CONFLICT (permission_name) DO NOTHING`
      );
      const roles = calls
        .filter(sql => sql.includes('role_permissions') && sql.includes(`'${permission}'`))
        .map(sql => /r\.role_name = '([a-z_]+)'/.exec(sql)?.[1])
        .sort();
      expect(roles).toEqual(['rescue_staff', 'super_admin']);
    }
  });
});
