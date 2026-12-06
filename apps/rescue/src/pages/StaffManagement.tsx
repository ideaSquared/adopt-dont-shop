import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Button,
  ConfirmDialog,
  ErrorState,
  PageHeader,
  toast,
  useConfirm,
} from '@adopt-dont-shop/lib.components';
import {
  StaffList,
  StaffForm,
  InviteStaffModal,
  PendingInvitations,
  AdminOnlyNotice,
} from '../components/staff';
import { StaffMember, NewStaffMember } from '../types/staff';
import { useStaff } from '../hooks/useStaff';
import { useAuth, useHasPermission } from '@adopt-dont-shop/lib.auth';
import {
  STAFF_ADMIN_MANAGE,
  STAFF_CREATE,
  STAFF_DELETE,
  STAFF_UPDATE,
} from '@adopt-dont-shop/lib.permissions';
import { InvitationPayload, type PendingInvitation } from '@adopt-dont-shop/lib.invitations';
import { invitationService } from '../services/libraryServices';
import { pageHeaderCard, pageStack } from '../components/shared/page.css';
import PageSection from '../components/shared/PageSection';
import UpgradePrompt from '../components/plans/UpgradePrompt';
import { planLimitMessage } from '../components/plans/plan-catalogue';
import { useRescuePlan } from '../hooks/useRescuePlan';
import * as styles from './StaffManagement.css';

const NO_INVITATIONS: PendingInvitation[] = [];

