import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, screen, waitFor } from '../test-utils';

/**
 * The Plan page with billing on (#2364): the upgrade flow for the people who may pay, who to ask
 * for everyone else, the failed-payment banner, and how a checkout went when the person comes back.
 */

const { apiGetMock, gatesRef, permissionsRef, catalogueRef } = vi.hoisted(() => ({
  apiGetMock: vi.fn(),
  gatesRef: { current: new Set<string>() },
  permissionsRef: { current: new Set<string>() },
  catalogueRef: { current: undefined as unknown },
}));

vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({ user: { userId: 'user-1' } }),
  useHasPermission: (permission: string) => ({
    allowed: permissionsRef.current.has(permission),
    isLoading: false,
    error: null,
  }),
}));
vi.mock('@adopt-dont-shop/lib.feature-flags', () => ({
  useFeatureGate: (gate: string) => ({ value: gatesRef.current.has(gate) }),
}));
vi.mock('@adopt-dont-shop/lib.types', async importOriginal => {
  const actual = await importOriginal<typeof import('@adopt-dont-shop/lib.types')>();
  return {
    ...actual,
    get PLAN_CATALOGUE() {
      return catalogueRef.current ?? actual.PLAN_CATALOGUE;
    },
  };
});
vi.mock('../services/staffService', () => ({
  staffService: {
    getMyRescueId: vi.fn().mockResolvedValue('rescue-1'),
    getRescueStaff: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('../services/libraryServices', () => ({ apiService: { get: apiGetMock, post: vi.fn() } }));
vi.mock('@adopt-dont-shop/lib.pets', () => ({
  petManagementService: {
    getPetStatistics: vi.fn().mockResolvedValue({
      available: 4,
      pending: 0,
      foster: 0,
      medicalHold: 0,
      behavioralHold: 0,
    }),
  },
}));

import PlanPage from './PlanPage';

// Obviously fake prices: the real catalogue has none yet.
const PRICED = [
  { planKey: 'free', status: 'published', pricing: null },
  { planKey: 'growth', status: 'published', pricing: { amountPence: 1234, interval: 'month' } },
  {
    planKey: 'professional',
    status: 'published',
    pricing: { amountPence: 4321, interval: 'month' },
  },
];

const FUTURE = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
const PAST = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

const billingStatus = (overrides: Record<string, unknown> = {}) => ({
  status: 'active',
  currentPeriodEnd: FUTURE,
  cancelAtPeriodEnd: false,
  pendingPlan: null,
  planEndsAt: null,
  ...overrides,
});

const serve = (status: Record<string, unknown> = billingStatus()) =>
  apiGetMock.mockImplementation(async (url: string) =>
    url.endsWith('/billing')
      ? { success: true, data: status }
      : { data: { plan: 'free', plan_expires_at: null } }
  );

const billingRequests = () =>
  apiGetMock.mock.calls.filter(([url]) => String(url).endsWith('/billing'));

describe('PlanPage with billing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    gatesRef.current = new Set();
    permissionsRef.current = new Set();
    catalogueRef.current = undefined;
    window.history.pushState({}, '', '/plan');
    serve();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('with the gate off', () => {
    it('keeps today’s page: no upgrade controls, no billing request', async () => {
      permissionsRef.current = new Set(['rescue.billing.manage', 'rescue.billing.read']);
      catalogueRef.current = PRICED;
      renderWithProviders(<PlanPage />);

      await screen.findByRole('region', { name: 'Your plan' });
      expect(screen.queryByRole('button', { name: /Upgrade to/ })).not.toBeInTheDocument();
      expect(screen.queryByText(/billing period/i)).not.toBeInTheDocument();
      expect(billingRequests()).toHaveLength(0);
    });

    it('ignores a checkout result in the address', async () => {
      window.history.pushState({}, '', '/plan?checkout=success');
      renderWithProviders(<PlanPage />);

      await screen.findByRole('region', { name: 'Your plan' });
      expect(screen.queryByText(/checkout started/i)).not.toBeInTheDocument();
    });
  });

  describe('with the gate on', () => {
    beforeEach(() => {
      gatesRef.current = new Set(['rescue_billing_enabled']);
    });

    it('offers the upgrade to someone who may pay', async () => {
      permissionsRef.current = new Set(['rescue.billing.manage']);
      catalogueRef.current = PRICED;
      renderWithProviders(<PlanPage />);

      expect(
        await screen.findByRole('button', { name: 'Upgrade to Growth (£12.34 / month)' })
      ).toBeInTheDocument();
      expect(
        screen.getByText(/takes effect at the end of your billing period/i)
      ).toBeInTheDocument();
    });

    it('says upgrades are not open while no plan has a price', async () => {
      permissionsRef.current = new Set(['rescue.billing.manage']);
      renderWithProviders(<PlanPage />);

      expect(
        await screen.findByText(/upgrades will open once pricing is confirmed/i)
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Upgrade to/ })).not.toBeInTheDocument();
    });

    it('tells staff who may not pay that only admins can change the plan', async () => {
      catalogueRef.current = PRICED;
      renderWithProviders(<PlanPage />);

      expect(
        await screen.findByText(/only rescue admins can change your plan/i)
      ).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Upgrade to/ })).not.toBeInTheDocument();
    });

    describe('the failed-payment banner', () => {
      beforeEach(() => {
        permissionsRef.current = new Set(['rescue.billing.read']);
      });

      it('shows while a payment is overdue and the plan is still running', async () => {
        serve(billingStatus({ status: 'past_due', planEndsAt: FUTURE }));
        renderWithProviders(<PlanPage />);

        expect(await screen.findByText(/we could not take your last payment/i)).toBeInTheDocument();
      });

      it.each([
        ['an active subscription', billingStatus()],
        [
          'an overdue payment whose grace period has already ended',
          billingStatus({ status: 'past_due', planEndsAt: PAST }),
        ],
        ['no subscription', billingStatus({ status: 'none', currentPeriodEnd: null })],
      ])('does not show for %s', async (_name, status) => {
        serve(status);
        renderWithProviders(<PlanPage />);

        await waitFor(() => expect(billingRequests()).toHaveLength(1));
        await screen.findByRole('region', { name: 'Your plan' });
        expect(screen.queryByText(/we could not take your last payment/i)).not.toBeInTheDocument();
      });

      it('is never asked for by someone who may not read billing', async () => {
        permissionsRef.current = new Set();
        renderWithProviders(<PlanPage />);

        await screen.findByRole('region', { name: 'Your plan' });
        expect(billingRequests()).toHaveLength(0);
      });

      it('does not break the page when the status cannot be read', async () => {
        apiGetMock.mockImplementation(async (url: string) => {
          if (url.endsWith('/billing')) {
            throw new Error('forbidden');
          }
          return { data: { plan: 'free', plan_expires_at: null } };
        });
        renderWithProviders(<PlanPage />);

        expect(await screen.findByRole('region', { name: 'Your plan' })).toBeInTheDocument();
        expect(screen.queryByText(/we could not take your last payment/i)).not.toBeInTheDocument();
      });
    });

    describe('coming back from checkout', () => {
      it('says the checkout started and the plan changes once payment is confirmed', async () => {
        window.history.pushState({}, '', '/plan?checkout=success&checkout_session=cs_stub_1');
        renderWithProviders(<PlanPage />);

        expect(await screen.findByText(/checkout started/i)).toBeInTheDocument();
        expect(
          screen.getByText(/your plan changes once the payment is confirmed/i)
        ).toBeInTheDocument();
      });

      it('says nothing was charged when the person cancelled', async () => {
        window.history.pushState({}, '', '/plan?checkout=cancelled');
        renderWithProviders(<PlanPage />);

        expect(await screen.findByText(/checkout cancelled/i)).toBeInTheDocument();
        expect(screen.getByText(/nothing was charged/i)).toBeInTheDocument();
      });

      it('ignores any other value', async () => {
        window.history.pushState({}, '', '/plan?checkout=whatever');
        renderWithProviders(<PlanPage />);

        await screen.findByRole('region', { name: 'Your plan' });
        expect(screen.queryByText(/checkout started|checkout cancelled/i)).not.toBeInTheDocument();
      });
    });
  });
});
