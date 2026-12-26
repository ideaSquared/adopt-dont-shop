/**
 * Behavioural tests for My visits (#1931, step 4 of #1753). A volunteer or staff member sees the
 * visits assigned to them, starts one and records what they found.
 *
 * Requests go through the real apiService and MSW, which stands in for the gateway.
 */

import { apiService } from '@adopt-dont-shop/lib.api';
import { toast } from '@adopt-dont-shop/lib.components';
import { within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MyVisit } from '../services/myVisitService';
import { renderWithProviders, screen, userEvent, waitFor } from '../test-utils';
import MyVisits from './MyVisits';

const API = 'http://localhost:5000';
const MINE_URL = `${API}/api/v1/home-visits/mine`;
const VISIT_URL = `${API}/api/v1/applications/:applicationId/home-visits/:visitId`;

vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({ user: { userId: 'user-vera' } }),
}));

const homeCheck: MyVisit = {
  id: 'visit-1',
  applicationId: 'app-1',
  scheduledDate: '2030-01-14',
  scheduledTime: '10:00:00',
  scheduledAt: '2030-01-14T10:00:00.000Z',
  status: 'scheduled',
  visitType: 'home_check',
  mode: 'in_person',
  notes: 'Side gate',
  applicantName: 'Avery Adopter',
  applicantPhone: '02012345678',
  address: '1 High Street, Leeds, LS1 1AA',
  petType: 'dog',
  petBreed: 'Border Collie',
};

const videoMeeting: MyVisit = {
  id: 'visit-2',
  applicationId: 'app-2',
  scheduledDate: '2030-01-15',
  scheduledTime: '11:00:00',
  scheduledAt: '2030-01-15T11:00:00.000Z',
  status: 'scheduled',
  visitType: 'meet_and_greet',
  mode: 'video',
  videoLink: 'https://meet.example.test/abc',
};

let stored: MyVisit[];
let updates: { path: string; body: Record<string, unknown> }[];

const server = setupServer(
  http.get(MINE_URL, () => HttpResponse.json({ success: true, visits: stored })),
  http.put(VISIT_URL, async ({ request, params }) => {
    const body = (await request.json()) as {
      status: MyVisit['status'];
      outcome?: MyVisit['outcome'];
      outcome_notes?: string;
    };
    updates = [...updates, { path: new URL(request.url).pathname, body }];
    stored = stored.map(visit =>
      visit.id === params.visitId
        ? {
            ...visit,
            status: body.status,
            outcome: body.outcome,
            outcomeNotes: body.outcome_notes,
          }
        : visit
    );
    return HttpResponse.json({ success: true, visit: {} });
  }),
  http.get(`${API}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'test-csrf' }))
);

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledRequest: 'error' });
});
beforeEach(() => {
  stored = [homeCheck, videoMeeting];
  updates = [];
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const cardFor = async (name: RegExp) => {
  const heading = await screen.findByRole('heading', { level: 3, name });
  return within(heading.closest('li') as HTMLElement);
};

describe('My visits', () => {
  it('gives the checker what they need for each visit', async () => {
    renderWithProviders(<MyVisits />);

    const home = await cardFor(/^Home check, 14\/01\/2030/);
    expect(home.getByText('Avery Adopter')).toBeInTheDocument();
    expect(home.getByRole('link', { name: '020 1234 5678' })).toHaveAttribute(
      'href',
      'tel:02012345678'
    );
    expect(home.getByText('1 High Street, Leeds, LS1 1AA')).toBeInTheDocument();
    expect(home.getByText('Border Collie, Dog')).toBeInTheDocument();
    expect(home.getByText('Side gate')).toBeInTheDocument();

    const meeting = await cardFor(/^Meet and greet, 15\/01\/2030/);
    expect(meeting.getByRole('link', { name: 'Join the video call' })).toHaveAttribute(
      'href',
      'https://meet.example.test/abc'
    );
    // Nothing is shown for what the rescue does not know.
    expect(meeting.queryByText('Address')).not.toBeInTheDocument();
  });

  it('takes a visit from scheduled to an outcome, then lists it as finished', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MyVisits />);

    await user.click((await cardFor(/^Home check/)).getByRole('button', { name: /^Start/ }));
    await user.click(await screen.findByRole('button', { name: /^Record the outcome/ }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Outcome' }), 'conditional');
    await user.type(screen.getByLabelText(/What you found/), ' Fence needs a repair ');
    await user.click(screen.getByRole('button', { name: 'Save outcome' }));

    const finished = within(await screen.findByRole('region', { name: 'Finished' }));
    expect(finished.getByText('Fence needs a repair')).toBeInTheDocument();
    expect(finished.getByText(/^Conditional/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save outcome' })).not.toBeInTheDocument();

    const path = '/api/v1/applications/app-1/home-visits/visit-1';
    expect(updates).toEqual([
      { path, body: { status: 'in_progress' } },
      {
        path,
        body: {
          status: 'completed',
          outcome: 'conditional',
          outcome_notes: 'Fence needs a repair',
          completed_at: expect.any(String),
        },
      },
    ]);
  });

  it('words a meet-and-greet outcome about the match, not the home', async () => {
    stored = [{ ...videoMeeting, status: 'completed', outcome: 'approved' }];
    renderWithProviders(<MyVisits />);

    const meeting = await cardFor(/^Meet and greet/);
    expect(meeting.getByText('Approved - A good match')).toBeInTheDocument();
  });

  it('asks for both the outcome and what was found', async () => {
    stored = [{ ...homeCheck, status: 'in_progress' }];
    const user = userEvent.setup();
    renderWithProviders(<MyVisits />);

    await user.click(await screen.findByRole('button', { name: /^Record the outcome/ }));
    await user.click(screen.getByRole('button', { name: 'Save outcome' }));

    expect(screen.getByText('Say what you found')).toBeInTheDocument();
    expect(updates).toEqual([]);
  });

  it('keeps what was typed and says why when the outcome cannot be saved', async () => {
    stored = [{ ...homeCheck, status: 'in_progress' }];
    server.use(
      http.put(VISIT_URL, () => HttpResponse.json({ error: 'forbidden' }, { status: 403 }))
    );
    const user = userEvent.setup();
    renderWithProviders(<MyVisits />);

    await user.click(await screen.findByRole('button', { name: /^Record the outcome/ }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Outcome' }), 'approved');
    await user.type(screen.getByLabelText(/What you found/), 'Lovely garden');
    await user.click(screen.getByRole('button', { name: 'Save outcome' }));

    expect(await screen.findByText(/^Could not save the outcome/)).toBeInTheDocument();
    expect(screen.getByLabelText(/What you found/)).toHaveValue('Lovely garden');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('says so when a visit cannot be started', async () => {
    server.use(http.put(VISIT_URL, () => HttpResponse.json({ error: 'no' }, { status: 409 })));
    const user = userEvent.setup();
    renderWithProviders(<MyVisits />);

    await user.click((await cardFor(/^Home check/)).getByRole('button', { name: /^Start/ }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/^Could not start the visit/))
    );
  });

  it('explains an empty list', async () => {
    stored = [];
    renderWithProviders(<MyVisits />);

    expect(await screen.findByText('No visits to do')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Finished' })).not.toBeInTheDocument();
  });

  it('offers a retry when the visits cannot be loaded', async () => {
    server.use(http.get(MINE_URL, () => HttpResponse.json({ error: 'down' }, { status: 503 })));
    renderWithProviders(<MyVisits />);

    expect(await screen.findByText('Unable to load your visits')).toBeInTheDocument();
  });
});
