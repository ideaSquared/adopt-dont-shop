import { vi, describe, it, expect } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RescueSettings from './RescueSettings';
import { apiService } from '../services/libraryServices';

// Mock all heavy dependencies to focus on tab/hash behaviour
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({ user: { userId: '1', rescueId: 'r1' } }),
  // ADS-757: hook now returns { allowed, isLoading, error }.
  useHasPermission: () => ({ allowed: true, isLoading: false, error: null }),
}));

vi.mock('@adopt-dont-shop/lib.components', async importOriginal => {
  const React = await import('react');
  // Real Tabs: the page's tab behaviour is part of what these tests cover.
  const { Tabs, PageHeader, ErrorState } =
    await importOriginal<typeof import('@adopt-dont-shop/lib.components')>();
  return {
    Tabs,
    PageHeader,
    ErrorState,
    toast: { success: vi.fn(), error: vi.fn() },
    Skeleton: (props: Record<string, unknown>) =>
      React.createElement('div', { 'aria-hidden': 'true', ...props }),
    SkeletonText: () => React.createElement('div', { 'aria-hidden': 'true' }),
    SkeletonCard: () => React.createElement('div', { 'aria-hidden': 'true' }),
  };
});

vi.mock('../services/libraryServices', () => ({
  apiService: {
    get: vi.fn().mockImplementation((url: string) => {
      if (url.includes('/staff/me')) {
        return Promise.resolve({ data: { rescueId: 'r1' } });
      }
      return Promise.resolve({ data: { rescueId: 'r1', name: 'Test Rescue', settings: {} } });
    }),
    put: vi.fn().mockResolvedValue({}),
  },
  rescueService: { updateAdoptionPolicies: vi.fn().mockResolvedValue({}) },
}));

vi.mock('@adopt-dont-shop/lib.permissions', () => ({
  RESCUE_SETTINGS_UPDATE: 'rescue:settings:update',
}));

vi.mock('../components/rescue/RescueProfileForm', () => ({
  default: ({
    rescue,
  }: {
    rescue: { address: { street: string }; donationUrl?: string } | null;
  }) => (
    <div data-testid="profile-form" data-donation-url={rescue?.donationUrl ?? ''}>
      {rescue?.address.street}
    </div>
  ),
}));

vi.mock('../components/rescue/AdoptionPolicyForm', () => ({
  default: () => <div data-testid="policy-form">Policy Form</div>,
}));

vi.mock('../components/rescue/AdoptionAgreementForm', () => ({
  default: ({ rescueId }: { rescueId: string }) => (
    <div data-testid="agreement-form">{rescueId}</div>
  ),
}));

vi.mock('../components/rescue/WebsiteWidgetForm', () => ({
  default: ({ rescueId, verified }: { rescueId: string; verified: boolean }) => (
    <div data-testid="widget-form">{`${rescueId} ${verified ? 'verified' : 'not verified'}`}</div>
  ),
}));

vi.mock('../components/rescue/QuestionsBuilder', () => ({
  default: () => <div data-testid="questions-builder">Questions</div>,
}));

const LocationProbe = () => {
  const { pathname, hash } = useLocation();
  return <div data-testid="location">{`${pathname}${hash}`}</div>;
};

const renderWithRoute = (initialRoute: string) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[initialRoute]}>
        <RescueSettings />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>
  );

const waitForTabsToLoad = () =>
  waitFor(() => {
    expect(screen.getByRole('tab', { name: /rescue profile/i })).toBeInTheDocument();
  });

