import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderWithProviders, screen, fireEvent, waitFor } from '../test-utils';

/**
 * Rescue admins on the staff screen (#2451): who is an admin, promoting and demoting, and what
 * everyone else sees instead of the controls they cannot use.
 */

const person = (userId: string, firstName: string, isAdmin: boolean) => ({
  id: `staff-${userId}`,
  userId,
  rescueId: 'rescue-1',
  firstName,
  lastName: 'Smith',
  email: `${firstName.toLowerCase()}@rescue.org`,
  title: 'Staff',
  isVerified: true,
  isAdmin,
  addedAt: '2024-01-01',
});

const { useStaffMock, setStaffAdminMock, confirmMock, toastMock, permissionsRef } = vi.hoisted(
  () => ({
    useStaffMock: vi.fn(),
    setStaffAdminMock: vi.fn(),
    confirmMock: vi.fn(),
    toastMock: { success: vi.fn(), error: vi.fn() },
    permissionsRef: { current: [] as string[] },
  })
);

// Real components, with the confirmation answered by the test and the toasts recorded.
vi.mock('@adopt-dont-shop/lib.components', async importOriginal => ({
  ...(await importOriginal<typeof import('@adopt-dont-shop/lib.components')>()),
  toast: toastMock,
  useConfirm: () => ({
    isOpen: false,
    confirm: confirmMock,
    confirmProps: {
      isOpen: false,
      onClose: () => undefined,
      onConfirm: () => undefined,
      message: '',
    },
  }),
  ConfirmDialog: () => null,
}));
vi.mock('../hooks/useStaff', () => ({ useStaff: useStaffMock }));
vi.mock('../hooks/useRescuePlan', () => ({ useRescuePlan: () => ({ staffLimitReached: false }) }));
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({ user: { userId: 'u1' } }),
  useHasPermission: (permission: string) => ({
    allowed: permissionsRef.current.includes(permission),
    isLoading: false,
    error: null,
  }),
}));
vi.mock('../services/libraryServices', () => ({
  invitationService: {
    getPendingInvitations: vi.fn().mockResolvedValue([]),
    sendInvitation: vi.fn(),
    cancelInvitation: vi.fn(),
  },
}));

import StaffManagement from './StaffManagement';

const ADMIN_PERMISSIONS = [
  'staff.create',
  'staff.update',
  'staff.delete',
  'staff.admin.manage',
  'staff.read',
];

const staffState = (staff: ReturnType<typeof person>[]) => ({
  staff,
  loading: false,
  error: null,
  refetch: vi.fn(),
  removeStaffMember: vi.fn(),
  updateStaffMember: vi.fn(),
  setStaffAdmin: setStaffAdminMock,
});

describe('StaffManagement: rescue admins', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setStaffAdminMock.mockResolvedValue(undefined);
    confirmMock.mockResolvedValue(true);
  });

  describe('as a rescue admin', () => {
    beforeEach(() => {
      permissionsRef.current = ADMIN_PERMISSIONS;
    });

    it('promotes a member and says so', async () => {
      useStaffMock.mockReturnValue(
        staffState([person('u1', 'Sarah', true), person('u2', 'Bob', false)])
      );

      renderWithProviders(<StaffManagement />);
      fireEvent.click(screen.getByRole('button', { name: 'Make Bob Smith an admin' }));

      await waitFor(() => expect(setStaffAdminMock).toHaveBeenCalledWith('u2', true, 'rescue-1'));
      await waitFor(() =>
        expect(toastMock.success).toHaveBeenCalledWith('Bob Smith is now an admin.')
      );
    });

    it('removes admin rights after confirmation when another admin remains', async () => {
      useStaffMock.mockReturnValue(
        staffState([person('u1', 'Sarah', true), person('u2', 'Bob', true)])
      );

      renderWithProviders(<StaffManagement />);
      fireEvent.click(screen.getByRole('button', { name: 'Remove admin rights from Bob Smith' }));

      await waitFor(() => expect(setStaffAdminMock).toHaveBeenCalledWith('u2', false, 'rescue-1'));
      expect(confirmMock).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Remove admin rights?' })
      );
      await waitFor(() =>
        expect(toastMock.success).toHaveBeenCalledWith('Bob Smith is no longer an admin.')
      );
    });

    it('does not remove anyone’s rights when the confirmation is dismissed', async () => {
      useStaffMock.mockReturnValue(
        staffState([person('u1', 'Sarah', true), person('u2', 'Bob', true)])
      );

      confirmMock.mockResolvedValue(false);

      renderWithProviders(<StaffManagement />);
      fireEvent.click(screen.getByRole('button', { name: 'Remove admin rights from Bob Smith' }));

      await waitFor(() => expect(confirmMock).toHaveBeenCalled());
      expect(setStaffAdminMock).not.toHaveBeenCalled();
    });

    it('shows the reason when the server refuses, such as a volunteer being made admin', async () => {
      setStaffAdminMock.mockRejectedValue(new Error('Volunteers cannot be rescue admins'));
      useStaffMock.mockReturnValue(
        staffState([person('u1', 'Sarah', true), person('u2', 'Bob', false)])
      );

      renderWithProviders(<StaffManagement />);
      fireEvent.click(screen.getByRole('button', { name: 'Make Bob Smith an admin' }));

      await waitFor(() =>
        expect(toastMock.error).toHaveBeenCalledWith('Volunteers cannot be rescue admins')
      );
    });

    it('does not show the admin-only notice', () => {
      useStaffMock.mockReturnValue(staffState([person('u1', 'Sarah', true)]));

      renderWithProviders(<StaffManagement />);

      expect(screen.queryByText(/only rescue admins can/i)).not.toBeInTheDocument();
    });
  });

  describe('as staff who are not admins', () => {
    beforeEach(() => {
      permissionsRef.current = ['staff.read'];
    });

    it('sees who the admins are, with no controls they cannot use', () => {
      useStaffMock.mockReturnValue(
        staffState([person('u2', 'Bob', true), person('u1', 'Sarah', false)])
      );

      renderWithProviders(<StaffManagement />);

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Only rescue admins can invite, edit or remove staff. Ask Bob Smith.'
      );
      expect(screen.queryByRole('button', { name: 'Invite Staff Member' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /admin/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^remove/i })).not.toBeInTheDocument();
    });

    it('still sees the team and who is an admin', () => {
      useStaffMock.mockReturnValue(
        staffState([person('u2', 'Bob', true), person('u1', 'Sarah', false)])
      );

      renderWithProviders(<StaffManagement />);

      expect(screen.getByText('Bob Smith')).toBeInTheDocument();
      expect(screen.getAllByText('Admin')).toHaveLength(1);
    });
  });
});
