/**
 * NotificationsPage auth guard
 *
 * Unauthenticated visitors must be redirected to /login; authenticated users
 * see the notifications list.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router';
import { ThemeProvider } from '@adopt-dont-shop/lib.components';

const mockIsAuthenticated = { value: true };
const logEventMock = vi.fn();

const notificationsStateMock: {
  notifications: unknown[];
  unreadCount: number;
  markAsRead: () => void;
  markAllAsRead: () => void;
  clearAll: () => void;
  isLoading: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMore: () => Promise<void>;
} = {
  notifications: [],
  unreadCount: 0,
  markAsRead: vi.fn(),
  markAllAsRead: vi.fn(),
  clearAll: vi.fn(),
  isLoading: false,
  hasMore: false,
  isLoadingMore: false,
  loadMore: vi.fn(async () => undefined),
};

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return {
    ...actual,
    useAuth: () => ({
      isAuthenticated: mockIsAuthenticated.value,
      user: null,
    }),
  };
});

vi.mock('@/contexts/NotificationsContext', () => ({
  useNotifications: () => notificationsStateMock,
}));

vi.mock('@/hooks/useStatsig', () => ({
  useStatsig: () => ({ logEvent: logEventMock }),
}));

import { NotificationsPage } from './NotificationsPage';

const renderPage = (initialEntry = '/notifications') =>
  render(
    <ThemeProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path='/notifications' element={<NotificationsPage />} />
          <Route path='/login' element={<div data-testid='login-page'>Login</div>} />
          <Route path='/applications/:id' element={<div data-testid='application-page' />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>
  );

describe('NotificationsPage auth guard', () => {
  beforeEach(() => {
    notificationsStateMock.notifications = [];
    notificationsStateMock.isLoading = false;
    notificationsStateMock.hasMore = false;
  });

  it('redirects unauthenticated visitors to /login', () => {
    mockIsAuthenticated.value = false;
    renderPage();
    expect(screen.getByTestId('login-page')).toBeInTheDocument();
  });

  it('renders the notifications page for authenticated users', () => {
    mockIsAuthenticated.value = true;
    renderPage();
    expect(screen.getByRole('heading', { name: /^notifications$/i, level: 1 })).toBeInTheDocument();
  });
});

// C6: standardise the empty and loading states on the shared QueryBoundary /
// EmptyState instead of bespoke markup.
describe('NotificationsPage states (C6)', () => {
  beforeEach(() => {
    mockIsAuthenticated.value = true;
    notificationsStateMock.notifications = [];
    notificationsStateMock.isLoading = false;
  });

  it('shows the shared empty state when there are no notifications', () => {
    notificationsStateMock.isLoading = false;
    renderPage();
    expect(screen.getByText(/no notifications yet/i)).toBeInTheDocument();
  });

  it('shows the loading state, not the empty state, while notifications load', () => {
    notificationsStateMock.isLoading = true;
    renderPage();
    expect(screen.queryByText(/no notifications yet/i)).not.toBeInTheDocument();
  });
});

describe('NotificationsPage timestamps', () => {
  beforeEach(() => {
    mockIsAuthenticated.value = true;
    notificationsStateMock.isLoading = false;
  });

  it('shows an en-GB date for notifications older than a day', () => {
    notificationsStateMock.notifications = [
      {
        id: 'n1',
        title: 'Old news',
        message: 'Something happened',
        createdAt: '2024-03-05T10:00:00Z',
        readAt: null,
      },
    ];
    renderPage();
    expect(screen.getByText('5 Mar 2024')).toBeInTheDocument();
  });
});

describe('NotificationsPage clicking a notification', () => {
  const unread = {
    id: 'n1',
    title: 'Application update',
    message: 'Your application moved forward',
    createdAt: '2024-03-05T10:00:00Z',
    readAt: null,
    actionUrl: '/applications/app-1',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAuthenticated.value = true;
    notificationsStateMock.isLoading = false;
  });

  it('marks an unread notification as read and opens its link', async () => {
    notificationsStateMock.notifications = [unread];
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: /application update/i }));

    expect(notificationsStateMock.markAsRead).toHaveBeenCalledWith('n1');
    expect(screen.getByTestId('application-page')).toBeInTheDocument();
  });

  it('reports the read to Statsig without any notification content', async () => {
    notificationsStateMock.notifications = [unread];
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: /application update/i }));

    expect(logEventMock).toHaveBeenCalledWith('notification_read', 1, { notification_id: 'n1' });
  });

  it('stays on the page and does not re-mark a read notification without a link', async () => {
    notificationsStateMock.notifications = [
      { ...unread, readAt: '2024-03-06T10:00:00Z', actionUrl: undefined },
    ];
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: /application update/i }));

    expect(notificationsStateMock.markAsRead).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: /^notifications$/i })).toBeInTheDocument();
  });
});

describe('NotificationsPage Statsig events', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAuthenticated.value = true;
    notificationsStateMock.isLoading = false;
    notificationsStateMock.notifications = [];
    notificationsStateMock.unreadCount = 0;
  });

  it('reports a page view with the counts for a signed-in visitor', () => {
    notificationsStateMock.notifications = [
      { id: 'n1', title: 'A', message: 'm', createdAt: '2026-01-01T00:00:00Z', readAt: null },
    ];
    notificationsStateMock.unreadCount = 1;
    renderPage();

    expect(logEventMock).toHaveBeenCalledWith('notifications_page_viewed', 1, {
      total_notifications: '1',
      unread_count: '1',
    });
  });

  it('reports nothing when a signed-out visitor is redirected', () => {
    mockIsAuthenticated.value = false;
    renderPage();

    expect(logEventMock).not.toHaveBeenCalled();
  });

  it('reports mark-all-read with how many were marked', async () => {
    notificationsStateMock.unreadCount = 3;
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: /mark all/i }));

    expect(logEventMock).toHaveBeenCalledWith('notifications_mark_all_read', 1, {
      notifications_marked: '3',
    });
  });
});

describe('NotificationsPage load more', () => {
  const item = { id: 'n-1', title: 'Hello', message: 'Message', createdAt: '2026-01-01T00:00:00Z' };

  beforeEach(() => {
    mockIsAuthenticated.value = true;
    notificationsStateMock.notifications = [item];
    notificationsStateMock.isLoading = false;
    notificationsStateMock.loadMore = vi.fn(async () => undefined);
  });

  it('offers to load more when the gateway has more notifications', async () => {
    notificationsStateMock.hasMore = true;
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Load more notifications' }));

    expect(notificationsStateMock.loadMore).toHaveBeenCalled();
  });

  it('hides the load more button on the last page', () => {
    notificationsStateMock.hasMore = false;
    renderPage();

    expect(
      screen.queryByRole('button', { name: 'Load more notifications' })
    ).not.toBeInTheDocument();
  });
});
