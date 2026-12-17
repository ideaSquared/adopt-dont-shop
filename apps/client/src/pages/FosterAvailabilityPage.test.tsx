/**
 * "My foster availability" (#1924): an approved foster sets their capacity,
 * the animals and sizes they can take and when, or pauses, at one rescue.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { configureAxe, type AxeMatchers } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';
import { AuthenticationError, ValidationError } from '@adopt-dont-shop/lib.api';
import type { Rescue } from '@/services';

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
const getRescueMock = vi.fn();

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return { ...actual, useAuth: () => ({ ...authState, user: null }) };
});

vi.mock('@adopt-dont-shop/lib.feature-flags', () => ({
  useFeatureGate: () => ({ value: gateState.value }),
}));

vi.mock('@/services', () => ({
  rescueService: { getRescue: (...args: unknown[]) => getRescueMock(...args) },
  petService: { getPetsByRescue: vi.fn() },
}));

vi.mock('@/services/fosterProfileService', () => ({
  getMyFosterProfile: vi.fn(),
  updateMyFosterProfile: vi.fn(),
}));

// The global test setup replaces lib.components with stubs; render the real
// components so the axe check sees the markup fosters get.
vi.unmock('@adopt-dont-shop/lib.components');

import {
  getMyFosterProfile,
  updateMyFosterProfile,
  type FosterProfile,
} from '@/services/fosterProfileService';
const { ThemeProvider } = await import('@adopt-dont-shop/lib.components');
const { FosterAvailabilityPage } = await import('./FosterAvailabilityPage');

const RESCUE_ID = '33333333-3333-4333-8333-333333333333';
const PAGE_PATH = `/rescues/${RESCUE_ID}/foster/availability`;

const rescue: Rescue = {
  rescueId: RESCUE_ID,
  name: 'Happy Tails',
  email: '',
  address: '',
  city: 'London',
  postcode: '',
  country: 'GB',
  status: 'verified',
  isDeleted: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  verified: true,
  location: { address: '', city: 'London', postcode: '', country: 'GB' },
  type: 'organization',
};

// As created on approval: paused, no capacity, species from the application.
const newProfile: FosterProfile = {
  rescueId: RESCUE_ID,
  status: 'paused',
  capacity: 0,
  species: ['cat'],
  sizes: [],
  contactable: true,
  updatedAt: '2026-12-15T09:00:00.000Z',
};

const LocationProbe = () => {
  const location = useLocation();
  return <p data-testid='location'>{`${location.pathname}${location.search}`}</p>;
};

const renderPage = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[PAGE_PATH]}>
          <main>
            <Routes>
              <Route path='/rescues/:id/foster/availability' element={<FosterAvailabilityPage />} />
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
  getRescueMock.mockResolvedValue(rescue);
  vi.mocked(getMyFosterProfile).mockResolvedValue(newProfile);
  vi.mocked(updateMyFosterProfile).mockImplementation(async (_rescueId, availability) => ({
    ...newProfile,
    ...availability,
  }));
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('FosterAvailabilityPage', () => {
  it('shows the saved availability, starting paused', async () => {
    renderPage();

    expect(await screen.findByRole('checkbox', { name: /pause/i })).toBeChecked();
    expect(screen.getByLabelText(/how many animals/i)).toHaveValue(0);
    expect(screen.getByRole('checkbox', { name: 'Cats' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Dogs' })).not.toBeChecked();
    expect(
      screen.getByText(/you are paused, so happy tails will not ask you/i)
    ).toBeInTheDocument();
    expect(getMyFosterProfile).toHaveBeenCalledWith(RESCUE_ID);
  });

  it('saves capacity, species, sizes and dates and makes the foster available', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('checkbox', { name: /pause/i }));
    const capacity = screen.getByLabelText(/how many animals/i);
    await user.clear(capacity);
    await user.type(capacity, '2');
    await user.click(screen.getByRole('checkbox', { name: 'Dogs' }));
    await user.click(screen.getByRole('checkbox', { name: 'Small' }));
    await user.click(screen.getByRole('checkbox', { name: 'Medium' }));
    await user.type(screen.getByLabelText(/available from/i), '2027-01-04');
    await user.type(screen.getByLabelText(/available until/i), '2027-03-31');
    await user.type(screen.getByLabelText(/anything else/i), 'No stairs at home');
    await user.click(screen.getByRole('button', { name: /save availability/i }));

    expect(await screen.findByText(/your availability has been saved/i)).toBeInTheDocument();
    expect(updateMyFosterProfile).toHaveBeenCalledWith(RESCUE_ID, {
      status: 'available',
      capacity: 2,
      species: ['cat', 'dog'],
      sizes: ['small', 'medium'],
      availableFrom: '2027-01-04',
      availableUntil: '2027-03-31',
      notes: 'No stairs at home',
      contactable: true,
    });
  });

  it('pauses an available foster and keeps the rest of their availability', async () => {
    vi.mocked(getMyFosterProfile).mockResolvedValueOnce({
      ...newProfile,
      status: 'available',
      capacity: 1,
      sizes: ['large'],
      availableFrom: '2027-01-04',
    });
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('checkbox', { name: /pause/i }));
    await user.click(screen.getByRole('button', { name: /save availability/i }));

    expect(await screen.findByText(/your availability has been saved/i)).toBeInTheDocument();
    expect(updateMyFosterProfile).toHaveBeenCalledWith(RESCUE_ID, {
      status: 'paused',
      capacity: 1,
      species: ['cat'],
      sizes: ['large'],
      availableFrom: '2027-01-04',
      availableUntil: undefined,
      notes: undefined,
      contactable: true,
    });
  });

  it('rejects a capacity out of range and an end date before the start', async () => {
    const user = userEvent.setup();
    renderPage();

    const capacity = await screen.findByLabelText(/how many animals/i);
    await user.clear(capacity);
    await user.type(capacity, '101');
    await user.type(screen.getByLabelText(/available from/i), '2027-03-31');
    await user.type(screen.getByLabelText(/available until/i), '2027-01-04');
    await user.click(screen.getByRole('button', { name: /save availability/i }));

    expect(await screen.findByText(/a whole number from 0 to 100/i)).toBeInTheDocument();
    expect(screen.getByText(/cannot be before the start date/i)).toBeInTheDocument();
    expect(capacity).toHaveAttribute('aria-invalid', 'true');
    expect(updateMyFosterProfile).not.toHaveBeenCalled();
  });

  it('says when the rescue did not accept the availability', async () => {
    vi.mocked(updateMyFosterProfile).mockRejectedValueOnce(new ValidationError('bad'));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /save availability/i }));

    expect(await screen.findByText(/your availability was not saved/i)).toBeInTheDocument();
    expect(screen.queryByText(/your availability has been saved/i)).not.toBeInTheDocument();
  });

  it('offers sign in again when the session ended before saving', async () => {
    vi.mocked(updateMyFosterProfile).mockRejectedValueOnce(new AuthenticationError());
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /save availability/i }));

    expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      `/login?redirect=${encodeURIComponent(PAGE_PATH)}`
    );
  });

  it('shows no form to someone who is not a foster at the rescue', async () => {
    vi.mocked(getMyFosterProfile).mockResolvedValueOnce(null);
    renderPage();

    expect(
      await screen.findByRole('heading', { name: /not a foster with happy tails/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save availability/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to happy tails/i })).toHaveAttribute(
      'href',
      `/rescues/${RESCUE_ID}`
    );
  });

  it('sends a signed-out visitor to sign in, then back to the page', async () => {
    authState.isAuthenticated = false;
    renderPage();

    expect(await screen.findByTestId('location')).toHaveTextContent(
      `/login?redirect=${encodeURIComponent(PAGE_PATH)}`
    );
    expect(getMyFosterProfile).not.toHaveBeenCalled();
  });

  it('goes back to the rescue page while the rollout gate is off', async () => {
    gateState.value = false;
    renderPage();

    expect(await screen.findByTestId('location')).toHaveTextContent(`/rescues/${RESCUE_ID}`);
    expect(getMyFosterProfile).not.toHaveBeenCalled();
  });

  it('has no axe violations on the form, with errors, or after saving', async () => {
    const user = userEvent.setup();
    renderPage();

    const capacity = await screen.findByLabelText(/how many animals/i);
    expect(await axe(document.body)).toHaveNoViolations();

    await user.clear(capacity);
    await user.type(capacity, '101');
    await user.click(screen.getByRole('button', { name: /save availability/i }));
    await screen.findByText(/a whole number from 0 to 100/i);
    expect(await axe(document.body)).toHaveNoViolations();

    await user.clear(capacity);
    await user.type(capacity, '1');
    await user.click(screen.getByRole('button', { name: /save availability/i }));
    await screen.findByText(/your availability has been saved/i);
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
