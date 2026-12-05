/**
 * ADS-587: When chat init fails on the pet details page, we surface a
 * `toast.error` with a "Retry" action — replacing the legacy native alert.
 * Chat init failures are usually transient, so the retry is genuinely useful.
 *
 * ADS-638: Signed-out users now see auth-aware CTAs that route to
 * `/login?redirect=…` rather than opening a post-click modal. After
 * sign-in the user returns to the pet page (for contact) or jumps to
 * the application flow (for apply).
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@/test-utils/render';
import userEvent from '@testing-library/user-event';
import { toast } from '@adopt-dont-shop/lib.components';
import { setAnalyticsConsent } from '@adopt-dont-shop/lib.observability';

const startConversationMock = vi.fn();
const getPetByIdMock = vi.fn();
const getRescueMock = vi.fn().mockResolvedValue({ rescueId: 'rescue-1', name: 'Happy Tails' });
const isFavoriteMock = vi.fn();
const recordViewMock = vi.fn();

const authStateMock = {
  isAuthenticated: true,
};

// The cached device location the page reads (it must never prompt for one).
const geoMock = {
  latitude: undefined as number | undefined,
  longitude: undefined as number | undefined,
  hasLocation: false,
  requestLocation: vi.fn(),
};

vi.mock('@/hooks/useGeolocation', () => ({
  useGeolocation: () => geoMock,
}));

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useParams: () => ({ id: 'pet-1' }),
    useNavigate: () => vi.fn(),
  };
});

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
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
      updateProfile: vi.fn(),
      refreshUser: vi.fn(),
    }),
  };
});

vi.mock('@/contexts/ChatContext', () => ({
  useChat: () => ({ startConversation: startConversationMock }),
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
      isFavorite: (...args: unknown[]) => isFavoriteMock(...args),
      recordView: (...args: unknown[]) => recordViewMock(...args),
      addToFavorites: vi.fn(),
      removeFromFavorites: vi.fn(),
    },
    rescueService: {
      getRescue: (...args: unknown[]) => getRescueMock(...args),
    },
  };
});

import { PetDetailsPage } from './PetDetailsPage';

/**
 * Narrow the mocked toast call's untyped `action` argument to a plain
 * { label, onClick } shape so the test can assert on the retry handler.
 * The intermediate `Record<string, unknown>` cast is the minimum needed to
 * read a property off `object` after the runtime `in` check.
 */
const isActionObject = (
  value: unknown
): value is { label: unknown; onClick: (event: unknown) => void } => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (!('label' in value) || !('onClick' in value)) {
    return false;
  }
  const record: Record<string, unknown> = value;
  return typeof record.onClick === 'function';
};

describe('PetDetailsPage CTA hierarchy (ADS-639)', () => {
  beforeEach(() => {
    authStateMock.isAuthenticated = true;
    startConversationMock.mockReset();
    getPetByIdMock.mockReset();
    isFavoriteMock.mockReset();

    getPetByIdMock.mockResolvedValue({
      pet_id: 'pet-1',
      name: 'Luna',
      type: 'dog',
      status: 'available',
      rescue_id: 'rescue-1',
      rescue: { name: 'Happy Tails', location: 'Bristol' },
      images: [],
    });
    isFavoriteMock.mockResolvedValue(false);
  });

  it('renders exactly one primary "Apply to Adopt" CTA, presents "Contact Rescue" as a secondary affordance framed as asking a question before applying, and keeps "View Rescue Profile" as a tertiary link (not a button)', async () => {
    render(<PetDetailsPage />);

    // Primary CTA: a single "Apply to Adopt" action linking to the
    // application form. No other CTA on the page should share the
    // "Apply to Adopt" label.
    const applyLinks = await screen.findAllByRole('link', { name: /apply to adopt/i });
    expect(applyLinks).toHaveLength(1);
    expect(applyLinks[0]).toHaveAttribute('href', '/apply/pet-1');

    // No competing primary CTA: nothing else uses the "Apply" / "Adopt"
    // call-to-action phrasing as a button.
    expect(screen.queryByRole('button', { name: /apply to adopt/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^adopt/i })).not.toBeInTheDocument();

    // Secondary affordance: the rescue-contact action is a button whose
    // accessible name frames it as asking a question *before* applying
    // — not as a competing primary CTA labelled "Contact Rescue".
    expect(
      screen.getByRole('button', { name: /ask a question before applying/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^contact rescue$/i })).not.toBeInTheDocument();

    // Tertiary: "View Rescue Profile" remains an inline link to the
    // rescue page, not a button-styled action.
    const rescueProfileLinks = screen.getAllByRole('link', { name: /view rescue profile/i });
    expect(rescueProfileLinks.length).toBeGreaterThan(0);
    rescueProfileLinks.forEach(link => {
      expect(link).toHaveAttribute('href', '/rescues/rescue-1');
    });
    expect(screen.queryByRole('button', { name: /view rescue profile/i })).not.toBeInTheDocument();
  });
});

