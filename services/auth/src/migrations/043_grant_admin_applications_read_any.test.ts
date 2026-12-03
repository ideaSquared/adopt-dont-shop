import { describe, expect, it, vi } from 'vitest';

import { down, up } from './043_grant_admin_applications_read_any.js';

function makePgm() {
  const calls: string[] = [];
  const pgm = { sql: vi.fn((text: string) => calls.push(text)) };
  return { pgm, calls };
}

const rolesOf = (calls: string[]): Array<string | undefined> =>
  calls
    .filter(sql => sql.includes('role_permissions') && sql.includes("'applications.read:any'"))
    .map(sql => /r\.role_name = '([a-z_]+)'/.exec(sql)?.[1])
    .sort();

describe('043_grant_admin_applications_read_any', () => {
  it('registers the permission', async () => {
    const { pgm, calls } = makePgm();
    await up(pgm as never);
    expect(calls).toContainEqual(
      "INSERT INTO auth.permissions (permission_name) VALUES ('applications.read:any') ON CONFLICT (permission_name) DO NOTHING"
    );
  });

  it('grants it to admin and super_admin, not moderator', async () => {
    const { pgm, calls } = makePgm();
    await up(pgm as never);
    expect(rolesOf(calls)).toEqual(['admin', 'super_admin']);
  });

  it('down removes only grants, not the permission row', async () => {
    const { pgm, calls } = makePgm();
    await down(pgm as never);
    expect(calls.every(sql => sql.includes('DELETE FROM auth.role_permissions'))).toBe(true);
    expect(calls).toHaveLength(2);
  });
});
