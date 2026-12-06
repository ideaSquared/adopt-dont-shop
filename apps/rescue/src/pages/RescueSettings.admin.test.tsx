import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderWithProviders, screen } from '../test-utils';

/**
 * Only a rescue admin changes the rescue's settings (#2451). Other staff are told why and who
 * to ask, instead of a bare "Access Denied".
 */

const { useStaffMock, canEditRef } = vi.hoisted(() => ({
  useStaffMock: vi.fn(),
  canEditRef: { current: false },
}));

vi.mock('../hooks/useStaff', () => ({ useStaff: useStaffMock }));
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({ user: { userId: 'u1' } }),
  useHasPermission: () => ({ allowed: canEditRef.current, isLoading: false, error: null }),
}));
vi.mock('../services/libraryServices', () => ({
  apiService: {
    get: vi
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          url.includes('/staff/me')
            ? { data: { rescueId: 'r1' } }
            : { data: { rescueId: 'r1', name: 'Test Rescue', settings: {} } }
        )
      ),
    put: vi.fn(),
  },
  rescueService: { updateAdoptionPolicies: vi.fn() },
}));

import RescueSettings from './RescueSettings';

const admin = {
  id: 's1',
  userId: 'u2',
  rescueId: 'r1',
  firstName: 'Sarah',
  lastName: 'Johnson',
  email: 'sarah@rescue.org',
  title: 'Manager',
  isVerified: true,
  isAdmin: true,
  addedAt: '2024-01-01',
};

describe('RescueSettings: admin only', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStaffMock.mockReturnValue({ staff: [admin] });
  });

  it('tells staff who are not admins who can change the settings', async () => {
    canEditRef.current = false;

    renderWithProviders(<RescueSettings />);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Only rescue admins can change the rescue's settings. Ask Sarah Johnson."
    );
    expect(screen.queryByRole('tab', { name: 'Adoption Policies' })).not.toBeInTheDocument();
    expect(screen.queryByText('Access Denied')).not.toBeInTheDocument();
  });

  it('shows admins the settings, with no notice', async () => {
    canEditRef.current = true;

    renderWithProviders(<RescueSettings />);

    expect(await screen.findByRole('tab', { name: 'Adoption Policies' })).toBeInTheDocument();
    expect(screen.queryByText(/only rescue admins can/i)).not.toBeInTheDocument();
  });
});
