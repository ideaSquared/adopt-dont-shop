import type { MigrationBuilder } from 'node-pg-migrate';

// Retire the `events.*` permissions seeded by 034 (#1762).
//
// 034 registered events.read/create/update/delete and granted them to
// rescue_staff and super_admin for the rescue-hosted Events feature. That
// feature was removed in #1630/#1632 and its tables are dropped by rescue
// migration 018, so no handler checks these permissions any more and none is
// defined in lib.types.
//
// Grants are deleted first (role_permissions and permission_grants both
// reference permissions; permission_grants has no ON DELETE action, so a
// per-user grant of an events.* permission would otherwise abort this
// migration), then the permission rows. `down` re-seeds exactly what 034 seeded
// for these four permissions: the registry rows plus the rescue_staff and
// super_admin role grants. Per-user permission_grants rows are not restored.

const EVENT_PERMISSIONS = ['events.read', 'events.create', 'events.update', 'events.delete'];
const GRANTED_ROLES = ['rescue_staff', 'super_admin'];

const quoted = EVENT_PERMISSIONS.map(permission => `'${permission}'`).join(', ');

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`
    DELETE FROM auth.permission_grants pg
    USING auth.permissions p
    WHERE pg.permission_id = p.permission_id
      AND p.permission_name IN (${quoted})
  `);
  pgm.sql(`
    DELETE FROM auth.role_permissions rp
    USING auth.permissions p
    WHERE rp.permission_id = p.permission_id
      AND p.permission_name IN (${quoted})
  `);
  pgm.sql(`DELETE FROM auth.permissions WHERE permission_name IN (${quoted})`);
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  for (const permission of EVENT_PERMISSIONS) {
    pgm.sql(
      `INSERT INTO auth.permissions (permission_name) VALUES ('${permission}') ON CONFLICT (permission_name) DO NOTHING`
    );
  }
  for (const permission of EVENT_PERMISSIONS) {
    for (const role of GRANTED_ROLES) {
      pgm.sql(`
        INSERT INTO auth.role_permissions (role_id, permission_id)
        SELECT r.role_id, p.permission_id
        FROM auth.roles r
        CROSS JOIN auth.permissions p
        WHERE r.role_name = '${role}' AND p.permission_name = '${permission}'
        ON CONFLICT (role_id, permission_id) DO NOTHING
      `);
    }
  }
};
