import type { MigrationBuilder } from 'node-pg-migrate';

// A limited rescue role: rescue_volunteer.
//
// Until now every member of a rescue was user_type rescue_staff, which holds
// every staff-management and application-decision permission, so a rescue had
// no way to bring someone in without handing them the keys (the RES-034 and
// RES-044 e2e gaps). rescue_volunteer is the read-only alternative a rescue
// can invite someone as.
//
// Its grants are RescuePermissionGroups.VOLUNTEER in lib.types (pets.read,
// admin.reports, notifications.read) plus staff.read and staff.list, so a
// volunteer can see their team on /staff, read-only. Written out as literals
// so this migration stays a fixed snapshot if that group changes later. No
// staff management (staff.create/update/delete/suspend), applications.* or
// chats.*.
//
// The role is a user_type (loadPrincipal derives the base role from
// users.user_type), so the enum gains a value too. ADD VALUE is allowed in a
// transaction on Postgres 12+; nothing here uses the new value, so the
// "not usable until commit" restriction does not bite.
//
// Idempotent: IF NOT EXISTS / ON CONFLICT DO NOTHING on every statement.

const ROLE = 'rescue_volunteer';
const PERMISSIONS = [
  'pets.read',
  'admin.reports',
  'notifications.read',
  'staff.read',
  'staff.list',
] as const;

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`ALTER TYPE auth.user_type ADD VALUE IF NOT EXISTS '${ROLE}'`);
  pgm.sql(
    `INSERT INTO auth.roles (role_name) VALUES ('${ROLE}') ON CONFLICT (role_name) DO NOTHING`
  );
  for (const permission of PERMISSIONS) {
    pgm.sql(
      `INSERT INTO auth.permissions (permission_name) VALUES ('${permission}') ON CONFLICT (permission_name) DO NOTHING`
    );
    pgm.sql(`
      INSERT INTO auth.role_permissions (role_id, permission_id)
      SELECT r.role_id, p.permission_id
      FROM auth.roles r
      CROSS JOIN auth.permissions p
      WHERE r.role_name = '${ROLE}' AND p.permission_name = '${permission}'
      ON CONFLICT (role_id, permission_id) DO NOTHING
    `);
  }
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  // Postgres cannot drop an enum value, so the user_type value and the role
  // row stay as inert reference data; only the grants are reversed.
  pgm.sql(`
    DELETE FROM auth.role_permissions rp
    USING auth.roles r
    WHERE rp.role_id = r.role_id
      AND r.role_name = '${ROLE}'
  `);
};
