import { describe, expect, it, vi } from 'vitest';

import { down, up } from './043_grant_chats_read_to_admin.js';

function makePgm() {
  const calls: string[] = [];
  const pgm = { sql: vi.fn((text: string) => calls.push(text)) };
  return { pgm, calls };
}

const rolesOf = (calls: string[]): Array<string | undefined> =>
  calls
    .filter(sql => sql.includes('role_permissions') && sql.includes("'chats.read'"))
    .map(sql => /r\.role_name = '([a-z_]+)'/.exec(sql)?.[1]);

describe('043_grant_chats_read_to_admin', () => {
  it('grants chats.read to admin so the admin Messages page can list chats', async () => {
    const { pgm, calls } = makePgm();
    await up(pgm as never);
    expect(rolesOf(calls)).toEqual(['admin']);
    expect(calls.every(sql => sql.includes('ON CONFLICT'))).toBe(true);
  });

  it('down removes only the admin grant', async () => {
    const { pgm, calls } = makePgm();
    await down(pgm as never);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('DELETE FROM auth.role_permissions');
    expect(rolesOf(calls)).toEqual(['admin']);
  });
});
