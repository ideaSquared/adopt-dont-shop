/**
 * Signing the adoption agreement on the application page (#1956), through the real services and
 * components against a mocked network.
 */
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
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

vi.mock('@adopt-dont-shop/lib.auth', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
    '@adopt-dont-shop/lib.auth'
  );
  return { ...actual, useAuth: () => ({ user: { firstName: 'Jamie', lastName: 'Rivers' } }) };
});

vi.mock('@/contexts/ChatContext', () => ({
  useChat: () => ({ conversations: [], startConversation: vi.fn() }),
}));

// The global test setup stubs lib.components; the axe and focus checks need the real markup.
vi.unmock('@adopt-dont-shop/lib.components');

const { ThemeProvider } = await import('@adopt-dont-shop/lib.components');
const { ApplicationDetailsPage } = await import('./ApplicationDetailsPage');

const APPLICATION = '*/api/v1/applications/app-1';
const AGREEMENT = {
  templateVersionId: 'ver-1',
  title: 'Adopting {{pet_name}}',
  body: '# Your promise\n\nI, {{adopter_name}}, will care for {{pet_name}} from {{rescue_name}}.',
  petName: 'Biscuit',
  rescueName: 'Happy Tails',
  contentSha256: 'hash-1',
};
const SIGNED = { agreementId: 'agr-1', signedAt: '2026-06-01T10:00:00.000Z' };

const application = (status: string) =>
  http.get(APPLICATION, () =>
    HttpResponse.json({
      data: {
        id: 'app-1',
        petId: 'pet-1',
        userId: 'user-1',
        rescueId: 'rescue-1',
        status,
        createdAt: '2026-05-01T00:00:00Z',
        updatedAt: '2026-05-02T00:00:00Z',
        submittedAt: '2026-05-01T00:00:00Z',
      },
      timeline: [],
    })
  );
const toSign = (agreement: typeof AGREEMENT | null) =>
  http.get(`${APPLICATION}/agreement/to-sign`, () => {
    requests.push('to-sign');
    return HttpResponse.json({ success: true, data: agreement });
  });
const signed = (agreement: typeof SIGNED | null) =>
  http.get(`${APPLICATION}/agreement`, () =>
    agreement
      ? HttpResponse.json({ success: true, data: agreement })
      : HttpResponse.json({ error: 'agreement not found' }, { status: 404 })
  );
const signFails = (status: number) =>
  http.post(`${APPLICATION}/agreement/sign`, () =>
    HttpResponse.json({ error: 'refused' }, { status })
  );

const requests: string[] = [];
const signBodies: unknown[] = [];
const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
beforeEach(() => {
  requests.length = 0;
  signBodies.length = 0;
  server.use(
    http.get('*/api/v1/csrf-token', () => HttpResponse.json({ csrfToken: 'test-token' })),
    http.get(`${APPLICATION}/home-visits`, () => HttpResponse.json({ visits: [] })),
    http.get(`${APPLICATION}/visit-slots`, () => HttpResponse.json({ data: [] })),
    application('approved'),
    toSign(AGREEMENT),
    signed(null),
    http.post(`${APPLICATION}/agreement/sign`, async ({ request }) => {
      signBodies.push(await request.json());
      server.use(toSign(null), signed(SIGNED));
      return HttpResponse.json({ success: true, data: SIGNED }, { status: 201 });
    })
  );
});
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

const renderPage = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <MemoryRouter initialEntries={['/applications/app-1']}>
          <Routes>
            <Route path='/applications/:id' element={<ApplicationDetailsPage />} />
          </Routes>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );
};

const SIGN_HEADING = { name: 'Review and sign your adoption agreement' };
const consentBox = () => screen.getByRole('checkbox', { name: /i have read and agree/i });
const nameInput = () => screen.getByRole('textbox', { name: /type your full name/i });
const signButton = () => screen.getByRole('button', { name: 'Sign agreement' });

const fillAndSign = async (user: ReturnType<typeof userEvent.setup>) => {
  await screen.findByRole('heading', SIGN_HEADING);
  await user.click(consentBox());
  await user.type(nameInput(), 'Jamie Rivers');
  await user.click(signButton());
};

