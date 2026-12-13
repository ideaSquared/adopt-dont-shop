/**
 * Adopter check-in page (#1910): opened from the check-in notification or
 * email, answered in two taps, with behaviour help links.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { configureAxe, type AxeMatchers } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';

// vitest-axe 0.1.0 ships its matcher types for the legacy `Vi` namespace;
// register them on the current `Assertion` type.
declare module 'vitest' {
  interface Assertion extends AxeMatchers {}
}
expect.extend(axeMatchers);

// The WCAG 2.2 AA tags the Playwright axe smoke uses (e2e/helpers/axe.ts).
const axe = configureAxe({
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
});

const authState = { isAuthenticated: true, isLoading: false };
const gateState = { value: true };

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return { ...actual, useAuth: () => ({ ...authState, user: null }) };
});

vi.mock('@adopt-dont-shop/lib.feature-flags', () => ({
  useFeatureGate: () => ({ value: gateState.value }),
}));

vi.mock('@/services/checkInService', () => ({
  listMyPendingCheckIns: vi.fn(),
  openRescueChat: vi.fn(),
  respondToCheckIn: vi.fn(),
}));

// The global test setup replaces lib.components with stubs; render the real
// components so the axe check sees the markup adopters get.
vi.unmock('@adopt-dont-shop/lib.components');

import {
  listMyPendingCheckIns,
  respondToCheckIn,
  type AdopterCheckIn,
} from '@/services/checkInService';
const { ThemeProvider } = await import('@adopt-dont-shop/lib.components');
const { CheckInPage } = await import('./CheckInPage');

const CHECK_IN_ID = '11111111-1111-4111-8111-111111111111';

const pendingCheckIn: AdopterCheckIn = {
  checkInId: CHECK_IN_ID,
  applicationId: '22222222-2222-4222-8222-222222222222',
  rescueId: '33333333-3333-4333-8333-333333333333',
  petId: '44444444-4444-4444-8444-444444444444',
  offsetDays: 3,
  dueAt: '2026-12-01T09:00:00.000Z',
  sentAt: '2026-12-01T09:05:00.000Z',
  respondedAt: null,
  mood: null,
};

const LocationProbe = () => {
  const location = useLocation();
  return <p data-testid='location'>{`${location.pathname}${location.search}`}</p>;
};

const renderPage = (path = `/check-ins/${CHECK_IN_ID}`) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[path]}>
          <main>
            <Routes>
              <Route path='/check-ins/:checkInId' element={<CheckInPage />} />
              <Route path='*' element={<LocationProbe />} />
            </Routes>
          </main>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
};

beforeEach(() => {
  authState.isAuthenticated = true;
  authState.isLoading = false;
  gateState.value = true;
  vi.mocked(listMyPendingCheckIns).mockResolvedValue([pendingCheckIn]);
  vi.mocked(respondToCheckIn).mockResolvedValue({
    ...pendingCheckIn,
    respondedAt: '2026-12-02T10:00:00.000Z',
    mood: 'going_well',
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('CheckInPage', () => {
  it('sends an answer in two taps without a note', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /going well/i }));
    await user.click(screen.getByRole('button', { name: /send answer/i }));

    expect(
      await screen.findByRole('heading', { name: /thank you for letting us know/i })
    ).toBeInTheDocument();
    expect(respondToCheckIn).toHaveBeenCalledWith(CHECK_IN_ID, { mood: 'going_well', note: '' });
  });

  it('sends the optional note with the answer', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /struggling/i }));
    await user.type(
      screen.getByLabelText(/anything you want the rescue to know/i),
      'Barking at night'
    );
    await user.click(screen.getByRole('button', { name: /send answer/i }));

    expect(await screen.findByText(/the rescue has been told/i)).toBeInTheDocument();
    expect(respondToCheckIn).toHaveBeenCalledWith(CHECK_IN_ID, {
      mood: 'struggling',
      note: 'Barking at night',
    });
  });

  it('asks for an answer when Send is pressed without one', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /send answer/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/choose how it is going/i);
    expect(respondToCheckIn).not.toHaveBeenCalled();
  });

  it('keeps the form and shows an error when the answer is not sent', async () => {
    vi.mocked(respondToCheckIn).mockRejectedValueOnce(new Error('network'));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /some challenges/i }));
    await user.click(screen.getByRole('button', { name: /send answer/i }));

    expect(await screen.findByText(/your answer was not sent/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /some challenges/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  });

  it('says the check-in is closed when it is not pending', async () => {
    vi.mocked(listMyPendingCheckIns).mockResolvedValueOnce([]);
    renderPage();

    expect(
      await screen.findByRole('heading', { name: /this check-in is closed/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send answer/i })).not.toBeInTheDocument();
  });

  it('links to the behaviour help articles', async () => {
    renderPage();

    const help = await screen.findByRole('region', { name: /behaviour help/i });
    expect(Array.from(help.querySelectorAll('a')).map(link => link.getAttribute('href'))).toEqual([
      '/help/behaviour-support-settling-in',
      '/help/behaviour-support-home-alone',
      '/help/behaviour-support-house-training',
    ]);
  });

  it('sends a signed-out visitor to log in, then back to the check-in', async () => {
    authState.isAuthenticated = false;
    renderPage();

    expect(await screen.findByTestId('location')).toHaveTextContent(
      `/login?redirect=${encodeURIComponent(`/check-ins/${CHECK_IN_ID}`)}`
    );
  });

  it('waits for the session to load before deciding to redirect', () => {
    authState.isAuthenticated = false;
    authState.isLoading = true;
    renderPage();

    expect(screen.queryByTestId('location')).not.toBeInTheDocument();
  });

  it('is not shown while the rollout gate is off', async () => {
    gateState.value = false;
    renderPage();

    expect(await screen.findByTestId('location')).toHaveTextContent(/^\/$/);
    expect(listMyPendingCheckIns).not.toHaveBeenCalled();
  });

  it('has no axe violations on the form or after answering', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole('button', { name: /going well/i });
    expect(await axe(document.body)).toHaveNoViolations();

    await user.click(screen.getByRole('button', { name: /going well/i }));
    await user.click(screen.getByRole('button', { name: /send answer/i }));
    await screen.findByRole('heading', { name: /thank you/i });
    await waitFor(() => expect(screen.getByRole('heading', { name: /thank you/i })).toHaveFocus());
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
