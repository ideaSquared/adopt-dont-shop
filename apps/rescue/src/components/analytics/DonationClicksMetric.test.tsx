import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { renderWithProviders, screen, waitFor } from '../../test-utils';
import { DonationClicksMetric } from './DonationClicksMetric';

const RANGE = { start: '2026-11-01', end: '2026-11-30' };

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'warn' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const respondWith = (data: unknown, requests: URL[] = []) =>
  server.use(
    http.get('*/api/v1/analytics/donation-clicks', ({ request }) => {
      requests.push(new URL(request.url));
      return HttpResponse.json({ success: true, data });
    })
  );

describe('DonationClicksMetric', () => {
  it('shows the click total for the selected date range with the split by placement', async () => {
    const requests: URL[] = [];
    respondWith({ donationLinkSet: true, total: 13, rescueProfile: 4, petPage: 9 }, requests);

    renderWithProviders(<DonationClicksMetric range={RANGE} />);

    expect(await screen.findByText('Donate link clicks')).toBeInTheDocument();
    expect(screen.getByText('13')).toBeInTheDocument();
    expect(screen.getByText(/4 from profile/i)).toBeInTheDocument();
    expect(screen.getByText(/9 from pet pages/i)).toBeInTheDocument();
    expect(requests[0]?.searchParams.get('startDate')).toBe('2026-11-01');
    expect(requests[0]?.searchParams.get('endDate')).toBe('2026-11-30');
  });

  it('shows zero when the link is set but nobody clicked in the range', async () => {
    respondWith({ donationLinkSet: true, total: 0, rescueProfile: 0, petPage: 0 });

    renderWithProviders(<DonationClicksMetric range={RANGE} />);

    expect(await screen.findByText('Donate link clicks')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
  });

  it('is not shown when the rescue has no donation link', async () => {
    const requests: URL[] = [];
    respondWith({ donationLinkSet: false, total: 0, rescueProfile: 0, petPage: 0 }, requests);

    renderWithProviders(<DonationClicksMetric range={RANGE} />);

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(screen.queryByText('Donate link clicks')).not.toBeInTheDocument();
  });

  it('is not shown, and does not break the page, when the counts cannot be loaded', async () => {
    server.use(
      http.get('*/api/v1/analytics/donation-clicks', () =>
        HttpResponse.json({ error: 'forbidden' }, { status: 403 })
      )
    );

    renderWithProviders(<DonationClicksMetric range={RANGE} />);

    await waitFor(() => expect(screen.queryByText('Donate link clicks')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
