/**
 * Application caps and waitlist on the pet details page (behind the
 * `application_waitlist` gate): a paused pet swaps the apply button for a
 * waitlist call to action.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test-utils/render';
import userEvent from '@testing-library/user-event';
import { toast } from '@adopt-dont-shop/lib.components';
import { ApiError } from '@adopt-dont-shop/lib.api';

const getPetByIdMock = vi.fn();
const apiGetMock = vi.fn();
const apiPostMock = vi.fn();
const apiDeleteMock = vi.fn();
const gateState = { enabled: true };
const authStateMock = { isAuthenticated: true };

vi.mock('@/hooks/useGeolocation', () => ({
  useGeolocation: () => ({
    latitude: undefined,
    longitude: undefined,
    hasLocation: false,
    requestLocation: vi.fn(),
  }),
}));

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useParams: () => ({ id: 'pet-1' }), useNavigate: () => vi.fn() };
});

vi.mock('@adopt-dont-shop/lib.feature-flags', () => ({
  useFeatureGate: () => ({ value: gateState.enabled }),
}));

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return {
    ...actual,
    useAuth: () => ({
      user: authStateMock.isAuthenticated ? { userId: 'u-1', email: 'a@b.c' } : null,
      isAuthenticated: authStateMock.isAuthenticated,
      isLoading: false,
    }),
  };
});

vi.mock('@/contexts/ChatContext', () => ({
  useChat: () => ({ startConversation: vi.fn() }),
}));

vi.mock('@/hooks/useStatsig', () => ({
  useStatsig: () => ({ logEvent: vi.fn() }),
}));

vi.mock('@/services', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/services');
  return {
    ...actual,
    petService: {
      getPetById: (...args: unknown[]) => getPetByIdMock(...args),
      isFavorite: vi.fn().mockResolvedValue(false),
      recordView: vi.fn(),
    },
    rescueService: { getRescue: vi.fn().mockResolvedValue({ rescueId: 'rescue-1', name: 'R' }) },
    apiService: {
      get: (...args: unknown[]) => apiGetMock(...args),
      post: (...args: unknown[]) => apiPostMock(...args),
      delete: (...args: unknown[]) => apiDeleteMock(...args),
    },
  };
});

import { PetDetailsPage } from './PetDetailsPage';

type Entry = {
  entry_id: string;
  pet_id: string;
  status: string;
  created_at: string;
  invited_at: string | null;
  invite_expires_at: string | null;
};

const makeEntry = (overrides: Partial<Entry> = {}): Entry => ({
  entry_id: 'e-1',
  pet_id: 'pet-1',
  status: 'waiting',
  created_at: '2026-01-01T00:00:00Z',
  invited_at: null,
  invite_expires_at: null,
  ...overrides,
});

// Routes the mocked apiService.get by URL; `me` is mutable so tests can change it after join/leave.
const serve = (state: {
  paused: boolean | 'fail';
  me: { entry: Entry | null; position: number };
}) => {
  apiGetMock.mockImplementation(async (url: string) => {
    if (url.endsWith('/application-capacity')) {
      if (state.paused === 'fail') {
        throw new ApiError('boom', 500);
      }
      return { applications_paused: state.paused };
    }
    if (url.endsWith('/waitlist/me')) {
      return state.me;
    }
    throw new Error(`unexpected GET ${url}`);
  });
};

describe('PetDetailsPage application waitlist', () => {
  beforeEach(() => {
    authStateMock.isAuthenticated = true;
    gateState.enabled = true;
    getPetByIdMock.mockReset();
    apiGetMock.mockReset();
    apiPostMock.mockReset();
    apiDeleteMock.mockReset();
    vi.mocked(toast.error).mockReset();
    getPetByIdMock.mockResolvedValue({
      pet_id: 'pet-1',
      name: 'Luna',
      type: 'dog',
      status: 'available',
      rescue_id: 'rescue-1',
      rescue: { name: 'Happy Tails' },
      images: [],
    });
  });

  it('shows the waitlist call to action instead of apply when the pet is paused', async () => {
    serve({ paused: true, me: { entry: null, position: 0 } });
    render(<PetDetailsPage />);

    expect(
      await screen.findByRole('button', { name: /applications paused - join waitlist/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /apply to adopt/i })).not.toBeInTheDocument();
  });

  it('joins the waitlist and then shows the adopter their position', async () => {
    const user = userEvent.setup();
    const state = { paused: true as const, me: { entry: null as Entry | null, position: 0 } };
    serve(state);
    apiPostMock.mockImplementation(async () => {
      state.me = { entry: makeEntry(), position: 3 };
      return { entry: makeEntry(), position: 3 };
    });
    render(<PetDetailsPage />);

    await user.click(
      await screen.findByRole('button', { name: /applications paused - join waitlist/i })
    );

    expect(apiPostMock).toHaveBeenCalledWith('/api/v1/pets/pet-1/waitlist');
    expect(await screen.findByText(/you are number 3 on the waitlist/i)).toBeInTheDocument();
  });

  it('lets a waitlisted adopter see their position and leave', async () => {
    const user = userEvent.setup();
    const state = {
      paused: true as const,
      me: { entry: makeEntry() as Entry | null, position: 2 },
    };
    serve(state);
    apiDeleteMock.mockImplementation(async () => {
      state.me = { entry: null, position: 0 };
    });
    render(<PetDetailsPage />);

    expect(await screen.findByText(/you are number 2 on the waitlist/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /leave waitlist/i }));

    expect(apiDeleteMock).toHaveBeenCalledWith('/api/v1/pets/pet-1/waitlist');
    expect(
      await screen.findByRole('button', { name: /applications paused - join waitlist/i })
    ).toBeInTheDocument();
  });

  it('shows apply plus a held-until line to an invited adopter', async () => {
    serve({
      paused: true,
      me: {
        entry: makeEntry({
          status: 'invited',
          invited_at: '2026-03-01T10:00:00Z',
          invite_expires_at: '2026-03-03T10:00:00Z',
        }),
        position: 1,
      },
    });
    render(<PetDetailsPage />);

    expect(await screen.findByRole('link', { name: /apply to adopt/i })).toHaveAttribute(
      'href',
      '/apply/pet-1'
    );
    expect(
      await screen.findByText(/a place is being held for you until 3 mar 2026, 10:00/i)
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /join waitlist/i })).not.toBeInTheDocument();
  });

  it('shows the server message when joining is refused with a 409', async () => {
    const user = userEvent.setup();
    serve({ paused: true, me: { entry: null, position: 0 } });
    apiPostMock.mockRejectedValue(new ApiError('The waitlist is full', 409));
    render(<PetDetailsPage />);

    await user.click(
      await screen.findByRole('button', { name: /applications paused - join waitlist/i })
    );

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('The waitlist is full'));
  });

  it('asks a signed-out visitor to sign in to join', async () => {
    authStateMock.isAuthenticated = false;
    serve({ paused: true, me: { entry: null, position: 0 } });
    render(<PetDetailsPage />);

    const link = await screen.findByRole('link', { name: /sign in to join the waitlist/i });
    expect(link).toHaveAttribute('href', '/login?redirect=%2Fpets%2Fpet-1');
    expect(apiGetMock).not.toHaveBeenCalledWith('/api/v1/pets/pet-1/waitlist/me');
  });

  it('keeps the normal apply button when the pet is not paused', async () => {
    serve({ paused: false, me: { entry: null, position: 0 } });
    render(<PetDetailsPage />);

    expect(await screen.findByRole('link', { name: /apply to adopt/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /join waitlist/i })).not.toBeInTheDocument();
  });

  it('keeps the normal apply button when the capacity request fails', async () => {
    serve({ paused: 'fail', me: { entry: null, position: 0 } });
    render(<PetDetailsPage />);

    expect(await screen.findByRole('link', { name: /apply to adopt/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /join waitlist/i })).not.toBeInTheDocument();
  });

  it('keeps the normal apply button and never asks for capacity when the gate is off', async () => {
    gateState.enabled = false;
    serve({ paused: true, me: { entry: null, position: 0 } });
    render(<PetDetailsPage />);

    expect(await screen.findByRole('link', { name: /apply to adopt/i })).toBeInTheDocument();
    expect(apiGetMock).not.toHaveBeenCalled();
  });
});
