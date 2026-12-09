/**
 * Behavioural tests for the rescue's Check-ins page (#1909). Staff see the
 * post-adoption check-ins sent to their adopters, with each answer and note,
 * and can narrow the list to the ones that need attention (answered
 * "struggling").
 *
 * Requests go through the real apiService and MSW, which stands in for the
 * gateway's GET /api/v1/rescues/:rescueId/check-ins and POST /api/v1/chats
 * routes. Staff can message an adopter who is struggling (#1911).
 */

import { apiService } from '@adopt-dont-shop/lib.api';
import { toast } from '@adopt-dont-shop/lib.components';
import { within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, screen, userEvent } from '../test-utils';
import type { RescueCheckIn } from '../services/checkInsService';
import CheckIns from './CheckIns';

const API = 'http://localhost:5000';
const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
const CHECK_INS_URL = `${API}/api/v1/rescues/${RESCUE_ID}/check-ins`;

vi.mock('../hooks/useMyRescueId', () => ({
  useMyRescueId: () => RESCUE_ID,
}));

// The chat list lives in lib.chat's provider, which needs a socket; the page
// only asks it to reload so Communication can find the new chat.
const loadConversations = vi.fn(async () => undefined);
let canCreateChats: boolean;
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useHasPermission: (permission: string) => ({
    allowed: permission === 'chats.create' && canCreateChats,
    isLoading: false,
    error: null,
  }),
}));
vi.mock('../contexts/ChatContext', () => ({
  useChat: () => ({ loadConversations }),
}));

const struggling: RescueCheckIn = {
  checkInId: 'ci-1',
  applicationId: 'app-1',
  adopterId: 'adopter-1',
  petId: 'pet-1',
  offsetDays: 21,
  dueAt: '2026-11-20T09:00:00.000Z',
  sentAt: '2026-11-20T09:00:00.000Z',
  respondedAt: '2026-11-22T18:30:00.000Z',
  mood: 'struggling',
  note: 'She will not settle at night.',
};

const goingWell: RescueCheckIn = {
  checkInId: 'ci-2',
  applicationId: 'app-2',
  adopterId: 'adopter-2',
  petId: 'pet-2',
  offsetDays: 3,
  dueAt: '2026-11-25T09:00:00.000Z',
  sentAt: '2026-11-25T09:00:00.000Z',
  respondedAt: '2026-11-25T12:00:00.000Z',
  mood: 'going_well',
  note: null,
};

const unanswered: RescueCheckIn = {
  checkInId: 'ci-3',
  applicationId: 'app-3',
  adopterId: 'adopter-3',
  petId: 'pet-3',
  offsetDays: 90,
  dueAt: '2026-12-01T09:00:00.000Z',
  sentAt: '2026-12-01T09:00:00.000Z',
  respondedAt: null,
  mood: null,
  note: null,
};

let stored: RescueCheckIn[];
let totalOverride: number | null;
let requests: URLSearchParams[];
let chatRequests: unknown[];

