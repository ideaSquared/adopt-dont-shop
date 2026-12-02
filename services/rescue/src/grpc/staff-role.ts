// The role a staff invitation grants, between the rescue.invitations.role
// column (the auth user_type the invitee is created with) and the proto
// StaffRole enum.

import { RescueV1 } from '@adopt-dont-shop/proto';

export type StaffRoleDb = 'rescue_staff' | 'rescue_volunteer';

const DB_TO_PROTO: Record<StaffRoleDb, RescueV1.StaffRole> = {
  rescue_staff: RescueV1.StaffRole.STAFF_ROLE_STAFF,
  rescue_volunteer: RescueV1.StaffRole.STAFF_ROLE_VOLUNTEER,
};

const PROTO_TO_DB: Partial<Record<RescueV1.StaffRole, StaffRoleDb>> = {
  // Unset means full staff, so a caller that names no role keeps the old meaning.
  [RescueV1.StaffRole.STAFF_ROLE_UNSPECIFIED]: 'rescue_staff',
  [RescueV1.StaffRole.STAFF_ROLE_STAFF]: 'rescue_staff',
  [RescueV1.StaffRole.STAFF_ROLE_VOLUNTEER]: 'rescue_volunteer',
};

/** undefined for a role an invitation cannot grant; the caller rejects it. */
export function staffRoleToDb(role: RescueV1.StaffRole | undefined): StaffRoleDb | undefined {
  return PROTO_TO_DB[role ?? RescueV1.StaffRole.STAFF_ROLE_UNSPECIFIED];
}

export function staffRoleFromDb(db: string): RescueV1.StaffRole {
  const role = DB_TO_PROTO[db as StaffRoleDb];
  if (role === undefined) {
    // The column's CHECK constraint makes this unreachable short of schema drift.
    throw new Error(`unknown rescue.invitations.role value: ${db}`);
  }
  return role;
}
