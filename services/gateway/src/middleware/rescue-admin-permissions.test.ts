import { describe, expect, it } from 'vitest';

import {
  mergePermissions,
  RESCUE_ADMIN_PERMISSIONS,
  stampedPermissions,
  withRescueAdminPermissions,
} from './rescue-admin-permissions.js';

describe('RESCUE_ADMIN_PERMISSIONS', () => {
  // Pinned: the same five grants are removed from the rescue_staff role by auth migration 045,
  // staff.admin.manage is the permission SetStaffAdmin checks, and the two billing permissions are
  // the ones the billing RPCs check (#2357). If these drift, admins either lose a control or
  // non-admins keep one.
  it('is exactly the staff management, rescue settings and billing permissions', () => {
    expect([...RESCUE_ADMIN_PERMISSIONS].sort()).toEqual(
      [
        'rescue.billing.manage',
        'rescue.billing.read',
        'rescues.update',
        'staff.admin.manage',
        'staff.create',
        'staff.delete',
        'staff.suspend',
        'staff.update',
      ].sort()
    );
  });
});

describe('withRescueAdminPermissions', () => {
  const base = ['pets.read', 'staff.read'];

  it('adds the admin permissions for an admin who is full rescue staff', () => {
    const result = withRescueAdminPermissions(base, ['rescue_staff'], true);
    expect(result).toEqual(expect.arrayContaining([...base, ...RESCUE_ADMIN_PERMISSIONS]));
  });

  it('gives an admin the rescue-scoped billing permissions', () => {
    const result = withRescueAdminPermissions(base, ['rescue_staff'], true);
    expect(result).toEqual(
      expect.arrayContaining(['rescue.billing.read', 'rescue.billing.manage'])
    );
  });

  it.each([
    ['not an admin', ['rescue_staff'], false],
    ['a volunteer flagged as admin', ['rescue_volunteer'], true],
    ['an adopter flagged as admin', ['adopter'], true],
    ['a platform admin flagged as admin', ['admin'], true],
    ['no roles', [], true],
  ])('adds nothing for %s', (_name, roles, isAdmin) => {
    expect(withRescueAdminPermissions(base, roles, isAdmin)).toEqual(base);
  });

  // A platform admin's own permissions no longer stand in for billing: only a rescue admin holds
  // the billing permissions, and only for their own rescue.
  it.each([['rescue_staff'], ['rescue_volunteer'], ['admin'], ['super_admin']])(
    'never gives billing to a user with the %s role unless they are rescue staff and an admin',
    role => {
      const platformAdminPermissions = ['admin.dashboard', 'admin.system_settings'];
      const result = withRescueAdminPermissions(platformAdminPermissions, [role], false);
      expect(result).not.toContain('rescue.billing.read');
      expect(result).not.toContain('rescue.billing.manage');
    }
  );

  it('does not duplicate permissions the principal already holds', () => {
    const result = withRescueAdminPermissions(['staff.create'], ['rescue_staff'], true);
    expect(result.filter(p => p === 'staff.create')).toHaveLength(1);
  });

  it('returns a new array and leaves the input alone', () => {
    const input = ['pets.read'];
    const result = withRescueAdminPermissions(input, ['rescue_staff'], false);
    expect(result).not.toBe(input);
    expect(input).toEqual(['pets.read']);
  });
});

describe('stampedPermissions', () => {
  it('reads the comma-separated header the middleware stamped', () => {
    expect(stampedPermissions({ 'x-user-permissions': 'a,b,,c' })).toEqual(['a', 'b', 'c']);
  });

  it.each([[{}], [{ 'x-user-permissions': '' }], [{ 'x-user-permissions': ['a'] }]])(
    'is empty when the header is missing, empty or not a string (%j)',
    headers => {
      expect(stampedPermissions(headers)).toEqual([]);
    }
  );
});

describe('mergePermissions', () => {
  it('unions the lists without duplicates', () => {
    expect(mergePermissions(['a', 'b'], ['b', 'c'])).toEqual(['a', 'b', 'c']);
  });
});
