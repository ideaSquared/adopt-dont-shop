/**
 * Behavioural tests for the website widget settings (#1946). A rescue switches on the widget that
 * lists its pets on its own site, picks its colours with a live preview, and copies the code.
 *
 * Requests go through the real apiService and MSW, which stands in for the gateway's
 * /api/v1/rescues/:rescueId/embed-settings routes.
 */
import { apiService } from '@adopt-dont-shop/lib.api';
import { toast } from '@adopt-dont-shop/lib.components';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureAxe, type AxeMatchers } from 'vitest-axe';
import * as axeMatchers from 'vitest-axe/matchers';
import { fireEvent } from '@testing-library/react';
import { renderWithProviders, screen, userEvent, waitFor } from '../../test-utils';
import WebsiteWidgetForm from './WebsiteWidgetForm';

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
const URL_PATH = `${API}/api/v1/rescues/${RESCUE_ID}/embed-settings`;

type Theme = { primary: string; background: string; text: string };
type Settings = {
  embedEnabled: boolean;
  embedTheme: Theme | null;
  widgetScriptUrl: string | null;
};

const INITIAL: Settings = {
  embedEnabled: false,
  embedTheme: null,
  widgetScriptUrl: 'https://pets.example/embed/v1/widget.js',
};

const SNIPPET = [
  '<script src="https://pets.example/embed/v1/widget.js" async></script>',
  `<ads-pets data-rescue="${RESCUE_ID}"></ads-pets>`,
].join('\n');

let settings: Settings = INITIAL;
let changes: unknown[] = [];

