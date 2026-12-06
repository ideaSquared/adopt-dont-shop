// Rescue admin permissions (#2451).
//
// A rescue admin is a staff member with is_admin set on their membership, which
// lives in service.rescue. Auth cannot express "a role for one rescue", so these
// permissions are NOT granted to the rescue_staff role. The gateway derives them
// per request from the membership and stamps them onto the principal (header and
// signed token), so every service's own requirePermission() check sees them.
//
// Only a full rescue_staff user can hold them: the flag is ignored for a
// volunteer or any other role. The derivation fails closed, so a lookup error
// yields no admin permissions.
//
// The strings mirror the constants in @adopt-dont-shop/lib.types (STAFF_CREATE,
// STAFF_UPDATE, STAFF_DELETE, STAFF_SUSPEND, RESCUE_SETTINGS_UPDATE,
// STAFF_ADMIN_MANAGE, RESCUE_BILLING_VIEW, RESCUE_BILLING_MANAGE). The gateway does not depend on lib.types (see
// authenticate.ts and reports.ts, which also hold local literals), so the list is
// written out here and pinned by this package's tests and by auth migration 045,
// which removes the same grants from the rescue_staff role.
export const RESCUE_ADMIN_PERMISSIONS: readonly string[] = [
  'staff.create',
  'staff.update',
  'staff.delete',
  'staff.suspend',
  'rescues.update',
  'staff.admin.manage',
  // Billing is for rescue admins only (#2357); the rescue's own scope is checked by the handler.
  'rescue.billing.read',
  'rescue.billing.manage',
];

const FULL_STAFF_ROLE = 'rescue_staff';

export const withRescueAdminPermissions = (
  permissions: readonly string[],
  roles: readonly string[],
  isRescueAdmin: boolean
): string[] =>
  isRescueAdmin && roles.includes(FULL_STAFF_ROLE)
    ? [...new Set([...permissions, ...RESCUE_ADMIN_PERMISSIONS])]
    : [...permissions];

// The permissions the authenticate middleware stamped on this request (auth's own set plus the
// rescue admin ones it derived). The middleware strips any client-supplied value first, so this is
// trustworthy. Used to tell a signed-in user what they can do: auth's GetMe and permission
// listing know nothing of the derived ones.
export const stampedPermissions = (headers: Record<string, unknown>): string[] => {
  const raw = headers['x-user-permissions'];
  return typeof raw === 'string' ? raw.split(',').filter(Boolean) : [];
};

export const mergePermissions = (...lists: ReadonlyArray<readonly string[]>): string[] => [
  ...new Set(lists.flat()),
];
