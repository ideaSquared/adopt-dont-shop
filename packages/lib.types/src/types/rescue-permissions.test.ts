import { describe, it, expect } from 'vitest';
import {
  PETS_VIEW,
  PETS_CREATE,
  APPLICATIONS_APPROVE,
  MODERATION_REPORTS_VIEW,
  MODERATION_USERS_SANCTION,
  ADMIN_SYSTEM_SETTINGS,
  FOSTER_CREATE,
  FOSTER_READ,
  FOSTER_REQUEST_SEND,
  FOSTER_UPDATE,
  RESCUE_BILLING_VIEW,
  RESCUE_BILLING_MANAGE,
  RESCUE_BILLING_APPLY_EVENT,
  RescuePermissions,
  RescuePermissionGroups,
} from './rescue-permissions';

describe('rescue permission constants', () => {
  it('use the resource.action permission string format', () => {
    expect(PETS_VIEW).toBe('pets.read');
    expect(PETS_CREATE).toBe('pets.create');
    expect(APPLICATIONS_APPROVE).toBe('applications.approve');
    expect(MODERATION_REPORTS_VIEW).toBe('moderation.reports.view');
    expect(MODERATION_USERS_SANCTION).toBe('moderation.users.sanction');
    expect(ADMIN_SYSTEM_SETTINGS).toBe('admin.system_settings');
  });

  it('names the foster permissions seeded for rescue staff', () => {
    expect(FOSTER_CREATE).toBe('foster.create');
    expect(FOSTER_READ).toBe('foster.read');
    expect(FOSTER_UPDATE).toBe('foster.update');
    expect(RescuePermissions.FOSTER_READ).toBe(FOSTER_READ);
  });

  it('gives rescue staff, but not volunteers, the placement request permission', () => {
    expect(FOSTER_REQUEST_SEND).toBe('foster.request.send');
    expect(RescuePermissions.FOSTER_REQUEST_SEND).toBe(FOSTER_REQUEST_SEND);
    expect(RescuePermissionGroups.RESCUE_STAFF).toContain(FOSTER_REQUEST_SEND);
    expect(RescuePermissionGroups.RESCUE_MANAGER).toContain(FOSTER_REQUEST_SEND);
    expect(RescuePermissionGroups.VOLUNTEER).not.toContain(FOSTER_REQUEST_SEND);
  });
});

describe('RescuePermissions group', () => {
  it('collects the individual permission constants', () => {
    expect(RescuePermissions.PETS_VIEW).toBe(PETS_VIEW);
    expect(RescuePermissions.ADMIN_SYSTEM_SETTINGS).toBe(ADMIN_SYSTEM_SETTINGS);
  });

  it('every value is a non-empty permission string', () => {
    const values = Object.values(RescuePermissions);
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) {
      expect(typeof value).toBe('string');
      expect(value).toContain('.');
    }
  });
});

describe('RescuePermissionGroups', () => {
  it('grants RESCUE_ADMIN the full set of rescue permissions', () => {
    expect(RescuePermissionGroups.RESCUE_ADMIN).toEqual(Object.values(RescuePermissions));
  });

  it('orders capability by role: admin >= manager >= staff >= volunteer', () => {
    const admin = RescuePermissionGroups.RESCUE_ADMIN.length;
    const manager = RescuePermissionGroups.RESCUE_MANAGER.length;
    const staff = RescuePermissionGroups.RESCUE_STAFF.length;
    const volunteer = RescuePermissionGroups.VOLUNTEER.length;
    expect(admin).toBeGreaterThan(manager);
    expect(manager).toBeGreaterThan(staff);
    expect(staff).toBeGreaterThan(volunteer);
  });

  it('gives the volunteer role only read-style permissions plus conducting assigned home visits', () => {
    expect(RescuePermissionGroups.VOLUNTEER).toEqual([
      'pets.read',
      'admin.reports',
      'notifications.read',
      'home_visits.conduct',
    ]);
  });

  it('keeps every group as a subset of the admin group', () => {
    const all = new Set<string>(RescuePermissionGroups.RESCUE_ADMIN);
    for (const group of [
      RescuePermissionGroups.RESCUE_MANAGER,
      RescuePermissionGroups.RESCUE_STAFF,
      RescuePermissionGroups.VOLUNTEER,
    ]) {
      for (const permission of group) {
        expect(all.has(permission)).toBe(true);
      }
    }
  });
});

describe('rescue billing permissions (#2357)', () => {
  it('have their own rescue-scoped strings', () => {
    expect(RESCUE_BILLING_VIEW).toBe('rescue.billing.read');
    expect(RESCUE_BILLING_MANAGE).toBe('rescue.billing.manage');
  });

  it('are not platform-admin permissions in disguise', () => {
    const platformAdminPermissions = ['admin.dashboard', 'admin.system_settings'];

    expect(platformAdminPermissions).not.toContain(RESCUE_BILLING_VIEW);
    expect(platformAdminPermissions).not.toContain(RESCUE_BILLING_MANAGE);
  });

  it('are distinct from each other and from the billing event permission', () => {
    expect(
      new Set([RESCUE_BILLING_VIEW, RESCUE_BILLING_MANAGE, RESCUE_BILLING_APPLY_EVENT]).size
    ).toBe(3);
  });

  it('are collected with the rescue permissions', () => {
    expect(Object.values(RescuePermissions)).toEqual(
      expect.arrayContaining([RESCUE_BILLING_VIEW, RESCUE_BILLING_MANAGE])
    );
  });
});
