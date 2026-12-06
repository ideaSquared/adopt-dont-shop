import type { MigrationBuilder } from 'node-pg-migrate';

// Per-rescue admin flag on the staff membership (#2451).
//
// A rescue admin is a staff member with is_admin = true. The flag is the source
// of truth in the owning service; the gateway derives the admin-only
// permissions from it. A rescue can have several admins. Volunteers cannot be
// admins (enforced where the flag is set, and by the gateway ignoring it for
// anyone who is not a rescue_staff user).
//
// Backfill: one admin per rescue that has live staff, chosen as
//   1. the staff member whose user_id is rescues.created_by,
//   2. else the staff member titled 'Owner' (what registerRescue writes),
//   3. else the earliest staff member by added_at.
// Rescues with no live staff stay without an admin; the first staff member to
// accept an invitation becomes admin (acceptInvitation).
//
// The partial index backs the "does this rescue have an admin" and last-admin
// checks.

export const up = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.addColumns('staff_members', {
    is_admin: { type: 'boolean', notNull: true, default: false },
  });

  pgm.sql(`
    UPDATE staff_members sm
    SET is_admin = true
    FROM (
      SELECT DISTINCT ON (s.rescue_id) s.staff_member_id
      FROM staff_members s
      JOIN rescues r ON r.rescue_id = s.rescue_id
      WHERE s.deleted_at IS NULL
      ORDER BY
        s.rescue_id,
        (s.user_id = r.created_by) DESC NULLS LAST,
        (s.title = 'Owner') DESC NULLS LAST,
        s.added_at ASC,
        s.staff_member_id ASC
    ) chosen
    WHERE sm.staff_member_id = chosen.staff_member_id
  `);

  pgm.createIndex('staff_members', 'rescue_id', {
    name: 'staff_members_rescue_admin_idx',
    where: 'is_admin AND deleted_at IS NULL',
  });
};

export const down = async (pgm: MigrationBuilder): Promise<void> => {
  pgm.dropIndex('staff_members', 'rescue_id', { name: 'staff_members_rescue_admin_idx' });
  pgm.dropColumns('staff_members', ['is_admin']);
};
