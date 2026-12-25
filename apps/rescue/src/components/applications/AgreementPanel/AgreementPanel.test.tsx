/**
 * Behavioural tests for the agreement panel on an application (#1958): staff see whether the
 * adopter still has to sign, and can download the signed copy.
 *
 * Requests go through the real apiService and MSW, which stands in for the gateway's
 * /api/v1/applications/:applicationId/agreement routes.
 */
import { apiService } from '@adopt-dont-shop/lib.api';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureAxe, type AxeMatchers } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';
import { renderWithProviders, screen, userEvent, waitFor } from '../../../test-utils';
import { AgreementPanel } from './AgreementPanel';

// vitest-axe 0.1.0 ships its matcher types for the legacy `Vi` namespace;
// register them on the current `Assertion` type.
declare module 'vitest' {
  interface Assertion extends AxeMatchers {}
}
expect.extend(axeMatchers);

// The global test setup replaces these with stubs; use the real API client and markup.
vi.unmock('@adopt-dont-shop/lib.applications');
vi.unmock('@adopt-dont-shop/lib.components');

// The WCAG 2.2 AA tags the Playwright axe smoke uses (e2e/helpers/axe.ts).
const axe = configureAxe({
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
});

const API = 'http://localhost:5000';
const AGREEMENT = `${API}/api/v1/applications/app-1/agreement`;
const SIGNED = {
  agreementId: 'agr-1',
  signedAt: '2026-12-24T10:00:00.000Z',
  templateVersionNumber: 3,
};

const server = setupServer();
const respondWith = (status: {
  enabled: boolean;
  awaitingSignature: boolean;
  agreement: typeof SIGNED | null;
  petNameUnprintable?: boolean;
  rescueNameUnprintable?: boolean;
}) =>
  server.use(
    http.get(`${AGREEMENT}/status`, () => HttpResponse.json({ success: true, data: status }))
  );

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => server.close());

const renderPanel = (applicationStatus = 'approved') =>
  renderWithProviders(
    <AgreementPanel applicationId="app-1" applicationStatus={applicationStatus} />
  );
const downloadButton = () => screen.queryByRole('button', { name: /download signed agreement/i });

describe('AgreementPanel', () => {
  it('says the adopter still has to sign', async () => {
    respondWith({ enabled: true, awaitingSignature: true, agreement: null });
    const { container } = renderPanel();

    expect(await screen.findByText(/awaiting the adopter’s signature/i)).toBeInTheDocument();
    expect(downloadButton()).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it.each([
    [{ petNameUnprintable: true }, /characters in the pet’s name, such/i],
    [{ rescueNameUnprintable: true }, /characters in your rescue’s name, such/i],
    [
      { petNameUnprintable: true, rescueNameUnprintable: true },
      /characters in the pet’s name and your rescue’s name, such/i,
    ],
  ])('says which name stops the adopter signing: %o', async (names, message) => {
    respondWith({ enabled: true, awaitingSignature: true, agreement: null, ...names });
    const { container } = renderPanel();

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('shows no warning when both names can be printed', async () => {
    respondWith({
      enabled: true,
      awaitingSignature: true,
      agreement: null,
      petNameUnprintable: false,
      rescueNameUnprintable: false,
    });
    renderPanel();

    await screen.findByText(/awaiting the adopter’s signature/i);
    expect(screen.queryByText(/cannot sign yet/i)).not.toBeInTheDocument();
  });

  it('says no signature is required before the application is approved', async () => {
    respondWith({ enabled: true, awaitingSignature: false, agreement: null });
    renderPanel('submitted');

    expect(await screen.findByText(/not required/i)).toBeInTheDocument();
    expect(downloadButton()).not.toBeInTheDocument();
  });

  it('shows the signed date and version', async () => {
    respondWith({ enabled: true, awaitingSignature: false, agreement: SIGNED });
    const { container } = renderPanel();

    expect(await screen.findByText(/^signed on .*2026 \(version 3\)/i)).toBeInTheDocument();
    expect(downloadButton()).toBeEnabled();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('is absent when the rescue has agreements off', async () => {
    const answered = vi.fn();
    server.events.on('response:mocked', answered);
    respondWith({ enabled: false, awaitingSignature: false, agreement: null });
    renderPanel();

    await waitFor(() => expect(answered).toHaveBeenCalled());
    expect(screen.queryByRole('region', { name: /adoption agreement/i })).not.toBeInTheDocument();
    server.events.removeAllListeners();
  });

  it('keeps a signed copy available after agreements are switched off', async () => {
    respondWith({ enabled: false, awaitingSignature: false, agreement: SIGNED });
    renderPanel();

    expect(await screen.findByText(/^signed on/i)).toBeInTheDocument();
    expect(downloadButton()).toBeEnabled();
  });

  it('asks again when the application is approved', async () => {
    respondWith({ enabled: true, awaitingSignature: false, agreement: null });
    const { rerender } = renderPanel('submitted');
    await screen.findByText(/not required/i);

    respondWith({ enabled: true, awaitingSignature: true, agreement: null });
    rerender(<AgreementPanel applicationId="app-1" applicationStatus="approved" />);
    expect(await screen.findByText(/awaiting the adopter’s signature/i)).toBeInTheDocument();
  });

  it('offers a retry when the status cannot be loaded', async () => {
    server.use(http.get(`${AGREEMENT}/status`, () => new HttpResponse(null, { status: 500 })));
    const user = userEvent.setup();
    renderPanel();
    expect(await screen.findByText(/could not load the adoption agreement/i)).toBeInTheDocument();

    respondWith({ enabled: true, awaitingSignature: true, agreement: null });
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByText(/awaiting the adopter’s signature/i)).toBeInTheDocument();
  });

  it('downloads the signed PDF, and says so when that fails', async () => {
    respondWith({ enabled: true, awaitingSignature: false, agreement: SIGNED });
    server.use(
      http.get(`${AGREEMENT}/download`, () => new HttpResponse(null, { status: 500 }), {
        once: true,
      }),
      http.get(`${AGREEMENT}/download`, () => new HttpResponse('%PDF-1.7'))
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
    renderPanel();

    const button = await screen.findByRole('button', { name: /download signed agreement/i });
    await user.click(button);
    expect(await screen.findByText(/could not download the agreement/i)).toBeInTheDocument();
    expect(saved).toEqual([]);

    await user.click(button);
    await waitFor(() => expect(saved).toEqual(['adoption-agreement.pdf']));
  });
});
