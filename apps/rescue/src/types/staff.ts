export interface StaffMember {
  id: string;
  userId: string;
  rescueId: string;
  firstName: string;
  lastName: string;
  email: string;
  title: string;
  isVerified: boolean;
  // Rescue admins manage billing, staff and settings (#2451).
  isAdmin: boolean;
  addedAt: string;
}

export interface NewStaffMember {
  userId: string;
  title?: string;
}
