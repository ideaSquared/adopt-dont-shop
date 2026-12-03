import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, screen } from '../../test-utils';
import PlanFeatureGate from './PlanFeatureGate';

const { useRescuePlanMock } = vi.hoisted(() => ({ useRescuePlanMock: vi.fn() }));
vi.mock('../../hooks/useRescuePlan', () => ({ useRescuePlan: useRescuePlanMock }));

const onPlan = (plan: string | null) =>
  useRescuePlanMock.mockReturnValue({
    state: plan ? { plan, expiresAt: null, activePets: 0, staffSeats: 1 } : null,
    isLoading: false,
  });

const renderGate = () =>
  renderWithProviders(
    <PlanFeatureGate feature="analytics" title="Analytics">
      <p>Adoption charts</p>
    </PlanFeatureGate>
  );

describe('PlanFeatureGate', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows an upgrade prompt, not the page, on a plan without the feature', () => {
    onPlan('free');
    renderGate();

    expect(screen.queryByText('Adoption charts')).not.toBeInTheDocument();
    expect(screen.getByText(/Upgrade your plan to use analytics/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View plans' })).toHaveAttribute('href', '/plan');
  });

  it('shows the page on a plan that includes the feature', () => {
    onPlan('growth');
    renderGate();

    expect(screen.getByText('Adoption charts')).toBeInTheDocument();
  });

  it('shows the page when the plan could not be read', () => {
    onPlan(null);
    renderGate();

    expect(screen.getByText('Adoption charts')).toBeInTheDocument();
  });

  it('shows neither while the plan is loading', () => {
    useRescuePlanMock.mockReturnValue({ state: null, isLoading: true });
    renderGate();

    expect(screen.queryByText('Adoption charts')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View plans' })).not.toBeInTheDocument();
  });
});