describe('PetDetailsPage chat init failure', () => {
  beforeEach(() => {
    authStateMock.isAuthenticated = true;
    startConversationMock.mockReset();
    getPetByIdMock.mockReset();
    isFavoriteMock.mockReset();
    vi.mocked(toast.error).mockReset();

    getPetByIdMock.mockResolvedValue({
      pet_id: 'pet-1',
      name: 'Luna',
      type: 'dog',
      status: 'available',
      rescue_id: 'rescue-1',
      images: [],
    });
    isFavoriteMock.mockResolvedValue(false);
  });

  it('shows a toast.error with a Retry action when startConversation fails', async () => {
    const user = userEvent.setup();
    startConversationMock.mockRejectedValueOnce(new Error('network down'));

    render(<PetDetailsPage />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /ask a question before applying/i })
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /ask a question before applying/i }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledTimes(1);
    });

    const [message, options] = vi.mocked(toast.error).mock.calls[0];
    expect(typeof message).toBe('string');
    expect(String(message)).toMatch(/failed to start conversation/i);

    const action = options?.action;
    expect(isActionObject(action)).toBe(true);
    if (isActionObject(action)) {
      expect(action.label).toBe('Retry');
    }
  });
});

describe('PetDetailsPage favouriting feedback', () => {
  beforeEach(() => {
    authStateMock.isAuthenticated = true;
    getPetByIdMock.mockReset();
    isFavoriteMock.mockReset();
    vi.mocked(toast.success).mockReset();

    getPetByIdMock.mockResolvedValue({
      pet_id: 'pet-1',
      name: 'Luna',
      type: 'dog',
      status: 'available',
      rescue_id: 'rescue-1',
      images: [],
    });
    isFavoriteMock.mockResolvedValue(false);
  });

  it('confirms with a toast when a pet is saved to favourites', async () => {
    const user = userEvent.setup();

    render(<PetDetailsPage />);

    await user.click(await screen.findByRole('button', { name: /add to favourites/i }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith('Saved to your favourites');
    });
  });
});

describe('PetDetailsPage signed-out CTAs (ADS-638)', () => {
  beforeEach(() => {
    authStateMock.isAuthenticated = false;
    startConversationMock.mockReset();
    getPetByIdMock.mockReset();
    isFavoriteMock.mockReset();

    getPetByIdMock.mockResolvedValue({
      pet_id: 'pet-1',
      name: 'Luna',
      type: 'dog',
      status: 'available',
      rescue_id: 'rescue-1',
      images: [],
    });
    isFavoriteMock.mockResolvedValue(false);
  });

  it('still renders pet details for a signed-out visitor (deep-link sharing works)', async () => {
    render(<PetDetailsPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: /luna/i })).toBeInTheDocument();
    });
  });

  it('shows a "Sign in to apply" CTA linking to /login with a return URL to the apply page', async () => {
    render(<PetDetailsPage />);

    const applyLink = await screen.findByRole('link', { name: /sign in to apply/i });
    expect(applyLink).toHaveAttribute(
      'href',
      `/login?redirect=${encodeURIComponent('/apply/pet-1')}`
    );
  });

  it('shows a "Sign in to message rescue" CTA that returns the user back to the pet page with action=contact', async () => {
    render(<PetDetailsPage />);

    const contactLink = await screen.findByRole('link', { name: /sign in to message rescue/i });
    expect(contactLink).toHaveAttribute(
      'href',
      `/login?redirect=${encodeURIComponent('/pets/pet-1?action=contact')}`
    );
  });

  it('does not show the original "Apply to Adopt" or "Contact Rescue" buttons to signed-out users', async () => {
    render(<PetDetailsPage />);

    await screen.findByRole('link', { name: /sign in to apply/i });

    expect(screen.queryByRole('link', { name: /^apply to adopt$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^contact rescue$/i })).not.toBeInTheDocument();
  });

  it('does not open a login modal when the page renders for a signed-out visitor', async () => {
    render(<PetDetailsPage />);

    await screen.findByRole('link', { name: /sign in to apply/i });

    expect(
      screen.queryByRole('heading', { name: /join adopt don't shop/i })
    ).not.toBeInTheDocument();
  });
});

