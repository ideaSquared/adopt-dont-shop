import { test, expect } from '../../fixtures';
import { loginAccountViaApi, type Account } from '../../helpers/accounts';
import { uniqueEmail } from '../../helpers/factories';
import { deleteWithCsrf, patchWithCsrf, postWithCsrf, putWithCsrf } from '../../helpers/seeds';
import { createRescueWithOwner, inviteAndAcceptStaff } from '../../helpers/throwaway-rescue';

/**
 * #2451: only a rescue admin can manage staff and change the rescue's settings.
 *
 * A rescue's first member to join is its admin (the owner of a throwaway rescue); anyone who
 * joins later is full staff but not an admin. Each test runs on a rescue of its own, so changing
 * who is an admin leaves the shared seeded rescue alone. These are API checks: the server is the
 * barrier, not the hidden button.
 */
test.describe('the rescue admin role', () => {
  // Creating a rescue and its staff accepts invitations, which the gateway rate limits
  // (10 a minute per IP, shared with every other spec); a retry can wait out the window.
  test.describe.configure({ timeout: 180_000 });

  const meOf = async (account: Account) => {
    const api = await loginAccountViaApi(account);
    try {
      const staff = (await (await api.context.get('/api/v1/staff/me')).json()) as {
        data: { userId: string };
      };
      const auth = (await (await api.context.get('/api/v1/auth/me')).json()) as {
        permissions: string[];
      };
      return { userId: staff.data.userId, permissions: auth.permissions };
    } finally {
      await api.dispose();
    }
  };

  const invitation = (rescueId: string) => ({
    url: `/api/v1/rescues/${rescueId}/invitations`,
    data: { email: uniqueEmail('admin-role-invitee'), title: 'Volunteer' },
  });

  test('the first member to join is an admin and a later member is not', async ({ apiAs }) => {
    const adminApi = await apiAs('admin');
    const rescue = await createRescueWithOwner(adminApi, 'AdminFirst');
    const staff = await inviteAndAcceptStaff(adminApi, rescue.rescueId, {
      title: 'Kennel Coordinator',
      label: 'adminrole-later',
    });

    const owner = await meOf(rescue.owner);
    const later = await meOf(staff);

    expect(owner.permissions).toEqual(
      expect.arrayContaining([
        'staff.admin.manage',
        'staff.create',
        'rescues.update',
        'rescue.billing.read',
        'rescue.billing.manage',
      ])
    );
    expect(later.permissions).not.toContain('staff.admin.manage');
    expect(later.permissions).not.toContain('staff.create');
    expect(later.permissions).not.toContain('rescues.update');
    expect(later.permissions).not.toContain('rescue.billing.read');
    expect(later.permissions).not.toContain('rescue.billing.manage');
  });

  test('full staff who are not admins are refused staff management and settings changes', async ({
    apiAs,
  }) => {
    const adminApi = await apiAs('admin');
    const rescue = await createRescueWithOwner(adminApi, 'AdminRefused');
    const staff = await inviteAndAcceptStaff(adminApi, rescue.rescueId, {
      title: 'Kennel Coordinator',
      label: 'adminrole-refused',
    });
    const owner = await meOf(rescue.owner);
    const staffApi = await loginAccountViaApi(staff);
    try {
      const invite = invitation(rescue.rescueId);
      expect((await postWithCsrf(staffApi.context, invite.url, invite.data)).status()).toBe(403);
      expect(
        (
          await putWithCsrf(
            staffApi.context,
            `/api/v1/rescues/${rescue.rescueId}/staff/${owner.userId}`,
            { title: 'Not allowed' }
          )
        ).status()
      ).toBe(403);
      expect(
        (
          await deleteWithCsrf(
            staffApi.context,
            `/api/v1/rescues/${rescue.rescueId}/staff/${owner.userId}`
          )
        ).status()
      ).toBe(403);
      expect(
        (
          await putWithCsrf(
            staffApi.context,
            `/api/v1/rescues/${rescue.rescueId}/adoption-policies`,
            { requireHomeVisit: false }
          )
        ).status()
      ).toBe(403);
      expect(
        (
          await patchWithCsrf(
            staffApi.context,
            `/api/v1/rescues/${rescue.rescueId}/staff/${owner.userId}/admin`,
            { isAdmin: false }
          )
        ).status()
      ).toBe(403);

      // They can still read: the team list is visible to every full staff member.
      expect(
        (await staffApi.context.get(`/api/v1/rescues/${rescue.rescueId}/staff`)).status()
      ).toBe(200);
    } finally {
      await staffApi.dispose();
    }
  });

  test('an admin can do what a non-admin cannot', async ({ apiAs }) => {
    const adminApi = await apiAs('admin');
    const rescue = await createRescueWithOwner(adminApi, 'AdminAllowed');
    const ownerApi = await loginAccountViaApi(rescue.owner);
    try {
      const invite = invitation(rescue.rescueId);
      expect((await postWithCsrf(ownerApi.context, invite.url, invite.data)).status()).toBe(201);
      expect(
        (
          await putWithCsrf(
            ownerApi.context,
            `/api/v1/rescues/${rescue.rescueId}/adoption-policies`,
            { requireHomeVisit: false }
          )
        ).status()
      ).toBe(200);
    } finally {
      await ownerApi.dispose();
    }
  });

  test('promoting a member gives them the admin controls at once, and demoting takes them away', async ({
    apiAs,
  }) => {
    const adminApi = await apiAs('admin');
    const rescue = await createRescueWithOwner(adminApi, 'AdminPromote');
    const staff = await inviteAndAcceptStaff(adminApi, rescue.rescueId, {
      title: 'Kennel Coordinator',
      label: 'adminrole-promote',
    });
    const member = await meOf(staff);
    const ownerApi = await loginAccountViaApi(rescue.owner);
    const staffApi = await loginAccountViaApi(staff);
    const adminPath = `/api/v1/rescues/${rescue.rescueId}/staff/${member.userId}/admin`;
    const tryInvite = async () => {
      const invite = invitation(rescue.rescueId);
      return (await postWithCsrf(staffApi.context, invite.url, invite.data)).status();
    };
    try {
      expect(await tryInvite()).toBe(403);

      expect((await patchWithCsrf(ownerApi.context, adminPath, { isAdmin: true })).status()).toBe(
        200
      );
      expect(await tryInvite()).toBe(201);

      expect((await patchWithCsrf(ownerApi.context, adminPath, { isAdmin: false })).status()).toBe(
        200
      );
      expect(await tryInvite()).toBe(403);
    } finally {
      await ownerApi.dispose();
      await staffApi.dispose();
    }
  });

  test('the last admin can be neither demoted nor removed', async ({ apiAs }) => {
    const adminApi = await apiAs('admin');
    const rescue = await createRescueWithOwner(adminApi, 'AdminLast');
    const owner = await meOf(rescue.owner);
    const ownerApi = await loginAccountViaApi(rescue.owner);
    try {
      const demoted = await patchWithCsrf(
        ownerApi.context,
        `/api/v1/rescues/${rescue.rescueId}/staff/${owner.userId}/admin`,
        { isAdmin: false }
      );
      expect(demoted.status()).toBe(409);

      const removed = await deleteWithCsrf(
        ownerApi.context,
        `/api/v1/rescues/${rescue.rescueId}/staff/${owner.userId}`
      );
      expect(removed.status()).toBe(409);
    } finally {
      await ownerApi.dispose();
    }
  });

  test('a platform admin can promote a member when the rescue needs one', async ({ apiAs }) => {
    const adminApi = await apiAs('admin');
    const rescue = await createRescueWithOwner(adminApi, 'AdminRecovery');
    const staff = await inviteAndAcceptStaff(adminApi, rescue.rescueId, {
      title: 'Kennel Coordinator',
      label: 'adminrole-recovery',
    });
    const member = await meOf(staff);

    const promoted = await patchWithCsrf(
      adminApi.context,
      `/api/v1/rescues/${rescue.rescueId}/staff/${member.userId}/admin`,
      { isAdmin: true }
    );

    expect(promoted.status()).toBe(200);
    expect((await meOf(staff)).permissions).toContain('staff.admin.manage');
  });
});
