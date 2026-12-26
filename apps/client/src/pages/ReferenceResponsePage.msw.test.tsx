/**
 * Referee response page (#1941, step 7 of #1754): a referee opens the link they were emailed and
 * answers a short form, with no account.
 *
 * Requests go through the real service and MSW, which stands in for the gateway
 * (services/gateway/src/routes/reference-responses.ts).
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { configureAxe, type AxeMatchers } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';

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

// The global test setup replaces lib.components with stubs; render the real components so the
// labels, errors and focus are the ones referees get.
vi.unmock('@adopt-dont-shop/lib.components');

const { ThemeProvider } = await import('@adopt-dont-shop/lib.components');
const { RefereeLayout } = await import('@/components/layout/RefereeLayout');
const { ReferenceResponsePage } = await import('./ReferenceResponsePage');

const TOKEN = 'kY3v_example-token';
const LINK = `*/api/v1/reference-responses/${TOKEN}`;

const refuse = (status: number, error: string, headers?: Record<string, string>) => () =>
  HttpResponse.json({ error }, { status, headers });

let sent: unknown[];

const server = setupServer(
  http.get('*/api/v1/csrf-token', () => HttpResponse.json({ csrfToken: 'test-token' })),
  http.get(LINK, () =>
    HttpResponse.json({ success: true, data: { expiresAt: '2030-01-08T12:00:00.000Z' } })
  ),
  http.post(LINK, async ({ request }) => {
    sent = [...sent, await request.json()];
    return HttpResponse.json(
      { success: true, data: { respondedAt: '2030-01-01T09:00:00.000Z' } },
      { status: 201 }
    );
  })
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
  sent = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const renderPage = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } })}
    >
      <ThemeProvider>
        <MemoryRouter initialEntries={[`/reference-response/${TOKEN}`]}>
          <Routes>
            <Route element={<RefereeLayout />}>
              <Route path='/reference-response/:token' element={<ReferenceResponsePage />} />
            </Route>
            <Route path='*' element={<p>Another page</p>} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );

const heading = (name: RegExp) => screen.findByRole('heading', { level: 1, name });
const formHeading = () => heading(/give a reference/i);
const sendButton = () => screen.getByRole('button', { name: 'Send my answers' });

const fillIn = async (user: ReturnType<typeof userEvent.setup>) => {
  await formHeading();
  await user.type(screen.getByLabelText('Years'), '2');
  await user.type(screen.getByLabelText('Months'), '6');
  await user.type(screen.getByLabelText(/how do you know them/i), 'Neighbour');
  await user.click(screen.getByRole('radio', { name: /^4/ }));
  await user.type(screen.getByLabelText(/any concerns/i), 'None at all');
  await user.click(screen.getByRole('radio', { name: 'Yes' }));
};

describe('ReferenceResponsePage', () => {
  it('sends the answers and thanks the referee, with no sign-in', async () => {
    const user = userEvent.setup();
    renderPage();

    await fillIn(user);
    await user.click(sendButton());

    expect(await heading(/thank you/i)).toHaveFocus();
    expect(sent).toEqual([
      {
        knownForMonths: 30,
        relationship: 'Neighbour',
        suitabilityRating: 4,
        concerns: 'None at all',
        consentToContact: true,
      },
    ]);
    expect(screen.queryByRole('button', { name: 'Send my answers' })).not.toBeInTheDocument();
  });

  it('takes months alone, and no concerns', async () => {
    const user = userEvent.setup();
    renderPage();

    await formHeading();
    await user.type(screen.getByLabelText('Months'), '18');
    await user.type(screen.getByLabelText(/how do you know them/i), 'Vet');
    await user.click(screen.getByRole('radio', { name: /^1/ }));
    await user.click(screen.getByRole('radio', { name: 'No' }));
    await user.click(sendButton());

    await heading(/thank you/i);
    expect(sent).toEqual([
      { knownForMonths: 18, relationship: 'Vet', suitabilityRating: 1, consentToContact: false },
    ]);
  });

  it('says who sees the answers, for how long, and when the link stops working', async () => {
    renderPage();

    await formHeading();
    const notice = screen.getByRole('region', { name: /who sees your answers/i });
    expect(notice).toHaveTextContent(/the rescue handling the application/i);
    expect(notice).toHaveTextContent(/only for as long as the application is kept/i);
    expect(within(notice).getByRole('link', { name: /privacy policy/i })).toHaveAttribute(
      'href',
      '/privacy'
    );
    expect(screen.getByText(/8 Jan 2030/)).toBeInTheDocument();
  });

  describe('when answers are missing', () => {
    it('names each problem on its own field and moves to the first', async () => {
      const user = userEvent.setup();
      renderPage();

      await formHeading();
      await user.click(sendButton());

      const years = screen.getByLabelText('Years');
      expect(years).toHaveFocus();
      expect(years).toBeInvalid();
      expect(years).toHaveAccessibleDescription(/enter how long/i);
      const relationship = screen.getByLabelText(/how do you know them/i);
      expect(relationship).toBeInvalid();
      expect(relationship).toHaveAccessibleDescription(/enter how you know them/i);
      expect(screen.getByRole('group', { name: /how suitable/i })).toHaveAccessibleDescription(
        /choose a rating/i
      );
      expect(screen.getByRole('group', { name: /contact you/i })).toHaveAccessibleDescription(
        /choose yes or no/i
      );
      expect(sent).toEqual([]);
    });

    it('moves to a missing choice when that is the first problem', async () => {
      const user = userEvent.setup();
      renderPage();

      await formHeading();
      await user.type(screen.getByLabelText('Years'), '1');
      await user.type(screen.getByLabelText(/how do you know them/i), 'Friend');
      await user.click(sendButton());

      expect(screen.getByRole('radio', { name: /^1/ })).toHaveFocus();
    });

    it('clears a problem once its answer changes', async () => {
      const user = userEvent.setup();
      renderPage();

      await formHeading();
      await user.click(sendButton());
      await user.type(screen.getByLabelText(/how do you know them/i), 'Friend');

      expect(screen.queryByText(/enter how you know them/i)).not.toBeInTheDocument();
      expect(screen.getByText(/choose a rating/i)).toBeInTheDocument();
    });

    it.each([
      ['words', 'two', /whole numbers/i],
      ['part years', '1.5', /whole numbers/i],
      ['more than a lifetime', '101', /100 years or less/i],
    ])('asks again for %s in years', async (_label, typed, message) => {
      const user = userEvent.setup();
      renderPage();

      await formHeading();
      await user.type(screen.getByLabelText('Years'), typed);
      await user.click(sendButton());

      expect(screen.getByLabelText('Years')).toHaveAccessibleDescription(message);
    });
  });

  const deadLinks = [
    ['expired', 410, 'reference_request_expired', /this link has expired/i],
    ['used', 410, 'reference_request_already_used', /already been answered/i],
    ['invalid', 404, 'reference_request_invalid', /this link does not work/i],
  ] as const;

  it.each(deadLinks)(
    'explains an %s link and shows no form',
    async (_label, status, code, title) => {
      server.use(http.get(LINK, refuse(status, code)));
      renderPage();

      expect(await heading(title)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Send my answers' })).not.toBeInTheDocument();
    }
  );

  it('treats a link the gateway calls malformed as one that does not work', async () => {
    server.use(http.get(LINK, refuse(400, 'params/token must NOT have more than 100 characters')));
    renderPage();

    expect(await heading(/this link does not work/i)).toBeInTheDocument();
  });

  it.each(deadLinks)(
    'says so when the link turned out %s while the form was open',
    async (_label, status, code, title) => {
      server.use(http.post(LINK, refuse(status, code)));
      const user = userEvent.setup();
      renderPage();

      await fillIn(user);
      await user.click(sendButton());

      expect(await heading(title)).toHaveFocus();
      expect(screen.queryAllByText('Your answers were not sent.')).toHaveLength(
        code === 'reference_request_already_used' ? 0 : 1
      );
      expect(screen.queryByRole('button', { name: 'Send my answers' })).not.toBeInTheDocument();
    }
  );

  it('keeps the answers after a lost connection, and sends them on the next try', async () => {
    server.use(http.post(LINK, () => HttpResponse.error(), { once: true }));
    const user = userEvent.setup();
    renderPage();

    await fillIn(user);
    await user.click(sendButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(/check your connection/i);
    expect(screen.getByLabelText(/how do you know them/i)).toHaveValue('Neighbour');
    expect(screen.getByRole('radio', { name: /^4/ })).toBeChecked();
    await waitFor(() => expect(sendButton()).toHaveFocus());

    await user.click(sendButton());

    expect(await heading(/thank you/i)).toBeInTheDocument();
    expect(sent).toHaveLength(1);
  });

  it.each([
    [
      'how long to wait when there were too many tries',
      refuse(429, 'rate_limited', { 'Retry-After': '120' }),
      /wait 2 minutes/i,
    ],
    ['to check answers the service refused', refuse(400, 'invalid'), /check them and try again/i],
    ['to try again after a server fault', refuse(500, 'INTERNAL'), /something went wrong/i],
  ])('tells the referee %s, keeping the answers', async (_label, response, message) => {
    server.use(http.post(LINK, response));
    const user = userEvent.setup();
    renderPage();

    await fillIn(user);
    await user.click(sendButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText(/any concerns/i)).toHaveValue('None at all');
  });

  it.each([
    ['the connection failed', () => HttpResponse.error(), /check your connection/i],
    ['the service failed', refuse(503, 'UNAVAILABLE'), /something went wrong/i],
    ['there were too many tries', refuse(429, 'rate_limited'), /wait a few minutes/i],
  ])('offers another try when %s while opening the link', async (_label, response, message) => {
    server.use(http.get(LINK, response));
    const user = userEvent.setup();
    renderPage();

    await heading(/could not open this link/i);
    expect(screen.getByText(message)).toBeInTheDocument();

    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await formHeading()).toHaveFocus();
  });

  it('keeps the link out of the address other pages are told about', async () => {
    renderPage();
    await formHeading();

    expect(document.head.querySelector('meta[name="referrer"]')).toHaveAttribute(
      'content',
      'strict-origin'
    );
  });

  it('has no axe violations on the form, with errors, when sent or when expired', async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage();

    await formHeading();
    expect(await axe(document.body)).toHaveNoViolations();
    await user.click(sendButton());
    expect(await axe(document.body)).toHaveNoViolations();
    await fillIn(user);
    await user.click(sendButton());
    await heading(/thank you/i);
    expect(await axe(document.body)).toHaveNoViolations();
    unmount();

    server.use(http.get(LINK, refuse(410, 'reference_request_expired')));
    renderPage();
    await heading(/this link has expired/i);
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