describe('PetDetailsPage signed-in CTAs (ADS-638 regression)', () => {
  beforeEach(() => {
    authStateMock.isAuthenticated = true;
    startConversationMock.mockReset();
    getPetByIdMock.mockReset();
    isFavoriteMock.mockReset();

    getPetByIdMock.mockResolvedValue({
      pet_id: 'pet-1',
      name: 'Luna',
      type: 'dog',
      status: 'available',
      rescue_id: 'rescue-1',
      images: [],
    });
    isFavoriteMock.mockResolvedValue(false);
  });

  it('renders the "Apply to Adopt" link pointing at the apply route', async () => {
    render(<PetDetailsPage />);

    const applyLink = await screen.findByRole('link', { name: /^apply to adopt$/i });
    expect(applyLink).toHaveAttribute('href', '/apply/pet-1');
  });

  it('renders the rescue-contact button (now framed as asking a question before applying) for signed-in users', async () => {
    render(<PetDetailsPage />);

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /ask a question before applying/i })
      ).toBeInTheDocument();
    });
  });
});

describe('PetDetailsPage distance', () => {
  const basePet = {
    pet_id: 'pet-1',
    name: 'Luna',
    type: 'dog',
    status: 'available',
    rescue_id: 'rescue-1',
    images: [],
  };

  beforeEach(() => {
    authStateMock.isAuthenticated = true;
    getPetByIdMock.mockReset();
    isFavoriteMock.mockReset();
    isFavoriteMock.mockResolvedValue(false);
    geoMock.requestLocation.mockReset();
    geoMock.latitude = undefined;
    geoMock.longitude = undefined;
    geoMock.hasLocation = false;
  });

  it('asks for the distance with the cached location and shows it, to one decimal place', async () => {
    geoMock.latitude = 51.5074;
    geoMock.longitude = -0.1278;
    geoMock.hasLocation = true;
    getPetByIdMock.mockResolvedValue({ ...basePet, distance: 164.2 });

    render(<PetDetailsPage />);

    expect(await screen.findByText('164.2 mi away')).toBeInTheDocument();
    expect(getPetByIdMock).toHaveBeenCalledWith('pet-1', {
      latitude: 51.5074,
      longitude: -0.1278,
    });
  });

  it('shows whole-mile distances with a trailing decimal', async () => {
    geoMock.latitude = 51.5;
    geoMock.longitude = -0.12;
    geoMock.hasLocation = true;
    getPetByIdMock.mockResolvedValue({ ...basePet, distance: 8 });

    render(<PetDetailsPage />);

    expect(await screen.findByText('8.0 mi away')).toBeInTheDocument();
  });

  it('does not send a location or show a distance when none is known, and never prompts for one', async () => {
    getPetByIdMock.mockResolvedValue(basePet);

    render(<PetDetailsPage />);

    await screen.findByRole('link', { name: /^apply to adopt$/i });
    expect(getPetByIdMock).toHaveBeenCalledWith('pet-1');
    expect(screen.queryByText(/mi away/)).not.toBeInTheDocument();
    expect(geoMock.requestLocation).not.toHaveBeenCalled();
  });

  it('shows no distance when the rescue has no coordinates', async () => {
    geoMock.latitude = 51.5;
    geoMock.longitude = -0.12;
    geoMock.hasLocation = true;
    getPetByIdMock.mockResolvedValue(basePet);

    render(<PetDetailsPage />);

    await screen.findByRole('link', { name: /^apply to adopt$/i });
    expect(screen.queryByText(/mi away/)).not.toBeInTheDocument();
  });
});

