import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '../../test-utils';
import type { StaffMember } from '../../types/staff';
import StaffList from './StaffList';

/**
 * Behaviour tests for the staff list and its rows. A rescue admin can edit and
 * remove colleagues, but never themselves.
 */
const member = (overrides: Partial<StaffMember> = {}): StaffMember => ({
  id: 's1',
  userId: 'su1',
  rescueId: 'r1',
  firstName: 'Sarah',
  lastName: 'Johnson',
  email: 'sarah@rescue.org',
  title: 'Manager',
  isVerified: true,
  isAdmin: false,
  addedAt: '2024-01-01',
  ...overrides,
});

describe('StaffList', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('shows a loading state while staff are being fetched', () => {
    render(<StaffList staff={[]} loading />);
    expect(screen.getByText('Loading staff members...')).toBeInTheDocument();
  });

  it('shows an empty state when the rescue has no staff', () => {
    render(<StaffList staff={[]} />);
    expect(screen.getByText('No Staff Members')).toBeInTheDocument();
  });

  it('renders a card per staff member with name, title and email', () => {
    render(
      <StaffList
        staff={[
          member(),
          member({
            id: 's2',
            userId: 'su2',
            firstName: 'Bob',
            lastName: 'Lee',
            title: 'Volunteer',
            email: 'bob@rescue.org',
          }),
        ]}
      />
    );

    expect(screen.getByText('Sarah Johnson')).toBeInTheDocument();
    expect(screen.getByText('Bob Lee')).toBeInTheDocument();
    expect(screen.getByText('Manager')).toBeInTheDocument();
    expect(screen.getByText('Volunteer')).toBeInTheDocument();
    expect(screen.getByText('sarah@rescue.org')).toBeInTheDocument();
  });

  it('identifies staff by name, not by their raw user id', () => {
    render(<StaffList staff={[member()]} />);

    expect(screen.getByText('Sarah Johnson')).toBeInTheDocument();
    expect(screen.queryByText('su1')).not.toBeInTheDocument();
  });

  it('invokes the remove handler for another member when permitted', () => {
    const onRemove = vi.fn();
    render(<StaffList staff={[member()]} canRemove onRemove={onRemove} />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Sarah Johnson' }));

    expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }));
  });

  it('offers no remove button without permission', () => {
    render(<StaffList staff={[member()]} />);

    expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
  });

  it('hides the remove action for the current user to prevent self-removal', () => {
    render(<StaffList staff={[member({ userId: 'me' })]} canRemove currentUserId="me" />);

    expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
  });

  it("invokes the edit handler for another member's title when permitted", () => {
    const onEdit = vi.fn();
    render(<StaffList staff={[member()]} canEdit onEdit={onEdit} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit Sarah Johnson' }));

    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }));
  });

  it('offers no edit button without permission or for the current user', () => {
    render(
      <StaffList
        staff={[member({ id: 's1' }), member({ id: 's2', userId: 'me', firstName: 'Me' })]}
        canEdit={false}
        currentUserId="me"
      />
    );
    expect(screen.queryByRole('button', { name: /^edit/i })).not.toBeInTheDocument();
  });

  it('hides the edit action for the current user even with permission', () => {
    render(<StaffList staff={[member({ userId: 'me' })]} canEdit currentUserId="me" />);

    expect(screen.queryByRole('button', { name: /^edit/i })).not.toBeInTheDocument();
  });

  describe('rescue admins', () => {
    it('marks the admins so everyone can see who to ask', () => {
      render(
        <StaffList
          staff={[member({ isAdmin: true }), member({ id: 's2', userId: 'su2', firstName: 'Bob' })]}
        />
      );

      expect(screen.getAllByText('Admin')).toHaveLength(1);
    });

    it('offers no admin controls without the permission', () => {
      render(<StaffList staff={[member()]} />);

      expect(screen.queryByRole('button', { name: /admin/i })).not.toBeInTheDocument();
    });

    it('lets an admin make another member an admin', () => {
      const onToggleAdmin = vi.fn();
      render(<StaffList staff={[member()]} canManageAdmin onToggleAdmin={onToggleAdmin} />);

      fireEvent.click(screen.getByRole('button', { name: 'Make Sarah Johnson an admin' }));

      expect(onToggleAdmin).toHaveBeenCalledWith(expect.objectContaining({ userId: 'su1' }));
    });

    it('lets an admin remove admin rights while another admin remains', () => {
      const onToggleAdmin = vi.fn();
      render(
        <StaffList
          staff={[member({ isAdmin: true }), member({ id: 's2', userId: 'su2', isAdmin: true })]}
          canManageAdmin
          onToggleAdmin={onToggleAdmin}
        />
      );

      const buttons = screen.getAllByRole('button', {
        name: 'Remove admin rights from Sarah Johnson',
      });
      fireEvent.click(buttons[0]);

      expect(onToggleAdmin).toHaveBeenCalledWith(expect.objectContaining({ userId: 'su1' }));
    });

    it('explains why the only admin cannot be demoted', () => {
      render(
        <StaffList staff={[member({ isAdmin: true })]} canManageAdmin onToggleAdmin={vi.fn()} />
      );

      const button = screen.getByRole('button', {
        name: 'Remove admin rights from Sarah Johnson',
      });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(/every rescue needs at least one admin/i);
    });

    it('lets people change their own admin rights, unlike edit and remove', () => {
      render(
        <StaffList
          staff={[member({ userId: 'me' }), member({ id: 's2', userId: 'su2', isAdmin: true })]}
          canManageAdmin
          onToggleAdmin={vi.fn()}
          currentUserId="me"
        />
      );

      expect(screen.getByRole('button', { name: 'Make Sarah Johnson an admin' })).toBeEnabled();
    });
  });
});
