/**
 * HomePage shows the featured pets, a retryable error when they cannot be
 * loaded, and reports the load to Statsig.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen, within } from '@/test-utils/render';

const getFeaturedPetsMock = vi.fn();
const getRecentPetsMock = vi.fn();
const logEventMock = vi.fn();

vi.mock('@/services', () => ({
  petService: {
    getFeaturedPets: (...args: unknown[]) => getFeaturedPetsMock(...args),
    getRecentPets: (...args: unknown[]) => getRecentPetsMock(...args),
  },
}));

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return { ...actual, useAuth: () => ({ isAuthenticated: false, user: null, isLoading: false }) };
});

vi.mock('@/hooks/useStatsig', () => ({
  useStatsig: () => ({ logEvent: logEventMock }),
}));

vi.mock('@/components/PetCard', () => ({
  PetCard: ({ pet }: { pet: { name: string } }) => <div>{pet.name}</div>,
}));
vi.mock('@/components/hero/SwipeHero', () => ({
  SwipeHero: () => <div data-testid='swipe-hero' />,
}));
vi.mock('@/components/home/TopPicksHomeModule', () => ({ TopPicksHomeModule: () => null }));
vi.mock('@/components/skeletons', () => ({
  PetCardSkeletonGrid: () => <div data-testid='pet-skeletons' />,
}));

import { HomePage } from './HomePage';

describe('HomePage hero', () => {
  it('always shows the swipe hero, with no feature gate deciding', () => {
    getFeaturedPetsMock.mockResolvedValue([]);
    getRecentPetsMock.mockResolvedValue([]);

    render(<HomePage />);

    expect(screen.getByTestId('swipe-hero')).toBeInTheDocument();
    expect(screen.queryByText('Find Your Next Companion')).not.toBeInTheDocument();
  });
});

describe('HomePage story sections', () => {
  beforeEach(() => {
    getFeaturedPetsMock.mockResolvedValue([]);
    getRecentPetsMock.mockResolvedValue([]);
  });

  it('explains adoption as three ordered steps', () => {
    render(<HomePage />);

    const section = screen.getByRole('region', { name: /how adoption works/i });
    const steps = within(section).getAllByRole('listitem');

    expect(steps).toHaveLength(3);
    expect(within(steps[0]).getByRole('heading', { name: /discover/i })).toBeInTheDocument();
    expect(
      within(steps[1]).getByRole('heading', { name: /talk to the rescue/i })
    ).toBeInTheDocument();
    expect(within(steps[2]).getByRole('heading', { name: /apply/i })).toBeInTheDocument();
  });

  it('gives the reasons to adopt', () => {
    render(<HomePage />);

    const section = screen.getByRole('region', { name: /why adopt/i });

    expect(within(section).getAllByRole('listitem')).toHaveLength(3);
    expect(within(section).getByRole('heading', { name: /a second chance/i })).toBeInTheDocument();
  });

  it('invites a signed-out visitor to create an account', () => {
    render(<HomePage />);

    expect(screen.getByRole('link', { name: /get started/i })).toHaveAttribute('href', '/register');
  });
});

describe('HomePage featured pets', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows skeletons while loading, then the featured pets', async () => {
    getFeaturedPetsMock.mockResolvedValue([
      { pet_id: 'p-1', name: 'Buddy' },
      { pet_id: 'p-2', name: 'Luna' },
    ]);

    render(<HomePage />);

    expect(screen.getByTestId('pet-skeletons')).toBeInTheDocument();
    expect(await screen.findByText('Buddy')).toBeInTheDocument();
    expect(screen.getByText('Luna')).toBeInTheDocument();
    expect(getFeaturedPetsMock).toHaveBeenCalledWith(8);
    expect(logEventMock).toHaveBeenCalledWith('featured_pets_loaded', 2, expect.any(Object));
  });

  it('shows a retryable error when the featured pets cannot be loaded', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup();
    getFeaturedPetsMock.mockRejectedValueOnce(new Error('boom'));
    getFeaturedPetsMock.mockResolvedValueOnce([{ pet_id: 'p-1', name: 'Buddy' }]);

    render(<HomePage />);

    expect(await screen.findByText(/failed to load featured pets/i)).toBeInTheDocument();
    expect(logEventMock).toHaveBeenCalledWith('featured_pets_load_error', 1, expect.any(Object));

    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText('Buddy')).toBeInTheDocument();
  });

  it('falls back to the newest pets when none are featured', async () => {
    getFeaturedPetsMock.mockResolvedValue([]);
    getRecentPetsMock.mockResolvedValue([{ pet_id: 'p-9', name: 'Newbie' }]);

    render(<HomePage />);

    expect(await screen.findByText('Newbie')).toBeInTheDocument();
  });

  it('shows an empty state when there are no pets at all', async () => {
    getFeaturedPetsMock.mockResolvedValue([]);
    getRecentPetsMock.mockResolvedValue([]);

    render(<HomePage />);

    expect(await screen.findByText(/no pets listed right now/i)).toBeInTheDocument();
  });
});
