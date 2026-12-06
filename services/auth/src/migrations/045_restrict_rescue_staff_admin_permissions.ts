import type { MigrationBuilder } from 'node-pg-migrate';

// Make staff management and rescue settings writes rescue-admin-only (#2451).
//
// rescue_staff used to hold staff.create/update/delete/suspend and rescues.update, so any full
// staff member could invite, edit and remove other staff and edit the rescue's settings. The
// owner decided those belong to rescue admins. An admin is a staff member with is_admin set on
// their rescue membership (rescue migration 023); auth cannot express "a role for one rescue", so
// the gateway derives these permissions per request for admins and stamps them on the principal
// (services/gateway/src/middleware/rescue-admin-permissions.ts), and the services keep checking
// the same permission constants as before.
//
// Only the rescue_staff role grants are removed. The permission registry rows stay: admins,
// platform roles and the gateway derivation still use them, and per-user direct grants
// (permission_grants) are left as they are. Every rescue was given one admin by rescue migration
// 023, so no rescue is left without someone who can manage it.
//
// `down` gives the five grants back to rescue_staff. Idempotent: ON CONFLICT DO NOTHING.

const ADMIN_ONLY_PERMISSIONS = [
  'staff.create',
  'staff.update',
  'staff.delete',
  'staff.suspend',
  'rescues.update',
];

const quoted = ADMIN_ONLY_PERMISSIONS.map(permission => `'${permission}'`).join(', ');

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`
    DELETE FROM auth.role_permissions rp
    USING auth.roles r, auth.permissions p
    WHERE rp.role_id = r.role_id
      AND rp.permission_id = p.permission_id
      AND r.role_name = 'rescue_staff'
      AND p.permission_name IN (${quoted})
  `);
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  for (const permission of ADMIN_ONLY_PERMISSIONS) {
    pgm.sql(`
      INSERT INTO auth.role_permissions (role_id, permission_id)
      SELECT r.role_id, p.permission_id
      FROM auth.roles r
      CROSS JOIN auth.permissions p
      WHERE r.role_name = 'rescue_staff' AND p.permission_name = '${permission}'
      ON CONFLICT (role_id, permission_id) DO NOTHING
    `);
  }
};
