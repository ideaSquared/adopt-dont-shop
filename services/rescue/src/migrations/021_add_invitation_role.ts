import type { MigrationBuilder } from 'node-pg-migrate';

// The role an invitation grants: rescue_staff (full staff, the default, so
// every existing and role-less invitation keeps its meaning) or
// rescue_volunteer (read-only). Acceptance hands it to auth, which creates
// the invitee's account with that user_type.
//
// A varchar + CHECK rather than a Postgres ENUM, as in 008: the canonical
// role names live in @adopt-dont-shop/lib.types (UserRole).

const ROLE_VALUES = ['rescue_staff', 'rescue_volunteer'];

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('invitations', {
    role: { type: 'varchar(32)', notNull: true, default: 'rescue_staff' },
  });
  pgm.addConstraint('invitations', 'invitations_role_check', {
    check: `role IN (${ROLE_VALUES.map(v => `'${v}'`).join(', ')})`,
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropConstraint('invitations', 'invitations_role_check');
  pgm.dropColumns('invitations', ['role']);
};
