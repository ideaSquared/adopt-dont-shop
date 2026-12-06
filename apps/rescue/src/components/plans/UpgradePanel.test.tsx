import { beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import type { PlanCatalogueEntry } from '@adopt-dont-shop/lib.types';
import { renderWithProviders, screen, waitFor } from '../../test-utils';

/**
 * The self-serve upgrade (#2364): only published plans with a price can be chosen, an optional
 * promotion code goes with the request, and the page says when a downgrade or cancel takes effect.
 */

const { apiPostMock, redirectToMock } = vi.hoisted(() => ({
  apiPostMock: vi.fn(),
  redirectToMock: vi.fn(),
}));

vi.mock('../../services/libraryServices', () => ({ apiService: { post: apiPostMock } }));
vi.mock('../../utils/navigation', () => ({ redirectTo: redirectToMock }));

import UpgradePanel from './UpgradePanel';

// Obviously fake prices: the real catalogue has none yet.
const PRICED: ReadonlyArray<PlanCatalogueEntry> = [
  { planKey: 'free', status: 'published', pricing: null },
  { planKey: 'growth', status: 'published', pricing: { amountPence: 1234, interval: 'month' } },
  {
    planKey: 'professional',
    status: 'published',
    pricing: { amountPence: 4321, interval: 'month' },
  },
];

const UNPRICED: ReadonlyArray<PlanCatalogueEntry> = [
  { planKey: 'free', status: 'published', pricing: null },
  { planKey: 'growth', status: 'published', pricing: null },
  { planKey: 'professional', status: 'published', pricing: null },
];

const renderPanel = (
  props: {
    currentPlan?: 'free' | 'growth' | 'professional';
    catalogue?: ReadonlyArray<PlanCatalogueEntry>;
  } = {}
) =>
  renderWithProviders(
    <UpgradePanel
      rescueId="rescue-1"
      currentPlan={props.currentPlan ?? 'free'}
      catalogue={props.catalogue ?? PRICED}
    />
  );

describe('UpgradePanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiPostMock.mockResolvedValue({
      success: true,
      data: { sessionId: 'cs_stub_1', url: 'https://rescue.example.test/plan?checkout=success' },
    });
  });

  describe('which plans can be chosen', () => {
    it('offers each priced plan above the current one, with its price', () => {
      renderPanel({ currentPlan: 'free' });

      expect(
        screen.getByRole('button', { name: 'Upgrade to Growth (£12.34 / month)' })
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Upgrade to Professional (£43.21 / month)' })
      ).toBeInTheDocument();
    });

    it('offers only the plans above the current one', () => {
      renderPanel({ currentPlan: 'growth' });

      expect(screen.queryByRole('button', { name: /Upgrade to Growth/ })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Upgrade to Professional/ })).toBeInTheDocument();
    });

    it('cannot choose a plan that has no price, and says upgrades are not open yet', () => {
      renderPanel({ catalogue: UNPRICED });

      expect(screen.queryByRole('button', { name: /Upgrade to/ })).not.toBeInTheDocument();
      expect(screen.getByText(/upgrades will open once pricing is confirmed/i)).toBeInTheDocument();
    });

    it('cannot choose a draft plan, even one with a price', () => {
      const withDraft = PRICED.map(e =>
        e.planKey === 'professional' ? { ...e, status: 'draft' as const } : e
      );
      renderPanel({ catalogue: withDraft });

      expect(
        screen.queryByRole('button', { name: /Upgrade to Professional/ })
      ).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Upgrade to Growth/ })).toBeInTheDocument();
    });

    it('offers nothing on the top plan', () => {
      renderPanel({ currentPlan: 'professional' });

      expect(screen.queryByRole('button', { name: /Upgrade to/ })).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/promotion code/i)).not.toBeInTheDocument();
    });
  });

  describe('starting a checkout', () => {
    it('sends the plan and the return addresses, then goes where the service says', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByRole('button', { name: /Upgrade to Growth/ }));

      await waitFor(() =>
        expect(redirectToMock).toHaveBeenCalledWith(
          'https://rescue.example.test/plan?checkout=success'
        )
      );
      const [path, body] = apiPostMock.mock.calls[0] as [string, Record<string, string>];
      expect(path).toBe('/api/v1/rescues/rescue-1/billing/checkout-session');
      expect(body.plan).toBe('growth');
      expect(body).not.toHaveProperty('promotionCode');
      expect(new URL(body.successUrl).searchParams.get('checkout')).toBe('success');
      expect(new URL(body.cancelUrl).searchParams.get('checkout')).toBe('cancelled');
      expect(new URL(body.successUrl).origin).toBe(window.location.origin);
    });

    it('sends the promotion code, trimmed, when one is entered', async () => {
      const user = userEvent.setup();
      renderPanel();

      await user.type(screen.getByLabelText(/promotion code/i), '  CHARITY-2026 ');
      await user.click(screen.getByRole('button', { name: /Upgrade to Growth/ }));

      await waitFor(() => expect(apiPostMock).toHaveBeenCalled());
      expect(apiPostMock.mock.calls[0]?.[1]).toMatchObject({ promotionCode: 'CHARITY-2026' });
    });

    it.each([['has spaces'], ['semi;colon'], ['x'.repeat(65)]])(
      'does not send the malformed promotion code "%s"',
      async code => {
        const user = userEvent.setup();
        renderPanel();

        await user.type(screen.getByLabelText(/promotion code/i), code);
        await user.click(screen.getByRole('button', { name: /Upgrade to Growth/ }));

        expect(
          await screen.findByText(/promotion codes use letters, numbers, - and _/i)
        ).toBeInTheDocument();
        expect(apiPostMock).not.toHaveBeenCalled();
      }
    );

    it('says so when the checkout cannot be started, and stays on the page', async () => {
      apiPostMock.mockRejectedValue(new Error('precondition failed'));
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByRole('button', { name: /Upgrade to Growth/ }));

      expect(await screen.findByText(/we could not start the checkout/i)).toBeInTheDocument();
      expect(redirectToMock).not.toHaveBeenCalled();
    });

    it('does not let a second checkout start while one is on its way', async () => {
      apiPostMock.mockReturnValue(new Promise(() => undefined));
      const user = userEvent.setup();
      renderPanel();

      await user.click(screen.getByRole('button', { name: /Upgrade to Growth/ }));

      await waitFor(() =>
        expect(screen.getByRole('button', { name: /Upgrade to Professional/ })).toBeDisabled()
      );
      expect(apiPostMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('downgrading and cancelling', () => {
    it('says they take effect at the end of the billing period and nothing is deleted', () => {
      renderPanel();

      expect(
        screen.getByText(
          /downgrade or cancellation takes effect at the end of your billing period/i
        )
      ).toBeInTheDocument();
      expect(screen.getByText(/nothing is deleted or hidden/i)).toBeInTheDocument();
    });

    it('says it on the top plan too', () => {
      renderPanel({ currentPlan: 'professional' });

      expect(
        screen.getByText(/takes effect at the end of your billing period/i)
      ).toBeInTheDocument();
    });
  });
});
