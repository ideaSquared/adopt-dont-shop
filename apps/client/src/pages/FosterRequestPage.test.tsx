/**
 * Foster reply page (#1927): a foster who was sent a placement request sees the
 * animal and the rescue's message and says whether they can take it.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { configureAxe, type AxeMatchers } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';
import {
  ApiError,
  AuthenticationError,
  ConflictError,
  NotFoundError,
} from '@adopt-dont-shop/lib.api';
import type { Pet, Rescue } from '@/services';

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

const USER_ID = '11111111-1111-4111-8111-111111111111';
const authState = { isAuthenticated: true, isLoading: false };
const getRescueMock = vi.fn();
const getPetByIdMock = vi.fn();

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return {
    ...actual,
    useAuth: () => ({
      ...authState,
      user: authState.isAuthenticated ? { userId: USER_ID } : null,
    }),
  };
});

vi.mock('@/services', () => ({
  rescueService: { getRescue: (...args: unknown[]) => getRescueMock(...args) },
  petService: { getPetById: (...args: unknown[]) => getPetByIdMock(...args) },
}));

vi.mock('@/services/fosterRequestService', () => ({
  getFosterRequest: vi.fn(),
  respondToFosterRequest: vi.fn(),
}));

// The global test setup replaces lib.components with stubs; render the real
// components so the axe check sees the markup fosters get.
vi.unmock('@adopt-dont-shop/lib.components');

import {
  getFosterRequest,
  respondToFosterRequest,
  type FosterRequest,
  type FosterRequestReply,
} from '@/services/fosterRequestService';
const { ThemeProvider } = await import('@adopt-dont-shop/lib.components');
const { FosterRequestPage } = await import('./FosterRequestPage');

const REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const RESCUE_ID = '33333333-3333-4333-8333-333333333333';
const PET_ID = '44444444-4444-4444-8444-444444444444';
const PAGE_PATH = `/foster/requests/${REQUEST_ID}`;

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

const pet: Pet = {
  pet_id: PET_ID,
  name: 'Biscuit',
  breed: 'Border Collie',
  age_years: 3,
};

const openRequest: FosterRequest = {
  requestId: REQUEST_ID,
  rescueId: RESCUE_ID,
  petId: PET_ID,
  message: 'Biscuit needs a quiet home for two weeks.',
  species: 'dog',
  size: 'medium',
  neededBy: '2027-01-04',
  status: 'open',
  responses: [],
};

const replyWith = (
  answer: FosterRequestReply['answer'],
  overrides: Partial<FosterRequestReply> = {}
): FosterRequestReply => ({
  requestId: REQUEST_ID,
  userId: USER_ID,
  answer,
  respondedAt: '2026-12-25T09:00:00.000Z',
  ...overrides,
});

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
              <Route path='/foster/requests/:requestId' element={<FosterRequestPage />} />
              <Route path='*' element={<LocationProbe />} />
            </Routes>
          </main>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
};

const canTakeButton = () => screen.findByRole('button', { name: 'I can take this animal' });

beforeEach(() => {
  authState.isAuthenticated = true;
  authState.isLoading = false;
  getRescueMock.mockResolvedValue(rescue);
  getPetByIdMock.mockResolvedValue(pet);
  vi.mocked(getFosterRequest).mockResolvedValue(openRequest);
  vi.mocked(respondToFosterRequest).mockImplementation(async (_requestId, { answer, note }) =>
    replyWith(answer, { note: note || undefined })
  );
});

afterEach(() => {
  vi.resetAllMocks();
});

describe('FosterRequestPage', () => {
  it('shows the animal, the date and the message from the rescue', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Biscuit' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Biscuit' })).toBeInTheDocument();
    expect(screen.getByText('Medium dog, Border Collie')).toBeInTheDocument();
    expect(screen.getByText(/4 Jan 2027/)).toBeInTheDocument();
    expect(screen.getByText('Biscuit needs a quiet home for two weeks.')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Message from Happy Tails' })).toBeInTheDocument();
    expect(getFosterRequest).toHaveBeenCalledWith(REQUEST_ID);
  });

  it('sends "I can take this animal" with one tap', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await canTakeButton());

    const confirmation = await screen.findByRole('heading', {
      name: /you said you can take biscuit/i,
    });
    expect(confirmation).toHaveFocus();
    expect(respondToFosterRequest).toHaveBeenCalledWith(REQUEST_ID, {
      answer: 'can_take',
      note: '',
    });
    expect(
      screen.queryByRole('button', { name: 'I can take this animal' })
    ).not.toBeInTheDocument();
  });

  it('sends "I can’t" with the note', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(await screen.findByLabelText(/add a note/i), 'Away until Friday');
    await user.click(screen.getByRole('button', { name: 'I can’t' }));

    expect(
      await screen.findByRole('heading', { name: /you said you can’t take biscuit/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/away until friday/i)).toBeInTheDocument();
    expect(respondToFosterRequest).toHaveBeenCalledWith(REQUEST_ID, {
      answer: 'cannot',
      note: 'Away until Friday',
    });
  });

  it('shows the reply already sent and lets the foster change it', async () => {
    vi.mocked(getFosterRequest).mockResolvedValue({
      ...openRequest,
      responses: [replyWith('cannot', { note: 'Away until Friday' })],
    });
    const user = userEvent.setup();
    renderPage();

    await screen.findByRole('heading', { name: /you said you can’t take biscuit/i });
    await user.click(screen.getByRole('button', { name: /change my reply/i }));

    expect(screen.getByLabelText(/add a note/i)).toHaveValue('Away until Friday');
    await user.click(await canTakeButton());

    expect(
      await screen.findByRole('heading', { name: /you said you can take biscuit/i })
    ).toBeInTheDocument();
  });

  it('does not take another foster’s reply for this person’s own', async () => {
    vi.mocked(getFosterRequest).mockResolvedValue({
      ...openRequest,
      responses: [replyWith('can_take', { userId: 'someone-else' })],
    });
    renderPage();

    expect(await canTakeButton()).toBeInTheDocument();
  });

  it.each([
    ['filled', /has found a foster/i],
    ['cancelled', /no longer looking for a foster/i],
  ] as const)(
    'says a %s request is no longer needed, with no way to reply',
    async (status, why) => {
      vi.mocked(getFosterRequest).mockResolvedValue({ ...openRequest, status });
      renderPage();

      expect(await screen.findByRole('heading', { name: /no longer needed/i })).toBeInTheDocument();
      expect(screen.getByText(why)).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'I can take this animal' })
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'I can’t' })).not.toBeInTheDocument();
    }
  );

  it('tells a foster who offered that the rescue contacts the one it chose', async () => {
    vi.mocked(getFosterRequest).mockResolvedValue({
      ...openRequest,
      status: 'filled',
      responses: [replyWith('can_take')],
    });
    renderPage();

    expect(await screen.findByText(/if they chose you/i)).toBeInTheDocument();
  });

  it('says it is no longer needed when the request closed before the reply was sent', async () => {
    vi.mocked(getFosterRequest)
      .mockResolvedValueOnce(openRequest)
      .mockResolvedValue({ ...openRequest, status: 'filled' });
    vi.mocked(respondToFosterRequest).mockRejectedValueOnce(
      new ConflictError('this request is closed')
    );
    const user = userEvent.setup();
    renderPage();

    await user.click(await canTakeButton());

    expect(await screen.findByRole('heading', { name: /no longer needed/i })).toBeInTheDocument();
  });

  it('keeps the note and says so when the reply was not sent', async () => {
    vi.mocked(respondToFosterRequest).mockRejectedValueOnce(new ApiError('boom', 500));
    const user = userEvent.setup();
    renderPage();

    await user.type(await screen.findByLabelText(/add a note/i), 'From Friday');
    await user.click(await canTakeButton());

    expect(await screen.findByText('Your reply was not sent')).toBeInTheDocument();
    expect(screen.getByLabelText(/add a note/i)).toHaveValue('From Friday');
    expect(await canTakeButton()).toBeEnabled();
  });

  it('offers sign in again when the session ended before replying', async () => {
    vi.mocked(respondToFosterRequest).mockRejectedValueOnce(new AuthenticationError());
    const user = userEvent.setup();
    renderPage();

    await user.click(await canTakeButton());

    expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      `/login?redirect=${encodeURIComponent(PAGE_PATH)}`
    );
  });

  it('describes the animal when its listing is not public', async () => {
    getPetByIdMock.mockRejectedValue(new NotFoundError('pet not found'));
    const user = userEvent.setup();
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Medium dog' })).toBeInTheDocument();
    await user.click(await canTakeButton());
    expect(
      await screen.findByRole('heading', { name: /you said you can take this animal/i })
    ).toBeInTheDocument();
  });

  it('shows no reply buttons to someone the request was not sent to', async () => {
    vi.mocked(getFosterRequest).mockResolvedValue(null);
    renderPage();

    expect(
      await screen.findByRole('heading', { name: /this request was not sent to you/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'I can take this animal' })
    ).not.toBeInTheDocument();
  });

  it('offers a retry when the request could not be loaded', async () => {
    vi.mocked(getFosterRequest).mockRejectedValueOnce(new ApiError('boom', 500));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /try again|retry/i }));

    expect(await canTakeButton()).toBeInTheDocument();
  });

  it('sends a signed-out visitor to sign in, then back to the page', async () => {
    authState.isAuthenticated = false;
    renderPage();

    expect(await screen.findByTestId('location')).toHaveTextContent(
      `/login?redirect=${encodeURIComponent(PAGE_PATH)}`
    );
    expect(getFosterRequest).not.toHaveBeenCalled();
  });

  it('has no axe violations while open, after replying, or when closed', async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage();

    await canTakeButton();
    expect(await axe(document.body)).toHaveNoViolations();

    await user.click(await canTakeButton());
    await screen.findByRole('heading', { name: /you said you can take biscuit/i });
    expect(await axe(document.body)).toHaveNoViolations();
    unmount();

    vi.mocked(getFosterRequest).mockResolvedValue({ ...openRequest, status: 'filled' });
    renderPage();
    await screen.findByRole('heading', { name: /no longer needed/i });
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
