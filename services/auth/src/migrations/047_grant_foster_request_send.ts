import type { MigrationBuilder } from 'node-pg-migrate';

// Let rescue staff send placement request broadcasts (#1925).
//
// foster.request.send lets a member of a rescue send a "who can take this animal?" request to the
// rescue's matching fosters, read that rescue's requests with every reply, and close them. It is
// granted to rescue_staff only: volunteers stay read-only, and platform admin roles are untouched
// (super_admin short-circuits in authz).
//
// Written out as literals so this migration stays a fixed snapshot if the lib.types groups change.
// Idempotent: ON CONFLICT DO NOTHING on every statement.

const PERMISSION = 'foster.request.send';
const ROLES = ['rescue_staff'] as const;

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(
    `INSERT INTO auth.permissions (permission_name) VALUES ('${PERMISSION}') ON CONFLICT (permission_name) DO NOTHING`
  );
  for (const role of ROLES) {
    pgm.sql(`
      INSERT INTO auth.role_permissions (role_id, permission_id)
      SELECT r.role_id, p.permission_id
      FROM auth.roles r
      CROSS JOIN auth.permissions p
      WHERE r.role_name = '${role}' AND p.permission_name = '${PERMISSION}'
      ON CONFLICT (role_id, permission_id) DO NOTHING
    `);
  }
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`
    DELETE FROM auth.role_permissions rp
    USING auth.roles r, auth.permissions p
    WHERE rp.role_id = r.role_id
      AND rp.permission_id = p.permission_id
      AND r.role_name IN (${ROLES.map(role => `'${role}'`).join(', ')})
      AND p.permission_name = '${PERMISSION}'
  `);
};
