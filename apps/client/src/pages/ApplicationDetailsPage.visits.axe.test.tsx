/**
 * Accessibility of the visits on the application page (#1932), against the real lib.components
 * markup: axe, and choosing a time with the keyboard alone.
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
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

// The global test setup stubs lib.components; these checks need the real markup.
vi.unmock('@adopt-dont-shop/lib.components');

const { ThemeProvider } = await import('@adopt-dont-shop/lib.components');
const { ApplicationVisits } = await import('../components/application/ApplicationVisits');

const APPLICATION = '*/api/v1/applications/app-1';
const slot = (slotId: string, startsAt: string, visitType: string) => ({
  slotId,
  startsAt,
  durationMinutes: 30,
  visitType,
  mode: 'video',
});
const server = setupServer(
  http.get(`${APPLICATION}/home-visits`, () =>
    HttpResponse.json({
      visits: [
        {
          id: 'visit-1',
          status: 'scheduled',
          visitType: 'home_check',
          mode: 'video',
          videoLink: 'https://meet.example.test/abc',
          scheduledAt: '2030-06-14T10:00:00.000Z',
          slotId: 'slot-1',
        },
      ],
    })
  ),
  http.get(`${APPLICATION}/visit-slots`, () =>
    HttpResponse.json({
      data: [
        slot('slot-2', '2030-06-15T10:00:00.000Z', 'home_check'),
        slot('slot-3', '2030-06-16T10:00:00.000Z', 'meet_and_greet'),
      ],
    })
  )
);

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'bypass' });
  // Radix Select calls these, and jsdom has neither.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const renderVisits = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ThemeProvider>
        <MemoryRouter>
          <main>
            <h1>Application Details</h1>
            <ApplicationVisits applicationId='app-1' canBook />
          </main>
        </MemoryRouter>
      </ThemeProvider>
    </QueryClientProvider>
  );

describe('accessibility of an adopter’s visits', () => {
  it('has no axe violations with a visit, a booking form and an open change form with errors', async () => {
    const user = userEvent.setup();
    const { container } = renderVisits();

    await user.click(await screen.findByRole('button', { name: 'Move home check' }));
    await user.click(screen.getByRole('button', { name: 'Move visit' }));
    await user.click(screen.getByRole('button', { name: 'Book meet and greet' }));

    expect(await axe(container)).toHaveNoViolations();
  });

  it('lets a keyboard user pick a time', async () => {
    const user = userEvent.setup();
    renderVisits();

    const picker = await screen.findByRole('combobox', { name: /Time for your meet and greet/ });
    picker.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('option', { name: /Sunday 16 June 2030 at 11:00/ });
    await user.keyboard('{ArrowDown}{Enter}');

    expect(picker).toHaveTextContent('Sunday 16 June 2030 at 11:00, 30 minutes, video call');
  });
});
