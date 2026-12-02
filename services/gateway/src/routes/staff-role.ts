// The role a staff invitation grants, between the REST strings the SPA sends
// and reads (the auth user_type names) and the rescue / auth proto enums.

import { AuthV1, RescueV1 } from '@adopt-dont-shop/proto';

export const STAFF_ROLE_API_VALUES = ['rescue_staff', 'rescue_volunteer'] as const;
export type StaffRoleApi = (typeof STAFF_ROLE_API_VALUES)[number];

const API_TO_STAFF_ROLE: Record<StaffRoleApi, RescueV1.StaffRole> = {
  rescue_staff: RescueV1.StaffRole.STAFF_ROLE_STAFF,
  rescue_volunteer: RescueV1.StaffRole.STAFF_ROLE_VOLUNTEER,
};

/** No role means full staff, the meaning an invitation had before roles existed. */
export const staffRoleFromApi = (role: StaffRoleApi | undefined): RescueV1.StaffRole =>
  API_TO_STAFF_ROLE[role ?? 'rescue_staff'];

/** Anything but VOLUNTEER reads as full staff, matching the rescue service's default. */
export const staffRoleToApi = (role: RescueV1.StaffRole | undefined): StaffRoleApi =>
  role === RescueV1.StaffRole.STAFF_ROLE_VOLUNTEER ? 'rescue_volunteer' : 'rescue_staff';

/** The auth user_type an invitee with this role is created as. */
export const staffRoleToUserRole = (role: RescueV1.StaffRole | undefined): AuthV1.UserRole =>
  role === RescueV1.StaffRole.STAFF_ROLE_VOLUNTEER
    ? AuthV1.UserRole.USER_ROLE_RESCUE_VOLUNTEER
    : AuthV1.UserRole.USER_ROLE_RESCUE_STAFF;
