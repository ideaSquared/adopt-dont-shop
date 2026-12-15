/**
 * The public foster and volunteer application (#1921): reached from a rescue
 * page, account required, hidden for rescues that are not taking that kind,
 * with clear errors and rate limits.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { configureAxe, type AxeMatchers } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';
import { ApiError, AuthenticationError, ConflictError } from '@adopt-dont-shop/lib.api';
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

vi.mock('@/services/recruitmentService', () => ({
  listMyRecruitmentApplications: vi.fn(),
  submitRecruitmentApplication: vi.fn(),
}));

// The global test setup replaces lib.components with stubs; render the real
// components so the axe check sees the markup applicants get.
vi.unmock('@adopt-dont-shop/lib.components');

import {
  listMyRecruitmentApplications,
  submitRecruitmentApplication,
  type RecruitmentApplication,
} from '@/services/recruitmentService';
const { ThemeProvider } = await import('@adopt-dont-shop/lib.components');
const { RecruitmentApplicationPage } = await import('./RecruitmentApplicationPage');

const RESCUE_ID = '33333333-3333-4333-8333-333333333333';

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
  acceptsFosterApplications: true,
  acceptsVolunteerApplications: false,
};

const submitted: RecruitmentApplication = {
  applicationId: '55555555-5555-4555-8555-555555555555',
  rescueId: RESCUE_ID,
  kind: 'foster',
  status: 'submitted',
  createdAt: '2026-12-15T09:00:00.000Z',
};

const LocationProbe = () => {
  const location = useLocation();
  return <p data-testid='location'>{`${location.pathname}${location.search}`}</p>;
};

const renderPage = (kind = 'foster') => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[`/rescues/${RESCUE_ID}/apply/${kind}`]}>
          <main>
            <Routes>
              <Route path='/rescues/:id/apply/:kind' element={<RecruitmentApplicationPage />} />
              <Route path='*' element={<LocationProbe />} />
            </Routes>
          </main>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
};

type User = ReturnType<typeof userEvent.setup>;

const fillInForm = async (user: User) => {
  await user.type(
    await screen.findByLabelText(/why would you like to foster/i),
    'I have a quiet home'
  );
  await user.type(screen.getByLabelText(/what experience do you have/i), 'Fostered two cats');
  const otherPets = screen.getByRole('group', { name: /other pets at home/i });
  await user.click(within(otherPets).getByRole('radio', { name: 'No' }));
  const children = screen.getByRole('group', { name: /children live with you/i });
  await user.click(within(children).getByRole('radio', { name: 'Yes' }));
  await user.click(screen.getByRole('checkbox', { name: 'Cats' }));
  await user.type(screen.getByLabelText(/when are you available/i), 'Weekends');
};

beforeEach(() => {
  authState.isAuthenticated = true;
  authState.isLoading = false;
  gateState.value = true;
  getRescueMock.mockResolvedValue(rescue);
  vi.mocked(listMyRecruitmentApplications).mockResolvedValue([]);
  vi.mocked(submitRecruitmentApplication).mockResolvedValue(submitted);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('RecruitmentApplicationPage', () => {
  it('sends the answers and thanks the applicant', async () => {
    const user = userEvent.setup();
    renderPage();

    await fillInForm(user);
    await user.click(screen.getByRole('button', { name: /send application/i }));

    const thanks = await screen.findByRole('heading', { name: /your application has been sent/i });
    await waitFor(() => expect(thanks).toHaveFocus());
    expect(submitRecruitmentApplication).toHaveBeenCalledWith(RESCUE_ID, 'foster', {
      reason: 'I have a quiet home',
      experience: 'Fostered two cats',
      hasOtherPets: false,
      hasChildren: true,
      speciesComfort: ['cat'],
      availability: 'Weekends',
    });
    expect(screen.getByRole('link', { name: /back to happy tails/i })).toHaveAttribute(
      'href',
      `/rescues/${RESCUE_ID}`
    );
  });

  it('points at every unanswered question and sends nothing', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /send application/i }));

    expect(screen.getByText(/tell the rescue why you would like to help/i)).toBeInTheDocument();
    expect(screen.getByText(/tell the rescue about your experience/i)).toBeInTheDocument();
    expect(screen.getAllByText(/choose yes or no/i)).toHaveLength(2);
    expect(screen.getByText(/choose at least one kind of animal/i)).toBeInTheDocument();
    expect(screen.getByText(/tell the rescue when you are available/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/why would you like to foster/i)).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    expect(submitRecruitmentApplication).not.toHaveBeenCalled();
  });

  it('says how long to wait when the applicant is rate limited', async () => {
    vi.mocked(submitRecruitmentApplication).mockRejectedValueOnce(
      new ApiError('rate_limited', 429, undefined, undefined, 1800)
    );
    const user = userEvent.setup();
    renderPage();

    await fillInForm(user);
    await user.click(screen.getByRole('button', { name: /send application/i }));

    expect(await screen.findByText('Too many applications')).toBeInTheDocument();
    expect(screen.getByText(/please wait 30 minutes and try again/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/why would you like to foster/i)).toHaveValue(
      'I have a quiet home'
    );
  });

  it('explains a refused application', async () => {
    vi.mocked(submitRecruitmentApplication).mockRejectedValueOnce(
      new ConflictError('precondition failed')
    );
    const user = userEvent.setup();
    renderPage();

    await fillInForm(user);
    await user.click(screen.getByRole('button', { name: /send application/i }));

    expect(await screen.findByText(/stopped taking foster applications/i)).toBeInTheDocument();
  });

  it('offers sign in again when the session ended before sending', async () => {
    vi.mocked(submitRecruitmentApplication).mockRejectedValueOnce(new AuthenticationError());
    const user = userEvent.setup();
    renderPage();

    await fillInForm(user);
    await user.click(screen.getByRole('button', { name: /send application/i }));

    expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      `/login?redirect=${encodeURIComponent(`/rescues/${RESCUE_ID}/apply/foster`)}`
    );
  });

  it('shows no form when the rescue is not taking that kind of application', async () => {
    renderPage('volunteer');

    expect(
      await screen.findByRole('heading', { name: /not taking volunteer applications/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send application/i })).not.toBeInTheDocument();
  });

  it('shows no form when the person has already applied', async () => {
    vi.mocked(listMyRecruitmentApplications).mockResolvedValueOnce([submitted]);
    renderPage();

    expect(
      await screen.findByRole('heading', { name: /you have already applied/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /send application/i })).not.toBeInTheDocument();
  });

  it('lets the person apply again after a declined application', async () => {
    vi.mocked(listMyRecruitmentApplications).mockResolvedValueOnce([
      { ...submitted, status: 'declined' },
    ]);
    renderPage();

    expect(await screen.findByRole('button', { name: /send application/i })).toBeInTheDocument();
  });

  it('sends a signed-out visitor to sign in, then back to the form', async () => {
    authState.isAuthenticated = false;
    renderPage();

    expect(await screen.findByTestId('location')).toHaveTextContent(
      `/login?redirect=${encodeURIComponent(`/rescues/${RESCUE_ID}/apply/foster`)}`
    );
  });

  it('goes back to the rescue page while the rollout gate is off', async () => {
    gateState.value = false;
    renderPage();

    expect(await screen.findByTestId('location')).toHaveTextContent(`/rescues/${RESCUE_ID}`);
    expect(getRescueMock).not.toHaveBeenCalled();
  });

  it('goes back to the rescue page for an unknown kind of application', async () => {
    renderPage('walker');

    expect(await screen.findByTestId('location')).toHaveTextContent(`/rescues/${RESCUE_ID}`);
  });

  it('has no axe violations on the form, with errors, or after sending', async () => {
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole('button', { name: /send application/i });
    expect(await axe(document.body)).toHaveNoViolations();

    await user.click(screen.getByRole('button', { name: /send application/i }));
    expect(await axe(document.body)).toHaveNoViolations();

    await fillInForm(user);
    await user.click(screen.getByRole('button', { name: /send application/i }));
    await screen.findByRole('heading', { name: /your application has been sent/i });
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
