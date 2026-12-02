import { describe, expect, it, vi } from 'vitest';

import { down, up } from './042_add_rescue_volunteer_role.js';

function makePgm() {
  const calls: string[] = [];
  const pgm = { sql: vi.fn((text: string) => calls.push(text)) };
  return { pgm, calls };
}

const grantedPermissions = (calls: string[]): Array<string | undefined> =>
  calls
    .filter(
      sql =>
        sql.includes('INSERT INTO auth.role_permissions') &&
        sql.includes("r.role_name = 'rescue_volunteer'")
    )
    .map(sql => /p\.permission_name = '([a-z_.]+)'/.exec(sql)?.[1])
    .sort();

describe('042_add_rescue_volunteer_role', () => {
  it('adds rescue_volunteer as a user type so invited volunteers can sign in as one', async () => {
    const { pgm, calls } = makePgm();
    await up(pgm as never);
    expect(calls).toContainEqual(
      "ALTER TYPE auth.user_type ADD VALUE IF NOT EXISTS 'rescue_volunteer'"
    );
  });

  it('registers the rescue_volunteer role', async () => {
    const { pgm, calls } = makePgm();
    await up(pgm as never);
    expect(calls).toContainEqual(
      "INSERT INTO auth.roles (role_name) VALUES ('rescue_volunteer') ON CONFLICT (role_name) DO NOTHING"
    );
  });

  it('grants only the read-only volunteer permissions: no staff, application or chat access', async () => {
    const { pgm, calls } = makePgm();
    await up(pgm as never);
    expect(grantedPermissions(calls)).toEqual(['admin.reports', 'notifications.read', 'pets.read']);
  });

  it('down removes the grants but leaves the enum value, which Postgres cannot drop', async () => {
    const { pgm, calls } = makePgm();
    await down(pgm as never);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('DELETE FROM auth.role_permissions');
    expect(calls[0]).toContain("r.role_name = 'rescue_volunteer'");
  });
});