describe('PetDetailsPage view beacon (views_today label)', () => {
  const setDoNotTrack = (value: string | null) =>
    Object.defineProperty(window.navigator, 'doNotTrack', { value, configurable: true });

  beforeEach(() => {
    authStateMock.isAuthenticated = true;
    startConversationMock.mockReset();
    getPetByIdMock.mockReset();
    isFavoriteMock.mockReset();
    recordViewMock.mockReset();
    recordViewMock.mockResolvedValue(undefined);
    window.localStorage.clear();
    setDoNotTrack(null);

    getPetByIdMock.mockResolvedValue({
      pet_id: 'pet-1',
      name: 'Luna',
      type: 'dog',
      status: 'available',
      rescue_id: 'rescue-1',
      images: [],
    });
    isFavoriteMock.mockResolvedValue(false);
  });

  it('reports the view once the pet has loaded for a signed-in user who allowed analytics', async () => {
    setAnalyticsConsent('granted');

    render(<PetDetailsPage />);

    await waitFor(() => expect(recordViewMock).toHaveBeenCalledWith('pet-1'));
  });

  it('does not report the view when analytics consent was not granted', async () => {
    render(<PetDetailsPage />);

    await screen.findByRole('link', { name: /^apply to adopt$/i });
    expect(recordViewMock).not.toHaveBeenCalled();
  });

  it('does not report the view when analytics consent was declined', async () => {
    setAnalyticsConsent('denied');

    render(<PetDetailsPage />);

    await screen.findByRole('link', { name: /^apply to adopt$/i });
    expect(recordViewMock).not.toHaveBeenCalled();
  });

  it('does not report the view when Do Not Track is on', async () => {
    setAnalyticsConsent('granted');
    setDoNotTrack('1');

    render(<PetDetailsPage />);

    await screen.findByRole('link', { name: /^apply to adopt$/i });
    expect(recordViewMock).not.toHaveBeenCalled();
  });

  it('does not report the view for a signed-out visitor', async () => {
    setAnalyticsConsent('granted');
    authStateMock.isAuthenticated = false;

    render(<PetDetailsPage />);

    expect((await screen.findAllByText('Luna')).length).toBeGreaterThan(0);
    expect(recordViewMock).not.toHaveBeenCalled();
  });

  it('still renders the pet when reporting the view fails', async () => {
    setAnalyticsConsent('granted');
    recordViewMock.mockRejectedValue(new Error('gateway down'));

    render(<PetDetailsPage />);

    await waitFor(() => expect(recordViewMock).toHaveBeenCalled());
    expect(await screen.findByRole('link', { name: /^apply to adopt$/i })).toBeInTheDocument();
  });
});

describe('PetDetailsPage donation link', () => {
  beforeEach(() => {
    authStateMock.isAuthenticated = false;
    getPetByIdMock.mockReset();
    isFavoriteMock.mockReset();
    getRescueMock.mockReset();

    getPetByIdMock.mockResolvedValue({
      pet_id: 'pet-1',
      name: 'Luna',
      type: 'dog',
      status: 'available',
      rescue_id: 'rescue-1',
      rescue: { name: 'Happy Tails', location: 'Bristol' },
      images: [],
    });
    isFavoriteMock.mockResolvedValue(false);
  });

  it("offers the pet's rescue donation page in a new tab when the rescue has set a link", async () => {
    getRescueMock.mockResolvedValue({
      rescueId: 'rescue-1',
      name: 'Happy Tails',
      donationUrl: 'https://www.justgiving.com/happytails',
    });

    render(<PetDetailsPage />);

    const donate = await screen.findByRole('link', { name: /donate to this rescue/i });
    expect(getRescueMock).toHaveBeenCalledWith('rescue-1');
    expect(donate).toHaveAttribute('href', 'https://www.justgiving.com/happytails');
    expect(donate).toHaveAttribute('target', '_blank');
    expect(donate.getAttribute('rel')).toContain('noopener');
    expect(donate).toHaveAccessibleName(/opens an external site in a new tab/i);
  });

  it('shows no Donate button when the rescue has no link', async () => {
    getRescueMock.mockResolvedValue({ rescueId: 'rescue-1', name: 'Happy Tails' });

    render(<PetDetailsPage />);

    await screen.findByRole('link', { name: /sign in to apply/i });
    await waitFor(() => expect(getRescueMock).toHaveBeenCalled());
    expect(screen.queryByRole('link', { name: /donate/i })).not.toBeInTheDocument();
  });
});
