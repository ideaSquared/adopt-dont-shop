import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { within } from '@testing-library/react';
import { renderWithProviders, screen } from '../test-utils';
import PlanPage from './PlanPage';

/**
 * The Plan page: which plan the rescue is on, how much of it is used, what
 * the other plans include, and the (placeholder) way to upgrade.
 */

const { getMyRescueIdMock, getRescueStaffMock, apiGetMock, getPetStatisticsMock } = vi.hoisted(
  () => ({
    getMyRescueIdMock: vi.fn(),
    getRescueStaffMock: vi.fn(),
    apiGetMock: vi.fn(),
    getPetStatisticsMock: vi.fn(),
  })
);

vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({ user: { userId: 'user-1' } }),
}));
vi.mock('../services/staffService', () => ({
  staffService: { getMyRescueId: getMyRescueIdMock, getRescueStaff: getRescueStaffMock },
}));
vi.mock('../services/libraryServices', () => ({ apiService: { get: apiGetMock } }));
vi.mock('@adopt-dont-shop/lib.pets', () => ({
  petManagementService: { getPetStatistics: getPetStatisticsMock },
}));

const petStats = (overrides: Record<string, number> = {}) => ({
  total: 30,
  available: 12,
  pending: 3,
  foster: 2,
  medicalHold: 1,
  behavioralHold: 0,
  adopted: 10,
  notAvailable: 1,
  deceased: 1,
  monthlyAdoptions: 0,
  averageDaysToAdoption: 0,
  ...overrides,
});

const rescueOn = (plan: string, planExpiresAt: string | null = null) =>
  apiGetMock.mockResolvedValue({ data: { plan, plan_expires_at: planExpiresAt } });

describe('PlanPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getMyRescueIdMock.mockResolvedValue('rescue-1');
    getRescueStaffMock.mockResolvedValue([{ id: 's1' }, { id: 's2' }, { id: 's3' }]);
    getPetStatisticsMock.mockResolvedValue(petStats());
    rescueOn('free');
  });

  it('shows the current plan and how much of each limit is used', async () => {
    renderWithProviders(<PlanPage />);

    const yourPlan = await screen.findByRole('region', { name: 'Your plan' });
    expect(within(yourPlan).getByText('Free')).toBeInTheDocument();
    // Adopted, deceased and not-available pets do not use a slot.
    expect(within(yourPlan).getByText('18 of 25 used')).toBeInTheDocument();
    expect(within(yourPlan).getByText('3 of 5 used')).toBeInTheDocument();
  });

  it('shows no limit on a plan that has none', async () => {
    rescueOn('professional');
    renderWithProviders(<PlanPage />);

    const yourPlan = await screen.findByRole('region', { name: 'Your plan' });
    expect(within(yourPlan).getByText('Professional')).toBeInTheDocument();
    expect(within(yourPlan).getByText('18 used, no limit')).toBeInTheDocument();
  });

  it('says when a paid plan ends', async () => {
    rescueOn('growth', '2099-03-05T00:00:00.000Z');
    renderWithProviders(<PlanPage />);

    expect(await screen.findByText(/Ends on 05\/03\/2099/)).toBeInTheDocument();
  });

  it('treats a paid plan that has ended as Free', async () => {
    rescueOn('professional', '2020-01-01T00:00:00.000Z');
    renderWithProviders(<PlanPage />);

    const yourPlan = await screen.findByRole('region', { name: 'Your plan' });
    expect(within(yourPlan).getByText('Free')).toBeInTheDocument();
    expect(within(yourPlan).getByText('18 of 25 used')).toBeInTheDocument();
  });

  it('compares the plans and marks the current one', async () => {
    renderWithProviders(<PlanPage />);

    const table = await screen.findByRole('table', { name: 'What each plan includes' });
    expect(
      within(table).getByRole('columnheader', { name: /Free.*Your plan/ })
    ).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Growth' })).toBeInTheDocument();
    const pets = within(table).getByRole('row', { name: /Active pet listings/ });
    expect(pets).toHaveTextContent('Up to 25');
    expect(pets).toHaveTextContent('Up to 100');
    expect(pets).toHaveTextContent('Unlimited');
  });

  it('tells the user that online upgrades are not available yet', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PlanPage />);

    await user.click(await screen.findByRole('button', { name: 'Upgrade to Growth' }));

    expect(await screen.findByText(/cannot change your plan here yet/i)).toBeInTheDocument();
  });

  it('offers a way to get in touch about the plan that is not available online yet', async () => {
    rescueOn('free');
    const user = userEvent.setup();
    renderWithProviders(<PlanPage />);

    await user.click(await screen.findByRole('button', { name: 'Upgrade to Growth' }));

    const link = await screen.findByRole('link', { name: 'Interested? Contact us' });
    expect(link).toHaveAttribute(
      'href',
      'mailto:privacy@adoptdontshop.app?subject=Interested%20in%20the%20Growth%20plan'
    );
  });

  it('offers no upgrade on the top plan', async () => {
    rescueOn('professional');
    renderWithProviders(<PlanPage />);

    await screen.findByRole('region', { name: 'Your plan' });
    expect(screen.queryByRole('button', { name: /Upgrade to/ })).not.toBeInTheDocument();
  });

  it('says so when the plan cannot be loaded', async () => {
    getMyRescueIdMock.mockRejectedValue(new Error('offline'));
    renderWithProviders(<PlanPage />);

    expect(await screen.findByText('Unable to load your plan')).toBeInTheDocument();
  });
});
