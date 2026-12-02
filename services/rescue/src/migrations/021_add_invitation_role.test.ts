import type { MigrationBuilder } from 'node-pg-migrate';
import { describe, expect, it, vi } from 'vitest';

import { down, up } from './021_add_invitation_role.js';

function makePgm() {
  const addColumns = vi.fn();
  const addConstraint = vi.fn();
  const dropColumns = vi.fn();
  const dropConstraint = vi.fn();
  const pgm = {
    addColumns,
    addConstraint,
    dropColumns,
    dropConstraint,
  } as unknown as MigrationBuilder;
  return { pgm, addColumns, addConstraint, dropColumns, dropConstraint };
}

describe('021_add_invitation_role', () => {
  it('adds role defaulting to rescue_staff, so every existing invitation keeps full staff access', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(m.addColumns).toHaveBeenCalledWith('invitations', {
      role: { type: 'varchar(32)', notNull: true, default: 'rescue_staff' },
    });
  });

  it('only allows the two rescue roles', async () => {
    const m = makePgm();
    await up(m.pgm);
    expect(m.addConstraint).toHaveBeenCalledWith('invitations', 'invitations_role_check', {
      check: "role IN ('rescue_staff', 'rescue_volunteer')",
    });
  });

  it('down drops the constraint and the column', async () => {
    const m = makePgm();
    await down(m.pgm);
    expect(m.dropConstraint).toHaveBeenCalledWith('invitations', 'invitations_role_check');
    expect(m.dropColumns).toHaveBeenCalledWith('invitations', ['role']);
  });
});
