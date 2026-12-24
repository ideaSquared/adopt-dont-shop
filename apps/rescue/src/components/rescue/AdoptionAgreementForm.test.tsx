/**
 * Behavioural tests for the adoption agreement editor (#1955). A rescue writes its agreement, sees
 * how it will read, saves it as numbered versions that never change, and can only ask adopters to
 * sign once there is something to sign.
 *
 * Requests go through the real apiService and MSW, which stands in for the gateway's
 * /api/v1/rescues/:rescueId/adoption-agreement routes.
 */
import { apiService } from '@adopt-dont-shop/lib.api';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureAxe, type AxeMatchers } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';
import { within } from '@testing-library/react';
import { renderWithProviders, screen, userEvent, waitFor } from '../../test-utils';
import AdoptionAgreementForm from './AdoptionAgreementForm';

// vitest-axe 0.1.0 ships its matcher types for the legacy `Vi` namespace;
// register them on the current `Assertion` type.
declare module 'vitest' {
  interface Assertion extends AxeMatchers {}
}
expect.extend(axeMatchers);

// The global test setup replaces these with stubs; use the real validation, API client and markup.
vi.unmock('@adopt-dont-shop/lib.rescue');
vi.unmock('@adopt-dont-shop/lib.components');

// The WCAG 2.2 AA tags the Playwright axe smoke uses (e2e/helpers/axe.ts).
const axe = configureAxe({
  runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
});

const API = 'http://localhost:5000';
const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
const BASE = `${API}/api/v1/rescues/${RESCUE_ID}/adoption-agreement`;

type StoredVersion = {
  versionId: string;
  versionNumber: number;
  title: string;
  body: string;
  createdAt: string;
};

const versionOne: StoredVersion = {
  versionId: 'version-1',
  versionNumber: 1,
  title: 'Our agreement',
  body: 'I will care for {{pet_name}}.',
  createdAt: '2026-12-01T10:00:00.000Z',
};

// Newest first, as the gateway returns them.
let versions: StoredVersion[] = [];
let enabled = false;