const StaffManagement: React.FC = () => {
  const { user } = useAuth();
  // ADS-757: gate controls on permissions having loaded so they don't flash
  // hidden during the initial fetch.
  const { allowed: hasDeleteStaff, isLoading: deletePermLoading } = useHasPermission(STAFF_DELETE);
  const { allowed: hasEditStaff, isLoading: editPermLoading } = useHasPermission(STAFF_UPDATE);
  const { allowed: hasAddStaff, isLoading: addPermLoading } = useHasPermission(STAFF_CREATE);
  const { allowed: hasManageAdmin, isLoading: adminPermLoading } =
    useHasPermission(STAFF_ADMIN_MANAGE);
  const canDeleteStaff = hasDeleteStaff && !deletePermLoading;
  const canEditStaff = hasEditStaff && !editPermLoading;
  const canAddStaff = hasAddStaff && !addPermLoading;
  const canManageAdmin = hasManageAdmin && !adminPermLoading;
  const { staff, loading, error, refetch, removeStaffMember, updateStaffMember, setStaffAdmin } =
    useStaff();
  const { staffLimitReached } = useRescuePlan();

  // State for modals
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);

  const [actionLoading, setActionLoading] = useState(false);

  // ADS-586: confirm dialog for destructive staff/invitation actions.
  const { confirm, confirmProps } = useConfirm();

  // Get rescue ID from the current user's staff record
  const getRescueId = (): string => {
    if (staff.length > 0) {
      return staff[0].rescueId;
    }

    const currentUserStaff = staff.find(s => s.userId === user?.userId);
    if (currentUserStaff) {
      return currentUserStaff.rescueId;
    }

    throw new Error('Unable to determine rescue ID. Please refresh the page.');
  };

  // Pending invitations load once the rescue is known (it comes from the staff list).
  const queryClient = useQueryClient();
  const invitationsRescueId = staff[0]?.rescueId;
  const invitationsQuery = useQuery({
    queryKey: ['staff', 'invitations', invitationsRescueId],
    queryFn: async (): Promise<PendingInvitation[]> => {
      try {
        return await invitationService.getPendingInvitations(invitationsRescueId ?? '');
      } catch (err) {
        console.error('Failed to load pending invitations:', err);
        return [];
      }
    },
    enabled: invitationsRescueId !== undefined,
  });
  const pendingInvitations = invitationsQuery.data ?? NO_INVITATIONS;
  const invitationsLoading = invitationsQuery.isFetching;
  const reloadInvitations = () =>
    queryClient.invalidateQueries({ queryKey: ['staff', 'invitations'] });

  const sendInvitationMutation = useMutation({
    mutationFn: ({ rescueId, invitation }: { rescueId: string; invitation: InvitationPayload }) =>
      invitationService.sendInvitation(rescueId, invitation),
    onSuccess: reloadInvitations,
    onError: () => undefined,
  });
  const cancelInvitationMutation = useMutation({
    mutationFn: ({ rescueId, invitationId }: { rescueId: string; invitationId: number }) =>
      invitationService.cancelInvitation(rescueId, invitationId),
    onSuccess: reloadInvitations,
    onError: () => undefined,
  });

  const handleSendInvitation = async (invitation: InvitationPayload) => {
    setActionLoading(true);
    setInviteError(null);

    try {
      const rescueId = getRescueId();
      await sendInvitationMutation.mutateAsync({ rescueId, invitation });

      toast.success(`Invitation sent to ${invitation.email}!`);
      setShowInviteModal(false);
    } catch (error) {
      const message =
        planLimitMessage(error) ??
        (error instanceof Error ? error.message : 'Failed to send invitation');
      setInviteError(message);
      toast.error(message);
      throw error;
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancelInvitation = async (invitationId: number) => {
    const confirmed = await confirm({
      title: 'Cancel invitation?',
      message: 'Are you sure you want to cancel this invitation?',
      confirmText: 'Cancel invitation',
      cancelText: 'Keep invitation',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }

    setActionLoading(true);

    try {
      const rescueId = getRescueId();
      await cancelInvitationMutation.mutateAsync({ rescueId, invitationId });

      toast.success('Invitation cancelled successfully');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to cancel invitation');
    } finally {
      setActionLoading(false);
    }
  };

  const handleUpdateStaff = async (staffData: NewStaffMember) => {
    if (!editingStaff) {
      return;
    }

    setActionLoading(true);

    try {
      const rescueId = getRescueId();
      await updateStaffMember(editingStaff.userId, { title: staffData.title }, rescueId);
      setEditingStaff(null);
      toast.success('Staff member updated successfully!');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update staff member');
      throw error;
    } finally {
      setActionLoading(false);
    }
  };

  const handleRemoveStaff = async (staffMember: StaffMember) => {
    if (staffMember.userId === user?.userId) {
      toast.error(
        'You cannot remove yourself from the rescue. Please ask another admin to remove you.'
      );
      return;
    }

    const confirmed = await confirm({
      title: 'Remove staff member?',
      message: `Are you sure you want to remove ${staffMember.firstName} ${staffMember.lastName} from your staff? They will lose access to the rescue straight away. You can invite them again later.`,
      confirmText: 'Remove',
      cancelText: 'Cancel',
      variant: 'danger',
    });
    if (!confirmed) {
      return;
    }

    setActionLoading(true);

    try {
      const rescueId = getRescueId();
      await removeStaffMember(staffMember.userId, rescueId);
      toast.success('Staff member removed successfully!');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to remove staff member');
    } finally {
      setActionLoading(false);
    }
  };

  const handleToggleAdmin = async (staffMember: StaffMember) => {
    const name = `${staffMember.firstName} ${staffMember.lastName}`;
    const makeAdmin = !staffMember.isAdmin;

    if (!makeAdmin) {
      const confirmed = await confirm({
        title: 'Remove admin rights?',
        message: `${name} will no longer be able to manage billing, staff or the rescue's settings. They stay on your team.`,
        confirmText: 'Remove admin rights',
        cancelText: 'Keep as admin',
        variant: 'danger',
      });
      if (!confirmed) {
        return;
      }
    }

    setActionLoading(true);

    try {
      await setStaffAdmin(staffMember.userId, makeAdmin, getRescueId());
      toast.success(makeAdmin ? `${name} is now an admin.` : `${name} is no longer an admin.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to change admin rights');
    } finally {
      setActionLoading(false);
    }
  };

  const handleCloseForm = () => {
    setShowInviteModal(false);
    setInviteError(null);
    setEditingStaff(null);
  };

  if (error) {
    return (
      <div className={pageStack}>
        <PageHeader className={pageHeaderCard} title="Staff" />
        <ErrorState title="Unable to Load Staff" message={error} onRetry={refetch} />
      </div>
    );
  }

  return (
    <div className={pageStack}>
      <PageHeader
        className={pageHeaderCard}
        title="Staff"
        description="Invite people to help at your rescue, or remove people who no longer need access."
        actions={
          canAddStaff ? (
            <div className={styles.headerActions}>
              <Button
                variant="primary"
                size="lg"
                onClick={() => setShowInviteModal(true)}
                disabled={actionLoading}
              >
                Invite Staff Member
              </Button>
            </div>
          ) : undefined
        }
      />

      {!canAddStaff && !addPermLoading && <AdminOnlyNotice action="invite, edit or remove staff" />}

      {staffLimitReached && (
        <UpgradePrompt title="You have used all the staff seats on your plan">
          You cannot invite more people until you upgrade your plan, or remove someone who no longer
          needs access.
        </UpgradePrompt>
      )}

      {pendingInvitations.length > 0 && (
        <PageSection
          title="Pending Invitations"
          description="People you have invited who have not joined yet."
        >
          <PendingInvitations
            invitations={pendingInvitations}
            loading={invitationsLoading}
            onCancel={canDeleteStaff ? handleCancelInvitation : undefined}
            canCancel={canDeleteStaff}
          />
        </PageSection>
      )}

      <PageSection
        title="Your team"
        description="Everyone who currently has access to your rescue."
      >
        <StaffList
          staff={staff}
          loading={loading}
          onEdit={canEditStaff ? setEditingStaff : undefined}
          onRemove={canDeleteStaff ? handleRemoveStaff : undefined}
          onToggleAdmin={canManageAdmin ? handleToggleAdmin : undefined}
          canEdit={canEditStaff}
          canRemove={canDeleteStaff}
          canManageAdmin={canManageAdmin}
          currentUserId={user?.userId}
        />
      </PageSection>

      {showInviteModal && (
        <InviteStaffModal
          onSubmit={handleSendInvitation}
          onCancel={handleCloseForm}
          loading={actionLoading}
          submitError={inviteError}
        />
      )}

      {editingStaff && (
        <StaffForm
          initialStaff={editingStaff}
          onSubmit={handleUpdateStaff}
          onCancel={handleCloseForm}
          loading={actionLoading}
        />
      )}

      <ConfirmDialog {...confirmProps} />
    </div>
  );
};

export default StaffManagement;
