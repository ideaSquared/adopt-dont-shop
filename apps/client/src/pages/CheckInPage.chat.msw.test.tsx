/**
 * "Talk to the rescue" on the struggling thank-you screen (#1911): the adopter
 * opens the application's rescue-inbox chat through POST /api/v1/chats with
 * only the application id, then lands in that chat.
 */
import React from 'react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useParams } from 'react-router';
import { configureAxe, type AxeMatchers } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';
import type { AdopterCheckIn, CheckInMood } from '@/services/checkInService';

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

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return {
    ...actual,
    useAuth: () => ({ isAuthenticated: true, isLoading: false, user: null }),
  };
});

vi.mock('@adopt-dont-shop/lib.feature-flags', () => ({
  useFeatureGate: () => ({ value: true }),
}));

// The global test setup replaces lib.components with stubs; render the real
// components so the axe check sees the markup adopters get.
vi.unmock('@adopt-dont-shop/lib.components');

const { ThemeProvider } = await import('@adopt-dont-shop/lib.components');
const { CheckInPage } = await import('./CheckInPage');

const CHECK_IN_ID = '11111111-1111-4111-8111-111111111111';
const APPLICATION_ID = '22222222-2222-4222-8222-222222222222';
const CHAT_ID = '55555555-5555-4555-8555-555555555555';

const pendingCheckIn: AdopterCheckIn = {
  checkInId: CHECK_IN_ID,
  applicationId: APPLICATION_ID,
  rescueId: '33333333-3333-4333-8333-333333333333',
  petId: '44444444-4444-4444-8444-444444444444',
  offsetDays: 3,
  dueAt: '2026-12-01T09:00:00.000Z',
  sentAt: '2026-12-01T09:05:00.000Z',
  respondedAt: null,
  mood: null,
};

const openChatBodies: unknown[] = [];

const server = setupServer(
  http.get('*/api/v1/csrf-token', () => HttpResponse.json({ csrfToken: 'test-token' })),
  http.get('*/api/v1/check-ins', () => HttpResponse.json({ data: [pendingCheckIn] })),
  http.post('*/api/v1/check-ins/:checkInId/response', async ({ request }) => {
    const { mood } = (await request.json()) as { mood: CheckInMood };
    return HttpResponse.json({
      data: { ...pendingCheckIn, mood, respondedAt: '2026-12-02T10:00:00.000Z' },
    });
  }),
  http.post('*/api/v1/chats', async ({ request }) => {
    openChatBodies.push(await request.json());
    return HttpResponse.json(
      { chat: { chatId: CHAT_ID, applicationId: APPLICATION_ID }, created: true },
      { status: 201 }
    );
  })
);

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
afterEach(() => {
  server.resetHandlers();
  openChatBodies.length = 0;
});
afterAll(() => server.close());

const ChatProbe = () => {
  const { conversationId } = useParams<{ conversationId: string }>();
  return <p data-testid='chat'>{conversationId}</p>;
};

const renderPage = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter initialEntries={[`/check-ins/${CHECK_IN_ID}`]}>
          <main>
            <Routes>
              <Route path='/check-ins/:checkInId' element={<CheckInPage />} />
              <Route path='/chat/:conversationId' element={<ChatProbe />} />
            </Routes>
          </main>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
};

const answer = async (user: ReturnType<typeof userEvent.setup>, mood: RegExp) => {
  await user.click(await screen.findByRole('button', { name: mood }));
  await user.click(screen.getByRole('button', { name: /send answer/i }));
  await screen.findByRole('heading', { name: /thank you for letting us know/i });
};

describe('CheckInPage, talking to the rescue after a struggling answer', () => {
  it('opens the application chat with only the application id and goes to it', async () => {
    const user = userEvent.setup();
    renderPage();

    await answer(user, /struggling/i);
    await user.click(screen.getByRole('button', { name: /talk to the rescue/i }));

    expect(await screen.findByTestId('chat')).toHaveTextContent(CHAT_ID);
    expect(openChatBodies).toEqual([{ applicationId: APPLICATION_ID }]);
  });

  it('does not offer the chat when the answer is not struggling', async () => {
    const user = userEvent.setup();
    renderPage();

    await answer(user, /some challenges/i);

    expect(screen.queryByRole('button', { name: /talk to the rescue/i })).not.toBeInTheDocument();
  });

  it('stays on the page and says so when the chat cannot be opened', async () => {
    server.use(
      http.post('*/api/v1/chats', () =>
        HttpResponse.json({ error: 'unavailable' }, { status: 503 })
      )
    );
    const user = userEvent.setup();
    renderPage();

    await answer(user, /struggling/i);
    await user.click(screen.getByRole('button', { name: /talk to the rescue/i }));

    expect(await screen.findByText(/the chat could not be opened/i)).toBeInTheDocument();
    expect(screen.queryByTestId('chat')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /talk to the rescue/i })).toBeEnabled();
  });

  it('has no axe violations on the struggling thank-you screen', async () => {
    const user = userEvent.setup();
    renderPage();

    await answer(user, /struggling/i);
    await screen.findByRole('button', { name: /talk to the rescue/i });

    expect(await axe(document.body)).toHaveNoViolations();
  });
});
