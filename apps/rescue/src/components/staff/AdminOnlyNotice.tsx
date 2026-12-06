import React from 'react';
import { Alert } from '@adopt-dont-shop/lib.components';
import { useStaff } from '../../hooks/useStaff';

type AdminOnlyNoticeProps = {
  // Finishes "Only rescue admins can ...", for example "invite, edit or remove staff".
  action: string;
};

const joinNames = (names: string[]): string =>
  names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;

/**
 * Tells staff who are not admins why a control is missing and who can do it for them.
 * Names only: staff already see each other's details, and this adds no email addresses.
 */
const AdminOnlyNotice: React.FC<AdminOnlyNoticeProps> = ({ action }) => {
  const { staff } = useStaff();
  const adminNames = staff
    .filter(member => member.isAdmin)
    .map(member => `${member.firstName} ${member.lastName}`);

  return (
    <Alert variant="info">
      Only rescue admins can {action}.{adminNames.length > 0 && ` Ask ${joinNames(adminNames)}.`}
    </Alert>
  );
};

export default AdminOnlyNotice;