describe('RescueSettings tab persistence via URL hash', () => {
  it('defaults to profile tab when no hash is present', async () => {
    renderWithRoute('/settings');
    await waitForTabsToLoad();
    const profileButton = screen.getByRole('tab', { name: /rescue profile/i });
    expect(profileButton).toHaveAttribute('aria-selected', 'true');
  });

  it.each(['#preferences', '#security', '#appearance'])(
    'redirects the old %s hash to /user-settings',
    async hash => {
      renderWithRoute(`/settings${hash}`);
      expect(await screen.findByTestId('location')).toHaveTextContent(`/user-settings${hash}`);
      expect(screen.queryByRole('tab', { name: /rescue profile/i })).not.toBeInTheDocument();
    }
  );

  it('no longer renders the personal settings tabs', async () => {
    renderWithRoute('/settings');
    await waitForTabsToLoad();
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual([
      'Rescue Profile',
      'Adoption Policies',
      'Adoption Agreement',
      'Application Questions',
      'Website Widget',
    ]);
  });

  it('falls back to profile for invalid hash values', async () => {
    renderWithRoute('/settings#nonexistent');
    await waitForTabsToLoad();
    const profileButton = screen.getByRole('tab', { name: /rescue profile/i });
    expect(profileButton).toHaveAttribute('aria-selected', 'true');
  });

  it('switches tab when a tab button is clicked', async () => {
    renderWithRoute('/settings');
    await waitForTabsToLoad();
    fireEvent.click(screen.getByRole('tab', { name: /adoption policies/i }));
    // Navigate triggers re-render; wait for tabs to re-appear
    await waitForTabsToLoad();
    const policiesButton = screen.getByRole('tab', { name: /adoption policies/i });
    expect(policiesButton).toHaveAttribute('aria-selected', 'true');
  });
});

describe('RescueSettings adoption agreement tab', () => {
  it('opens from its link with the agreement editor for this rescue', async () => {
    renderWithRoute('/settings#agreement');
    await waitForTabsToLoad();
    expect(screen.getByRole('tab', { name: /adoption agreement/i })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('agreement-form')).toHaveTextContent('r1');
  });
});

describe('RescueSettings website widget tab', () => {
  it('opens from its link with the widget settings for this rescue', async () => {
    renderWithRoute('/settings#widget');
    await waitForTabsToLoad();
    expect(screen.getByRole('tab', { name: /website widget/i })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByTestId('widget-form')).toHaveTextContent('r1 not verified');
  });
});

describe('RescueSettings application questions tab', () => {
  it('maps the snake_case gateway rescue for the questions builder and profile form', async () => {
    vi.mocked(apiService.get).mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('/staff/me')
          ? { data: { rescueId: 'r1' } }
          : {
              data: {
                rescue_id: 'r1',
                name: 'Test Rescue',
                address: '1 High Street',
                city: 'York',
                postcode: 'YO1 1AA',
                country: 'United Kingdom',
                status: 'verified',
                settings: {},
              },
            }
      )
    );
    renderWithRoute('/settings#questions');
    expect(await screen.findByTestId('questions-builder')).toBeInTheDocument();
    expect(screen.queryByText(/loading rescue information/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('profile-form')).toHaveTextContent('1 High Street');
  });
});

describe('RescueSettings donation link', () => {
  const mockRescueResponse = (donationUrl: string | null) =>
    vi.mocked(apiService.get).mockImplementation((url: string) =>
      Promise.resolve(
        url.includes('/staff/me')
          ? { data: { rescueId: 'r1' } }
          : {
              data: {
                rescue_id: 'r1',
                name: 'Test Rescue',
                address: '1 High Street',
                city: 'York',
                postcode: 'YO1 1AA',
                country: 'GB',
                status: 'verified',
                donation_url: donationUrl,
                settings: {},
              },
            }
      )
    );

  it('passes the saved donation link from the gateway view to the profile form', async () => {
    mockRescueResponse('https://www.justgiving.com/testrescue');
    renderWithRoute('/settings');
    expect(await screen.findByTestId('profile-form')).toHaveAttribute(
      'data-donation-url',
      'https://www.justgiving.com/testrescue'
    );
  });

  it('gives the form no donation link when the rescue has none', async () => {
    mockRescueResponse(null);
    renderWithRoute('/settings');
    expect(await screen.findByTestId('profile-form')).toHaveAttribute('data-donation-url', '');
  });
});

describe('RescueSettings load failure', () => {
  it('shows a plain message instead of the raw error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(apiService.get).mockImplementationOnce(() => Promise.resolve({ data: {} }));

    renderWithRoute('/settings');

    expect(await screen.findByText(/we couldn't load your settings/i)).toBeInTheDocument();
    expect(screen.queryByText(/no rescue id found/i)).not.toBeInTheDocument();
  });
});
