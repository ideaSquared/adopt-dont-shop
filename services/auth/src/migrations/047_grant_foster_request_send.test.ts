import { describe, expect, it, vi } from 'vitest';

import { down, up } from './047_grant_foster_request_send.js';

function makePgm() {
  const calls: string[] = [];
  const pgm = { sql: vi.fn((text: string) => calls.push(text)) };
  return { pgm, calls };
}

const grantedRoles = (calls: string[]): Array<string | undefined> =>
  calls
    .filter(sql => sql.includes('INSERT INTO auth.role_permissions'))
    .map(sql => /r\.role_name = '([a-z_]+)'/.exec(sql)?.[1]);

describe('047_grant_foster_request_send', () => {
  it('registers the permission and grants it to rescue staff only', async () => {
    const { pgm, calls } = makePgm();
    await up(pgm as never);
    expect(calls[0]).toContain("'foster.request.send'");
    expect(calls[0]).toContain('INSERT INTO auth.permissions');
    expect(grantedRoles(calls)).toEqual(['rescue_staff']);
    expect(calls.every(sql => sql.includes('ON CONFLICT'))).toBe(true);
  });

  it('down removes the grant for rescue staff', async () => {
    const { pgm, calls } = makePgm();
    await down(pgm as never);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('DELETE FROM auth.role_permissions');
    expect(calls[0]).toContain("'rescue_staff'");
  });
});
