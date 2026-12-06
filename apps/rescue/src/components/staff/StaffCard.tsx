import React from 'react';
import { Avatar, Badge, Button } from '@adopt-dont-shop/lib.components';
import { StaffMember } from '../../types/staff';
import * as styles from './StaffCard.css';

interface StaffCardProps {
  staffMember: StaffMember;
  onEdit?: (staffMember: StaffMember) => void;
  onRemove?: (staffMember: StaffMember) => void;
  onToggleAdmin?: (staffMember: StaffMember) => void;
  canEdit?: boolean;
  canRemove?: boolean;
  canManageAdmin?: boolean;
  // The only admin cannot be demoted: a rescue always needs one.
  isLastAdmin?: boolean;
}

const getInitials = (firstName: string, lastName: string) =>
  `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();

const StaffCard: React.FC<StaffCardProps> = ({
  staffMember,
  onEdit,
  onRemove,
  onToggleAdmin,
  canEdit = false,
  canRemove = false,
  canManageAdmin = false,
  isLastAdmin = false,
}) => {
  const fullName = `${staffMember.firstName} ${staffMember.lastName}`;
  const lastAdminNoteId = `last-admin-${staffMember.id}`;

  return (
    <li className={styles.cardContainer}>
      <Avatar
        name={fullName}
        initials={getInitials(staffMember.firstName, staffMember.lastName)}
        size="lg"
      />
      <div className={styles.staffInfo}>
        <h3 className={styles.staffName}>
          {fullName}
          {staffMember.isAdmin && (
            <>
              {' '}
              <Badge variant="primary" size="sm">
                Admin
              </Badge>
            </>
          )}
        </h3>
        <p className={styles.staffTitle}>{staffMember.title}</p>
        <p className={styles.staffEmail}>{staffMember.email}</p>
        {canManageAdmin && isLastAdmin && (
          <p id={lastAdminNoteId} className={styles.staffEmail}>
            Every rescue needs at least one admin. Make someone else an admin first.
          </p>
        )}
      </div>
      {(canEdit || canRemove || canManageAdmin) && (
        <div className={styles.actions}>
          {canManageAdmin && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onToggleAdmin?.(staffMember)}
              disabled={isLastAdmin}
              aria-describedby={isLastAdmin ? lastAdminNoteId : undefined}
              aria-label={
                staffMember.isAdmin
                  ? `Remove admin rights from ${fullName}`
                  : `Make ${fullName} an admin`
              }
            >
              {staffMember.isAdmin ? 'Remove admin' : 'Make admin'}
            </Button>
          )}
          {canEdit && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onEdit?.(staffMember)}
              aria-label={`Edit ${fullName}`}
            >
              Edit
            </Button>
          )}
          {canRemove && (
            <Button
              variant="danger"
              size="sm"
              onClick={() => onRemove?.(staffMember)}
              aria-label={`Remove ${fullName}`}
            >
              Remove
            </Button>
          )}
        </div>
      )}
    </li>
  );
};

export default StaffCard;