const server = setupServer(
  http.get(`${API}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'test-csrf' })),
  http.get(`${BASE}/template`, () =>
    HttpResponse.json({ success: true, data: versions[0] ?? null })
  ),
  http.get(`${BASE}/template/versions`, () =>
    HttpResponse.json({ success: true, data: versions.map(({ body: _body, ...rest }) => rest) })
  ),
  http.post(`${BASE}/template/versions`, async ({ request }) => {
    const input = (await request.json()) as { title: string; body: string };
    const versionNumber = versions.length + 1;
    const saved = {
      ...input,
      versionId: `version-${versionNumber}`,
      versionNumber,
      createdAt: '2026-12-24T10:00:00.000Z',
    };
    versions = [saved, ...versions];
    return HttpResponse.json({ success: true, data: saved }, { status: 201 });
  }),
  http.get(`${BASE}/settings`, () =>
    HttpResponse.json({ success: true, data: { rescueId: RESCUE_ID, enabled } })
  ),
  http.put(`${BASE}/settings`, async ({ request }) => {
    enabled = ((await request.json()) as { enabled: boolean }).enabled;
    return HttpResponse.json({ success: true, data: { rescueId: RESCUE_ID, enabled } });
  })
);

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledRequest: 'warn' });
});
beforeEach(() => {
  versions = [];
  enabled = false;
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const renderForm = async () => {
  const user = userEvent.setup();
  renderWithProviders(<AdoptionAgreementForm rescueId={RESCUE_ID} />);
  await screen.findByRole('textbox', { name: 'Agreement' });
  return user;
};

const titleInput = () => screen.getByLabelText('Title');
const bodyInput = () => screen.getByLabelText('Agreement');
const toggle = () => screen.getByRole('checkbox', { name: /ask adopters to sign/i });
const saveButton = () => screen.getByRole('button', { name: /save as new version/i });
const history = () => screen.findByRole('list', { name: /version history/i });

// userEvent.type treats braces as special keys, so paste text that has merge fields.
const replaceText = async (
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLElement,
  text: string
) => {
  await user.clear(input);
  await user.click(input);
  await user.paste(text);
};

describe('AdoptionAgreementForm', () => {
  it('previews the agreement with example names while it is written', async () => {
    const user = await renderForm();
    await replaceText(user, titleInput(), 'Adopting {{pet_name}}');
    await replaceText(user, bodyInput(), '# Care\n\n{{adopter_name}} will care for {{pet_name}}.');

    const preview = screen.getByRole('region', { name: /preview/i });
    expect(within(preview).getByRole('heading', { name: 'Adopting Biscuit' })).toBeInTheDocument();
    expect(within(preview).getByRole('heading', { name: 'Care' })).toBeInTheDocument();
    expect(within(preview).getByText('Sam Taylor will care for Biscuit.')).toBeInTheDocument();
  });

  it('shows typed markup as text, never as HTML', async () => {
    const user = await renderForm();
    await replaceText(user, bodyInput(), '<img src="x" alt="oops">');

    const preview = screen.getByRole('region', { name: /preview/i });
    expect(within(preview).getByText('<img src="x" alt="oops">')).toBeInTheDocument();
    expect(within(preview).queryByRole('img')).not.toBeInTheDocument();
  });

  it('saves the first agreement as version 1 and lists it in the history', async () => {
    const user = await renderForm();
    await replaceText(user, titleInput(), 'Our agreement');
    await replaceText(user, bodyInput(), 'I will care for {{pet_name}}.');
    await user.click(saveButton());

    expect(within(await history()).getByText('Version 1 (current)')).toBeInTheDocument();
    expect(bodyInput()).toHaveValue('I will care for {{pet_name}}.');
    expect(saveButton()).toBeDisabled();
  });

  it('saves an edit as the next version and keeps the earlier one', async () => {
    versions = [versionOne];
    const user = await renderForm();
    await replaceText(user, titleInput(), 'Our new agreement');
    await user.click(saveButton());

    const list = await history();
    expect(await within(list).findByText('Version 2 (current)')).toBeInTheDocument();
    const earlier = within(list).getByText('Version 1').closest('li');
    expect(earlier).toHaveTextContent('Our agreement');
    expect(earlier).toHaveTextContent('Saved 01/12/2026');
    expect(titleInput()).toHaveValue('Our new agreement');
  });

  it('explains what is missing and moves focus to the first problem', async () => {
    versions = [versionOne];
    const user = await renderForm();
    await user.clear(titleInput());
    await replaceText(user, bodyInput(), 'Dear {{owner}}');
    await user.click(saveButton());

    expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual([
      'Enter a title',
      expect.stringContaining('Unknown merge field'),
    ]);
    expect(titleInput()).toHaveFocus();
    expect(titleInput()).toHaveAccessibleDescription('Enter a title');
    expect(titleInput()).toBeInvalid();
    expect(versions).toHaveLength(1);
  });

  it('refuses an agreement that is too long', async () => {
    const user = await renderForm();
    await replaceText(user, titleInput(), 'Our agreement');
    await replaceText(user, bodyInput(), 'a'.repeat(20_001));
    await user.click(saveButton());

    expect(screen.getByRole('alert')).toHaveTextContent('20,000 characters or fewer');
    expect(bodyInput()).toHaveFocus();
    expect(versions).toHaveLength(0);
  });

  it('keeps what was typed when saving fails', async () => {
    server.use(
      http.post(`${BASE}/template/versions`, () =>
        HttpResponse.json({ error: 'internal_error' }, { status: 500 })
      )
    );
    const user = await renderForm();
    await replaceText(user, titleInput(), 'Our agreement');
    await replaceText(user, bodyInput(), 'I agree.');
    await user.click(saveButton());

    await waitFor(() => expect(saveButton()).toBeEnabled());
    expect(titleInput()).toHaveValue('Our agreement');
    expect(bodyInput()).toHaveValue('I agree.');
  });

  it('will not ask adopters to sign before an agreement is saved', async () => {
    const user = await renderForm();
    await user.click(toggle());

    expect(screen.getByRole('alert')).toHaveTextContent(/write and save your agreement/i);
    expect(toggle()).not.toBeChecked();
    expect(enabled).toBe(false);
  });

  it('turns signing on and off once an agreement is saved', async () => {
    versions = [versionOne];
    const user = await renderForm();

    await user.click(toggle());
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(enabled).toBe(true);

    await user.click(toggle());
    await waitFor(() => expect(toggle()).not.toBeChecked());
    expect(enabled).toBe(false);
  });

  it('says so when the agreement cannot be loaded', async () => {
    server.use(
      http.get(`${BASE}/template`, () =>
        HttpResponse.json({ error: 'internal_error' }, { status: 400 })
      )
    );
    renderWithProviders(<AdoptionAgreementForm rescueId={RESCUE_ID} />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i);
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument();
  });

  it('can be completed with the keyboard alone', async () => {
    const user = await renderForm();
    await user.tab();
    expect(toggle()).toHaveFocus();
    await user.tab();
    expect(titleInput()).toHaveFocus();
    await user.keyboard('Our agreement');
    await user.tab();
    expect(bodyInput()).toHaveFocus();
    await user.keyboard('I agree.');
    await user.tab();
    expect(saveButton()).toHaveFocus();
    await user.keyboard('{Enter}');

    expect(within(await history()).getByText('Version 1 (current)')).toBeInTheDocument();
  });

  it('has no accessibility violations, including while showing errors', async () => {
    versions = [versionOne];
    const user = await renderForm();
    await history();
    expect(await axe(document.body)).toHaveNoViolations();

    await user.clear(titleInput());
    await user.click(saveButton());
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
