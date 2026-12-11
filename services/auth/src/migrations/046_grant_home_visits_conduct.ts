import type { MigrationBuilder } from 'node-pg-migrate';

// Let volunteers and staff act as home-visit checkers (#1929).
//
// home_visits.conduct lets a rescue member list the home visits assigned to them and record an
// outcome and notes on those visits only. It is granted to rescue_volunteer (the point of the
// feature) and to rescue_staff, since a staff member can be assigned as a checker too. Staff keep
// applications.review, which is what assigns a checker and edits any visit; this grant adds
// nothing to what they could already do. Platform admin roles are untouched.
//
// Written out as literals so this migration stays a fixed snapshot if the lib.types groups change.
// Idempotent: ON CONFLICT DO NOTHING on every statement.

const PERMISSION = 'home_visits.conduct';
const ROLES = ['rescue_volunteer', 'rescue_staff'] as const;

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