const server = setupServer(
  http.get(CHECK_INS_URL, ({ request }) => {
    const params = new URL(request.url).searchParams;
    requests = [...requests, params];
    const page = Number(params.get('page') ?? '1');
    const limit = Number(params.get('limit') ?? '20');
    const matching =
      params.get('needsAttention') === 'true'
        ? stored.filter(c => c.mood === 'struggling')
        : stored;
    const total = totalOverride ?? matching.length;
    return HttpResponse.json({
      data: matching,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }),
  http.post(`${API}/api/v1/chats`, async ({ request }) => {
    chatRequests = [...chatRequests, await request.json()];
    return HttpResponse.json(
      { chat: { chatId: 'chat-9', applicationId: 'app-1', participantUserIds: [] }, created: true },
      { status: 201 }
    );
  }),
  http.get(`${API}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'test-csrf' }))
);

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledRequest: 'warn' });
});
beforeEach(() => {
  stored = [struggling, goingWell, unanswered];
  totalOverride = null;
  requests = [];
  chatRequests = [];
  canCreateChats = true;
  loadConversations.mockClear();
  window.history.pushState({}, '', '/check-ins');
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const rows = async () => {
  const table = await screen.findByRole('table');
  return within(table).getAllByRole('row').slice(1);
};

describe('Check-ins page', () => {
  it('lists every check-in with its answer and note', async () => {
    renderWithProviders(<CheckIns />);

    expect(screen.getByRole('heading', { level: 1, name: 'Check-ins' })).toBeInTheDocument();
    const [first, second, third] = await rows();

    expect(within(first).getByText('Day 21')).toBeInTheDocument();
    expect(within(first).getByText('Struggling')).toBeInTheDocument();
    expect(within(first).getByText('She will not settle at night.')).toBeInTheDocument();

    expect(within(second).getByText('Going well')).toBeInTheDocument();
    expect(within(second).getByText('No note')).toBeInTheDocument();

    expect(within(third).getByText('Day 90')).toBeInTheDocument();
    expect(within(third).getByText('Awaiting answer')).toBeInTheDocument();
  });

  it('links each check-in to its application and pet', async () => {
    renderWithProviders(<CheckIns />);

    const [first] = await rows();
    expect(within(first).getByRole('link', { name: 'View application' })).toHaveAttribute(
      'href',
      '/applications/app-1'
    );
    expect(within(first).getByRole('link', { name: 'View pet' })).toHaveAttribute(
      'href',
      '/pets/pet-1'
    );
  });

  it('shows only struggling answers when filtered to needs attention', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CheckIns />);
    expect(await rows()).toHaveLength(3);

    await user.selectOptions(screen.getByLabelText('Show'), 'Needs attention');

    expect(
      await screen.findByRole('heading', { name: 'Check-ins that need attention' })
    ).toBeInTheDocument();
    const filtered = await rows();
    expect(filtered).toHaveLength(1);
    expect(within(filtered[0]).getByText('Struggling')).toBeInTheDocument();
    expect(requests.at(-1)?.get('needsAttention')).toBe('true');
    expect(window.location.search).toBe('?needsAttention=true');
  });

  it('opens on the needs-attention list from a shared link', async () => {
    window.history.pushState({}, '', '/check-ins?needsAttention=true');
    renderWithProviders(<CheckIns />);

    expect(await rows()).toHaveLength(1);
    expect(screen.getByLabelText('Show')).toHaveValue('needs-attention');
  });

  it('says so when no adopter needs attention', async () => {
    stored = [goingWell];
    window.history.pushState({}, '', '/check-ins?needsAttention=true');
    renderWithProviders(<CheckIns />);

    expect(await screen.findByText('No adopter has said they are struggling.')).toBeInTheDocument();
  });

  it('says so when no check-ins have been sent', async () => {
    stored = [];
    renderWithProviders(<CheckIns />);

    expect(await screen.findByText('No check-ins have been sent yet.')).toBeInTheDocument();
  });

  it('pages through a long list', async () => {
    totalOverride = 45;
    const user = userEvent.setup();
    renderWithProviders(<CheckIns />);

    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next page' }));

    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();
    expect(requests.at(-1)?.get('page')).toBe('2');
  });

  it('reports a failed load and retries', async () => {
    server.use(
      http.get(CHECK_INS_URL, () => HttpResponse.json({ error: 'Unavailable' }, { status: 503 }), {
        once: true,
      })
    );
    const user = userEvent.setup();
    renderWithProviders(<CheckIns />);

    expect(await screen.findByText('Unable to load check-ins')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await rows()).toHaveLength(3);
  });

  it('offers a chat only on struggling answers', async () => {
    renderWithProviders(<CheckIns />);

    const [first, second, third] = await rows();
    expect(within(first).getByRole('button', { name: 'Message adopter' })).toBeInTheDocument();
    expect(within(second).queryByRole('button', { name: 'Message adopter' })).toBeNull();
    expect(within(third).queryByRole('button', { name: 'Message adopter' })).toBeNull();
  });

  it('hides the chat button from staff who cannot start chats', async () => {
    canCreateChats = false;
    renderWithProviders(<CheckIns />);

    const [first] = await rows();
    expect(within(first).getByText('Struggling')).toBeInTheDocument();
    expect(within(first).queryByRole('button', { name: 'Message adopter' })).toBeNull();
  });

  it('opens a chat with the adopter on the application and shows it in Communication', async () => {
    const user = userEvent.setup();
    renderWithProviders(<CheckIns />);

    const [first] = await rows();
    await user.click(within(first).getByRole('button', { name: 'Message adopter' }));

    await vi.waitFor(() => expect(window.location.pathname).toBe('/communication'));
    expect(window.location.search).toBe('?conversation=chat-9');
    expect(chatRequests).toEqual([{ applicationId: 'app-1', otherUserId: 'adopter-1' }]);
    expect(loadConversations).toHaveBeenCalledTimes(1);
  });

  it('says so when the chat cannot be opened', async () => {
    server.use(
      http.post(`${API}/api/v1/chats`, () =>
        HttpResponse.json({ error: 'Unavailable' }, { status: 503 })
      )
    );
    const toastError = vi.spyOn(toast, 'error').mockImplementation(() => 'toast-id');
    const user = userEvent.setup();
    renderWithProviders(<CheckIns />);

    const [first] = await rows();
    await user.click(within(first).getByRole('button', { name: 'Message adopter' }));

    await vi.waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        'Could not open a chat with this adopter. Please try again.'
      )
    );
    expect(window.location.pathname).toBe('/check-ins');
    expect(loadConversations).not.toHaveBeenCalled();
    toastError.mockRestore();
  });
});
