import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '../../test-utils';

const { useStaffMock } = vi.hoisted(() => ({ useStaffMock: vi.fn() }));
vi.mock('../../hooks/useStaff', () => ({ useStaff: useStaffMock }));

import AdminOnlyNotice from './AdminOnlyNotice';

const person = (firstName: string, lastName: string, isAdmin: boolean) => ({
  id: `${firstName}-id`,
  userId: `${firstName}-user`,
  rescueId: 'r1',
  firstName,
  lastName,
  email: `${firstName.toLowerCase()}@rescue.org`,
  title: 'Staff',
  isVerified: true,
  isAdmin,
  addedAt: '2024-01-01',
});

describe('AdminOnlyNotice', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('says what only admins can do and names the admins to ask', () => {
    useStaffMock.mockReturnValue({
      staff: [
        person('Sarah', 'Johnson', true),
        person('Bob', 'Lee', false),
        person('Ana', 'Cruz', true),
      ],
    });

    render(<AdminOnlyNotice action="change the rescue's settings" />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      "Only rescue admins can change the rescue's settings. Ask Sarah Johnson or Ana Cruz."
    );
  });

  it('names a single admin', () => {
    useStaffMock.mockReturnValue({
      staff: [person('Sarah', 'Johnson', true), person('Bob', 'Lee', false)],
    });

    render(<AdminOnlyNotice action="invite staff" />);

    expect(screen.getByRole('alert')).toHaveTextContent('Ask Sarah Johnson.');
  });

  it('does not show anyone’s email address', () => {
    useStaffMock.mockReturnValue({ staff: [person('Sarah', 'Johnson', true)] });

    render(<AdminOnlyNotice action="invite staff" />);

    expect(screen.queryByText(/@rescue\.org/)).not.toBeInTheDocument();
  });

  it('still explains the rule while the admins are not known yet', () => {
    useStaffMock.mockReturnValue({ staff: [] });

    render(<AdminOnlyNotice action="invite staff" />);

    expect(screen.getByRole('alert')).toHaveTextContent('Only rescue admins can invite staff.');
    expect(screen.getByRole('alert')).not.toHaveTextContent('Ask');
  });
});