describe('signing the adoption agreement', () => {
  it('shows the agreement as text with the pet, rescue and typed name filled in', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    const text = await screen.findByRole('region', { name: 'Agreement text' });
    expect(text).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('heading', { name: 'Adopting Biscuit' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your promise' })).toBeInTheDocument();
    expect(text).toHaveTextContent('I, [your full name], will care for Biscuit from Happy Tails.');
    expect(
      screen.getByText('Typing your name is a simple electronic signature.')
    ).toBeInTheDocument();
    expect(nameInput()).toHaveValue('');
    expect(screen.getByText('Your profile name is Jamie Rivers')).toBeInTheDocument();

    await user.type(nameInput(), 'Jay Rivers');
    expect(text).toHaveTextContent('I, Jay Rivers, will care for Biscuit');
    expect(await axe(container)).toHaveNoViolations();
  });

  it.each(['submitted', 'rejected', 'withdrawn'])(
    'does not ask about an agreement when the application is %s',
    async status => {
      server.use(application(status));
      renderPage();
      await screen.findByRole('heading', { name: 'Application Details' });
      expect(screen.queryByRole('heading', SIGN_HEADING)).not.toBeInTheDocument();
      expect(requests).toEqual([]);
    }
  );

  it('shows nothing when the rescue has agreements off', async () => {
    server.use(toSign(null));
    renderPage();
    await waitFor(() => expect(requests).toEqual(['to-sign']));
    await screen.findByRole('heading', { name: 'Application Details' });
    expect(screen.queryByText(/agreement/i)).not.toBeInTheDocument();
  });

  it('shows the rest of the page while the agreement loads', async () => {
    server.use(http.get(`${APPLICATION}/agreement/to-sign`, () => delay('infinite')));
    renderPage();
    expect(await screen.findByRole('button', { name: 'Message rescue' })).toBeInTheDocument();
    expect(screen.queryByText(/agreement/i)).not.toBeInTheDocument();
  });

  it('offers a retry when the agreement cannot be loaded', async () => {
    server.use(
      http.get(
        `${APPLICATION}/agreement/to-sign`,
        () => HttpResponse.json({ error: 'down' }, { status: 503 }),
        { once: true }
      )
    );
    const user = userEvent.setup();
    renderPage();
    expect(
      await screen.findByText('We could not load your adoption agreement.')
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', SIGN_HEADING)).toBeInTheDocument();
  });

  it('enables signing only with consent and a name of at least 2 characters', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', SIGN_HEADING);
    expect(signButton()).toBeDisabled();

    await user.click(consentBox());
    await user.type(nameInput(), 'J');
    await user.tab();
    expect(signButton()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your full name');

    await user.type(nameInput(), 'o');
    expect(signButton()).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(consentBox());
    expect(signButton()).toBeDisabled();
  });

  it('signs with the keyboard alone, then moves focus to the confirmation', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    (await screen.findByRole('region', { name: 'Agreement text' })).focus();
    await user.tab();
    await user.keyboard(' ');
    await user.tab();
    await user.keyboard('Jamie Rivers');
    await user.tab();
    expect(signButton()).toHaveFocus();
    await user.keyboard('{Enter}');

    const heading = await screen.findByRole('heading', {
      name: 'Your adoption agreement is signed',
    });
    expect(heading).toHaveFocus();
    expect(screen.getByText(/signed on 1 jun 2026, \d\d:00/i)).toBeInTheDocument();
    expect(signBodies).toEqual([
      {
        templateVersionId: 'ver-1',
        contentSha256: 'hash-1',
        typedName: 'Jamie Rivers',
        consent: true,
      },
    ]);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows the signed agreement on a later visit, without taking focus', async () => {
    server.use(toSign(null), signed(SIGNED));
    renderPage();
    expect(
      await screen.findByRole('heading', { name: 'Your adoption agreement is signed' })
    ).not.toHaveFocus();
    expect(screen.queryByRole('heading', SIGN_HEADING)).not.toBeInTheDocument();
  });

  it('downloads the signed PDF, and says so when that fails', async () => {
    server.use(
      toSign(null),
      signed(SIGNED),
      http.get(`${APPLICATION}/agreement/download`, () => new HttpResponse(null, { status: 500 }), {
        once: true,
      }),
      http.get(
        `${APPLICATION}/agreement/download`,
        () => new HttpResponse('%PDF-1.7', { headers: { 'Content-Type': 'application/pdf' } })
      )
    );
    const saved: string[] = [];
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: () => 'blob:pdf', revokeObjectURL: () => undefined })
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      saved.push(this.download);
    });
    const user = userEvent.setup();
    renderPage();

    const button = await screen.findByRole('button', { name: /download signed agreement/i });
    await user.click(button);
    expect(await screen.findByText(/could not download your agreement/i)).toBeInTheDocument();
    expect(saved).toEqual([]);

    await user.click(button);
    await waitFor(() => expect(saved).toEqual(['adoption-agreement.pdf']));
    vi.unstubAllGlobals();
  });

  it('reloads a changed agreement and asks for consent again', async () => {
    const user = userEvent.setup();
    server.use(signFails(409));
    renderPage();
    await screen.findByRole('heading', SIGN_HEADING);
    server.use(
      toSign({
        ...AGREEMENT,
        templateVersionId: 'ver-2',
        contentSha256: 'hash-2',
        body: 'The new terms for {{pet_name}}.',
      })
    );
    await fillAndSign(user);

    expect(await screen.findByText('The new terms for Biscuit.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('The rescue has changed this agreement');
    expect(consentBox()).not.toBeChecked();
    expect(nameInput()).toHaveValue('Jamie Rivers');
    expect(signButton()).toBeDisabled();
  });

  it('asks for consent again when only the pet name has changed', async () => {
    const user = userEvent.setup();
    server.use(signFails(409));
    renderPage();
    await screen.findByRole('heading', SIGN_HEADING);
    server.use(toSign({ ...AGREEMENT, petName: 'Rex', contentSha256: 'hash-2' }));
    await fillAndSign(user);

    expect(await screen.findByRole('heading', { name: 'Adopting Rex' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('The rescue has changed this agreement');
    expect(consentBox()).not.toBeChecked();
    expect(signButton()).toBeDisabled();
  });

  it('shows the signed copy when it was already signed in another tab', async () => {
    const user = userEvent.setup();
    server.use(signFails(409));
    renderPage();
    await screen.findByRole('heading', SIGN_HEADING);
    server.use(toSign(null), signed(SIGNED));
    await fillAndSign(user);
    expect(
      await screen.findByRole('heading', { name: 'Your adoption agreement is signed' })
    ).toBeInTheDocument();
  });

  it('explains when the rescue stopped asking for a signature', async () => {
    const user = userEvent.setup();
    server.use(signFails(409));
    renderPage();
    await screen.findByRole('heading', SIGN_HEADING);
    server.use(toSign(null));
    await fillAndSign(user);
    expect(await screen.findByText(/no longer asking you to sign/i)).toBeInTheDocument();
  });

  describe('when signing fails without saying whether the signature was saved', () => {
    it('shows the signed agreement if it was saved', async () => {
      const user = userEvent.setup();
      server.use(
        http.post(`${APPLICATION}/agreement/sign`, () => {
          server.use(toSign(null), signed(SIGNED));
          return HttpResponse.error();
        })
      );
      renderPage();
      await fillAndSign(user);

      expect(
        await screen.findByRole('heading', { name: 'Your adoption agreement is signed' })
      ).toHaveFocus();
      expect(screen.queryByText(/not signed|nothing has been signed/i)).not.toBeInTheDocument();
    });

    it('claims nothing and blocks a second attempt while it checks', async () => {
      const user = userEvent.setup();
      server.use(signFails(504));
      renderPage();
      await screen.findByRole('heading', SIGN_HEADING);
      server.use(http.get(`${APPLICATION}/agreement/to-sign`, () => delay('infinite')));
      await fillAndSign(user);

      expect(
        await screen.findByText(/checking whether your agreement was signed/i)
      ).toBeInTheDocument();
      expect(screen.queryByText(/not signed|nothing has been signed/i)).not.toBeInTheDocument();
      expect(signButton()).toBeDisabled();
    });

    it('offers to check again when the check fails too', async () => {
      const user = userEvent.setup();
      server.use(signFails(504));
      renderPage();
      await screen.findByRole('heading', SIGN_HEADING);
      server.use(
        http.get(`${APPLICATION}/agreement/to-sign`, () =>
          HttpResponse.json({ error: 'down' }, { status: 503 })
        )
      );
      await fillAndSign(user);
      expect(
        await screen.findByText(/could not check whether your agreement was signed/i)
      ).toBeInTheDocument();

      server.use(toSign(null), signed(SIGNED));
      await user.click(screen.getByRole('button', { name: 'Check again' }));
      expect(
        await screen.findByRole('heading', { name: 'Your adoption agreement is signed' })
      ).toBeInTheDocument();
    });

    it('keeps the form and says it is not signed when a later check finds no signature', async () => {
      const user = userEvent.setup();
      server.use(signFails(504));
      renderPage();
      await screen.findByRole('heading', SIGN_HEADING);
      server.use(
        http.get(`${APPLICATION}/agreement/to-sign`, () =>
          HttpResponse.json({ error: 'down' }, { status: 503 })
        )
      );
      await fillAndSign(user);
      const checkAgain = await screen.findByRole('button', { name: 'Check again' });
      expect(signButton()).toBeDisabled();

      server.use(toSign(AGREEMENT));
      await user.click(checkAgain);

      expect(await screen.findByText(/not signed yet/i)).toBeInTheDocument();
      expect(nameInput()).toHaveValue('Jamie Rivers');
      expect(consentBox()).toBeChecked();
      expect(signButton()).toBeEnabled();
    });
  });

  it('claims nothing and offers to check again when a second attempt is refused and unchecked', async () => {
    const user = userEvent.setup();
    server.use(signFails(504));
    renderPage();
    await fillAndSign(user);
    expect(await screen.findByText(/not signed yet/i)).toBeInTheDocument();

    server.use(
      signFails(409),
      http.get(`${APPLICATION}/agreement/to-sign`, () =>
        HttpResponse.json({ error: 'down' }, { status: 503 })
      )
    );
    await user.click(signButton());

    expect(
      await screen.findByText(/could not check whether your agreement was signed/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/not signed|nothing has been signed/i)).not.toBeInTheDocument();

    server.use(toSign(null), signed(SIGNED));
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(
      await screen.findByRole('heading', { name: 'Your adoption agreement is signed' })
    ).toBeInTheDocument();
  });

  it.each([
    [409, /cannot be signed at the moment/i],
    [400, /letters the signed agreement cannot show.*in latin letters/i],
    [503, /could not sign your agreement.*not signed yet/i],
  ])('keeps the form and explains a %i refusal of the same version', async (status, message) => {
    const user = userEvent.setup();
    server.use(signFails(status));
    renderPage();
    await fillAndSign(user);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(nameInput()).toHaveValue('Jamie Rivers');
  });
});