const server = setupServer(
  http.get(`${API}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'test-csrf' })),
  http.get(URL_PATH, () => HttpResponse.json({ success: true, data: settings })),
  http.patch(URL_PATH, async ({ request }) => {
    const change = (await request.json()) as Partial<Settings>;
    changes = [...changes, change];
    settings = { ...settings, ...change };
    return HttpResponse.json({ success: true, data: settings });
  })
);

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledRequest: 'warn' });
});
beforeEach(() => {
  settings = INITIAL;
  changes = [];
});
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

const renderForm = async ({ verified = true } = {}) => {
  const user = userEvent.setup();
  const view = renderWithProviders(<WebsiteWidgetForm rescueId={RESCUE_ID} verified={verified} />);
  await screen.findByRole('checkbox');
  return { user, ...view };
};

const toggle = () => screen.getByRole('checkbox', { name: /show our pets on our own website/i });
const saveButton = () => screen.getByRole('button', { name: /save colours/i });
const copyButton = () => screen.getByRole('button', { name: /copy code/i });
const previewColour = (name: string) =>
  screen
    .getByTestId('widget-preview')
    .shadowRoot?.querySelector<HTMLElement>('.ads')
    ?.style.getPropertyValue(name);

// user-event cannot operate the browser's colour picker.
const pickColour = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

// user-event installs its own clipboard, so replace it after setup().
const stubClipboard = (writeText: (text: string) => Promise<void>) =>
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

describe('WebsiteWidgetForm', () => {
  it('is off until the rescue switches it on, and can be switched off again', async () => {
    const { user } = await renderForm();
    expect(toggle()).not.toBeChecked();

    await user.click(toggle());
    await waitFor(() => expect(toggle()).toBeChecked());
    await user.click(toggle());
    await waitFor(() => expect(toggle()).not.toBeChecked());
    expect(changes).toEqual([{ embedEnabled: true }, { embedEnabled: false }]);
  });

  it('says the code shows nothing while the widget is off', async () => {
    await renderForm();
    expect(toggle()).toHaveAccessibleDescription(
      /while this is off, the code below shows nothing/i
    );
  });

  it('cannot be switched on by a rescue that is not verified, and says why', async () => {
    await renderForm({ verified: false });
    expect(toggle()).toBeDisabled();
    expect(toggle()).toHaveAccessibleDescription(/once your rescue has been verified/i);
  });

  it('can still be switched off by a rescue that has lost its verification', async () => {
    settings = { ...INITIAL, embedEnabled: true };
    const { user } = await renderForm({ verified: false });
    await user.click(toggle());
    await waitFor(() => expect(settings.embedEnabled).toBe(false));
  });

  it('stays off and says so when the change fails', async () => {
    server.use(http.patch(URL_PATH, () => HttpResponse.json({}, { status: 400 })));
    const showError = vi.spyOn(toast, 'error');
    const { user } = await renderForm();
    await user.click(toggle());
    await waitFor(() =>
      expect(showError).toHaveBeenCalledWith(
        expect.stringMatching(/could not change this setting/i)
      )
    );
    expect(toggle()).not.toBeChecked();
  });

  it('shows a colour in the preview straight away and saves it on request', async () => {
    const { user } = await renderForm();
    expect(saveButton()).toBeDisabled();

    pickColour('Background colour', '#fff7ed');
    expect(previewColour('--ads-bg')).toBe('#fff7ed');
    expect(changes).toEqual([]);

    await user.click(saveButton());
    await waitFor(() => expect(saveButton()).toBeDisabled());
    expect(changes).toEqual([
      { embedTheme: { primary: '#e11d48', background: '#fff7ed', text: '#1f2937' } },
    ]);
    expect(screen.getByLabelText('Background colour')).toHaveValue('#fff7ed');
  });

  it('starts from the saved colours', async () => {
    settings = {
      ...INITIAL,
      embedTheme: { primary: '#ffff00', background: '#000000', text: '#ffffff' },
    };
    await renderForm();
    expect(screen.getByLabelText('Main colour')).toHaveValue('#ffff00');
    expect(previewColour('--ads-bg')).toBe('#000000');
  });

  it('keeps the chosen colours when saving fails', async () => {
    server.use(http.patch(URL_PATH, () => HttpResponse.json({}, { status: 400 })));
    const showError = vi.spyOn(toast, 'error');
    const { user } = await renderForm();
    pickColour('Main colour', '#0f766e');
    await user.click(saveButton());
    await waitFor(() =>
      expect(showError).toHaveBeenCalledWith(expect.stringMatching(/could not save your colours/i))
    );
    expect(screen.getByLabelText('Main colour')).toHaveValue('#0f766e');
    expect(saveButton()).toBeEnabled();
  });

  it('warns about text that is hard to read', async () => {
    await renderForm();
    expect(screen.queryByText(/hard to read/i)).not.toBeInTheDocument();
    pickColour('Text colour', '#dddddd');
    expect(screen.getByText(/this text colour is hard to read/i)).toBeInTheDocument();
  });

  it('warns about a main colour that is too faint for links', async () => {
    await renderForm();
    pickColour('Main colour', '#ffee88');
    expect(screen.getByText(/this main colour is hard to read/i)).toBeInTheDocument();
  });

  it('copies the code for this rescue with the keyboard and confirms it', async () => {
    const { user } = await renderForm();
    const copied: string[] = [];
    stubClipboard(async text => {
      copied.push(text);
    });

    expect(screen.getByLabelText('Code for your website')).toHaveValue(SNIPPET);
    copyButton().focus();
    await user.keyboard('{Enter}');

    expect(await screen.findByText('Code copied.')).toHaveAttribute('role', 'status');
    expect(copied).toEqual([SNIPPET]);
  });

  it('selects the code when the browser refuses to copy it', async () => {
    const { user } = await renderForm();
    stubClipboard(() => Promise.reject(new Error('denied')));
    await user.click(copyButton());

    expect(await screen.findByText(/we could not copy the code/i)).toBeInTheDocument();
    const field = screen.getByLabelText<HTMLTextAreaElement>('Code for your website');
    expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe(SNIPPET);
  });

  it('explains when the server does not know the script address', async () => {
    settings = { ...INITIAL, widgetScriptUrl: null };
    await renderForm();
    expect(screen.getByText(/code for your website is not available/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /copy code/i })).not.toBeInTheDocument();
  });

  it('says when the settings cannot be loaded', async () => {
    server.use(http.get(URL_PATH, () => HttpResponse.json({}, { status: 400 })));
    renderWithProviders(<WebsiteWidgetForm rescueId={RESCUE_ID} verified />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load/i);
  });

  it('has no accessibility violations, with a warning showing', async () => {
    const { container } = await renderForm();
    pickColour('Text colour', '#dddddd');
    expect(await axe(container)).toHaveNoViolations();
  });
});
