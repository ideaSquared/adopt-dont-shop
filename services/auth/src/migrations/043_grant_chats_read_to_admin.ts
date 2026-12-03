import type { MigrationBuilder } from 'node-pg-migrate';

// Grant `chats.read` to the admin role.
//
// 016 seeded `chats.read` for adopter, rescue_staff, moderator and
// support_agent but not admin. 039 then granted admin `chat.moderate:any`,
// intending admins to read and moderate every chat. service.chat gates every
// read on `chats.read` first (AdminListChats and GetChatStats need both), so a
// non-super_admin admin got PERMISSION_DENIED on the admin Messages page
// ("Error loading chats: forbidden"). super_admin's authz short-circuit masked
// the gap.
//
// The permission row already exists (016); only the grant is added.
// Idempotent: ON CONFLICT DO NOTHING.

const PERMISSION = 'chats.read';
const ROLE = 'admin';

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`
    INSERT INTO auth.role_permissions (role_id, permission_id)
    SELECT r.role_id, p.permission_id
    FROM auth.roles r
    CROSS JOIN auth.permissions p
    WHERE r.role_name = '${ROLE}' AND p.permission_name = '${PERMISSION}'
    ON CONFLICT (role_id, permission_id) DO NOTHING
  `);
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.sql(`
    DELETE FROM auth.role_permissions rp
    USING auth.roles r, auth.permissions p
    WHERE rp.role_id = r.role_id
      AND rp.permission_id = p.permission_id
      AND r.role_name = '${ROLE}'
      AND p.permission_name = '${PERMISSION}'
  `);
};
