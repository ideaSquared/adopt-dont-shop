/**
 * Behavioural tests for the post-adoption check-in schedule on the adoption
 * policy form (#1912). A rescue can turn check-ins on or off, change the day
 * offsets, and sees what it saved after a reload. Offsets are whole days from
 * 1 to 365, at most 5, and default to 3, 21 and 90 when switched on.
 *
 * Requests go through the real apiService and MSW, which stands in for the
 * gateway's /api/v1/rescues/:rescueId/check-in-settings route.
 */

import { apiService } from '@adopt-dont-shop/lib.api';
import type { AdoptionPolicy } from '@adopt-dont-shop/lib.rescue';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, screen, userEvent, waitFor } from '../../test-utils';
import AdoptionPolicyForm from './AdoptionPolicyForm';

const API = 'http://localhost:5000';
const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
const SETTINGS_URL = `${API}/api/v1/rescues/${RESCUE_ID}/check-in-settings`;

type StoredSettings = { enabled: boolean; offsetsDays: number[] };
type PutBody = { enabled: boolean; offsetsDays?: number[] };

let stored: StoredSettings;
let putBodies: PutBody[] = [];

const server = setupServer(
  http.get(`${API}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'test-csrf' })),
  http.get(SETTINGS_URL, () => HttpResponse.json({ data: { rescueId: RESCUE_ID, ...stored } })),
  http.put(SETTINGS_URL, async ({ request }) => {
    const body = (await request.json()) as PutBody;
    putBodies = [...putBodies, body];
    stored = {
      enabled: body.enabled,
      offsetsDays:
        body.offsetsDays && body.offsetsDays.length > 0 ? body.offsetsDays : stored.offsetsDays,
    };
    return HttpResponse.json({ data: { rescueId: RESCUE_ID, ...stored } });
  })
);

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledRequest: 'warn' });
});
beforeEach(() => {
  stored = { enabled: true, offsetsDays: [3, 21, 90] };
  putBodies = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const policy: AdoptionPolicy = {
  requireHomeVisit: true,
  requireReferences: true,
  minimumReferenceCount: 2,
  requireVeterinarianReference: true,
  adoptionFeeRange: { min: 0, max: 500 },
  requirements: [],
  policies: [],
};

const renderForm = () =>
  renderWithProviders(
    <AdoptionPolicyForm
      policy={policy}
      rescueId={RESCUE_ID}
      onSave={vi.fn().mockResolvedValue(undefined)}
    />
  );

const enabledSwitch = () =>
  screen.findByRole('checkbox', { name: /send post-adoption check-ins/i });
const offsetInput = (n: number) => screen.getByLabelText(`Check-in ${n} (days after adoption)`);
const offsetValues = () =>
  screen
    .queryAllByLabelText(/^check-in \d \(days after adoption\)$/i)
    .map(input => (input as HTMLInputElement).value);
const save = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: /save policies/i }));

describe('AdoptionPolicyForm check-in schedule', () => {
  it('shows the saved schedule', async () => {
    stored = { enabled: true, offsetsDays: [7, 30] };
    renderForm();

    expect(await enabledSwitch()).toBeChecked();
    expect(offsetValues()).toEqual(['7', '30']);
  });

  it('hides the offsets while check-ins are off', async () => {
    stored = { enabled: false, offsetsDays: [3, 21, 90] };
    renderForm();

    expect(await enabledSwitch()).not.toBeChecked();
    expect(offsetValues()).toEqual([]);
  });

  it('defaults to 3, 21 and 90 days when switched on without stored offsets', async () => {
    const user = userEvent.setup();
    stored = { enabled: false, offsetsDays: [] };
    renderForm();

    await user.click(await enabledSwitch());

    expect(offsetValues()).toEqual(['3', '21', '90']);
  });

  it('saves changed offsets in ascending order and shows them after a reload', async () => {
    const user = userEvent.setup();
    const { unmount } = renderForm();
    await enabledSwitch();

    await user.clear(offsetInput(2));
    await user.type(offsetInput(2), '120');
    await user.click(screen.getByRole('button', { name: /add check-in/i }));
    await user.type(offsetInput(4), '7');
    await save(user);

    await waitFor(() =>
      expect(putBodies).toEqual([{ enabled: true, offsetsDays: [3, 7, 90, 120] }])
    );

    unmount();
    renderForm();
    await enabledSwitch();
    await waitFor(() => expect(offsetValues()).toEqual(['3', '7', '90', '120']));
  });

  it('turns check-ins off and keeps them off after a reload', async () => {
    const user = userEvent.setup();
    const { unmount } = renderForm();

    await user.click(await enabledSwitch());
    await save(user);

    await waitFor(() => expect(putBodies).toEqual([{ enabled: false }]));

    unmount();
    renderForm();
    expect(await enabledSwitch()).not.toBeChecked();
  });

  it('removes an offset', async () => {
    const user = userEvent.setup();
    renderForm();
    await enabledSwitch();

    await user.click(screen.getByRole('button', { name: 'Remove check-in 2' }));

    expect(offsetValues()).toEqual(['3', '90']);
  });

  it('allows at most 5 offsets', async () => {
    const user = userEvent.setup();
    stored = { enabled: true, offsetsDays: [3, 7, 21, 60] };
    renderForm();
    await enabledSwitch();

    const add = screen.getByRole('button', { name: /add check-in/i });
    await user.click(add);

    expect(offsetValues()).toHaveLength(5);
    expect(add).toBeDisabled();
  });

  it('shows an inline error for an offset outside 1 to 365 days and does not save', async () => {
    const user = userEvent.setup();
    renderForm();
    await enabledSwitch();

    await user.clear(offsetInput(1));
    await user.type(offsetInput(1), '0');
    await user.clear(offsetInput(3));
    await user.type(offsetInput(3), '400');
    await save(user);

    expect(await screen.findAllByText('Enter a whole number of days from 1 to 365')).toHaveLength(
      2
    );
    expect(offsetInput(1)).toHaveAttribute('aria-invalid', 'true');
    expect(offsetInput(2)).toHaveAttribute('aria-invalid', 'false');
    expect(offsetInput(3)).toHaveAttribute('aria-invalid', 'true');
    expect(putBodies).toEqual([]);
  });

  it('shows an inline error for two check-ins on the same day and does not save', async () => {
    const user = userEvent.setup();
    renderForm();
    await enabledSwitch();

    await user.clear(offsetInput(3));
    await user.type(offsetInput(3), '21');
    await save(user);

    expect(await screen.findByText('Each check-in must be on a different day')).toBeInTheDocument();
    expect(offsetInput(3)).toHaveAttribute('aria-invalid', 'true');
    expect(putBodies).toEqual([]);
  });

  it('does not save the schedule when it has not changed', async () => {
    const user = userEvent.setup();
    renderForm();
    await enabledSwitch();

    await user.click(screen.getByRole('button', { name: /add requirement/i }));
    await user.type(screen.getByLabelText(/requirement 1/i), 'Garden');
    await save(user);

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /save policies/i })).toBeDisabled()
    );
    expect(putBodies).toEqual([]);
  });
});
