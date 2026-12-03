import type { MigrationBuilder } from 'node-pg-migrate';

// Grant the admin role platform-wide application read (`applications.read:any`).
//
// The admin Applications page lists applications across every rescue, but the
// applications service widened its list / stats scope for super_admin only: a
// plain admin holds `applications.read` with no rescue, fell into the adopter
// branch and saw only applications they had submitted themselves (an empty
// table). The handlers now treat `applications.read:any` as the cross-rescue
// override, mirroring `pets.read:any`. moderator is deliberately not granted it.
//
// super_admin is granted it so GetMe surfaces it (same rationale as 033/039).
//
// Idempotent: ON CONFLICT DO NOTHING on every insert.

const PERMISSION = 'applications.read:any';
const GRANTED_ROLES = ['admin', 'super_admin'];

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(
    `INSERT INTO auth.permissions (permission_name) VALUES ('${PERMISSION}') ON CONFLICT (permission_name) DO NOTHING`
  );
  for (const role of GRANTED_ROLES) {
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
  // Remove the grants; the permission row stays as inert registry data (see 033/035).
  for (const role of GRANTED_ROLES) {
    pgm.sql(`
      DELETE FROM auth.role_permissions rp
      USING auth.roles r, auth.permissions p
      WHERE rp.role_id = r.role_id
        AND rp.permission_id = p.permission_id
        AND r.role_name = '${role}'
        AND p.permission_name = '${PERMISSION}'
    `);
  }
};
