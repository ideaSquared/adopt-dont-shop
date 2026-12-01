import type { MigrationBuilder } from 'node-pg-migrate';

// Grant `reports.read.rescue` to the roles that use the rescue Analytics page.
//
// The permission was added to lib.types (REPORTS_READ_RESCUE) for the Analytics
// nav item and, in ADS-1469, for GET /api/v1/analytics/donation-clicks, but no
// migration ever granted it. Every non-super_admin caller therefore got 403 on
// the donation-clicks read (the rescue Analytics page logged an
// AuthorizationError and the RES-090 e2e smoke test failed).
//
// rescue_staff keeps the access it has to the other analytics reads;
// super_admin is granted it so GetMe surfaces it (same rationale as 033/039).
//
// Idempotent: ON CONFLICT DO NOTHING on every insert.

const PERMISSION = 'reports.read.rescue';
const GRANTED_ROLES = ['rescue_staff', 'super_admin'];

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
