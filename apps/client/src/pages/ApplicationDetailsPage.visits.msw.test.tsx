/**
 * An adopter books, moves and cancels their visits, and sees what has happened, on the
 * application page (#1932 and #1934, steps 5 and 7 of #1753).
 *
 * Requests go through the real services and MSW, which stands in for the gateway.
 */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { toast } from '@adopt-dont-shop/lib.components';
import { render } from '@/test-utils/render';

const gateState = vi.hoisted(() => ({ value: true }));
vi.mock('@adopt-dont-shop/lib.feature-flags', async importOriginal => ({
  ...(await importOriginal<typeof import('@adopt-dont-shop/lib.feature-flags')>()),
  useFeatureGate: () => ({ value: gateState.value }),
}));
vi.mock('@/contexts/ChatContext', () => ({
  useChat: () => ({ conversations: [], startConversation: vi.fn() }),
}));

import { ApplicationDetailsPage } from './ApplicationDetailsPage';

const APPLICATION = '*/api/v1/applications/app-1';

type Visit = {
  id: string;
  status: string;
  visitType: string;
  mode: string;
  scheduledAt: string;
  slotId?: string;
  videoLink?: string;
  rescheduleCount?: number;
};

const slot = (slotId: string, startsAt: string, visitType = 'home_check') => ({
  slotId,
  startsAt,
  durationMinutes: 30,
  visitType,
  mode: 'in_person',
});
const homeCheck: Visit = {
  id: 'visit-1',
  status: 'scheduled',
  visitType: 'home_check',
  mode: 'in_person',
  scheduledAt: '2030-06-14T10:00:00.000Z',
  slotId: 'slot-1',
  rescheduleCount: 0,
};
const freeSlots = [
  slot('slot-1', '2030-06-14T10:00:00.000Z'),
  slot('slot-2', '2030-01-14T15:30:00.000Z'),
];

let status: string;
let visits: Visit[];
let slots: ReturnType<typeof slot>[];
let sent: { method: string; path: string; body: unknown }[];
let paths: string[];

const record = async (request: Request) => {
  const body = (await request.json()) as { slotId?: string; reason?: string };
  sent = [...sent, { method: request.method, path: new URL(request.url).pathname, body }];
  return body;
};
const slotTime = (slotId?: string) => freeSlots.find(s => s.slotId === slotId)?.startsAt ?? '';

const server = setupServer(
  http.get('*/api/v1/csrf-token', () => HttpResponse.json({ csrfToken: 'test-token' })),
  http.get(`${APPLICATION}/home-visits`, () => HttpResponse.json({ success: true, visits })),
  http.get(`${APPLICATION}/visit-slots`, () => HttpResponse.json({ data: slots })),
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
      },
      timeline: [
        {
          id: 'evt-1',
          event_type: 'status_change',
          title: 'Status changed',
          created_at: '2026-05-01T09:00:00.000Z',
          created_by: 'user-1',
          new_status: 'submitted',
        },
        {
          id: 'tr-1',
          event_type: 'visit_booked',
          title: 'Meet and greet: booked',
          created_at: '2026-05-02T09:00:00.000Z',
          created_by: '',
          visit_type: 'meet_and_greet',
          visit_scheduled_at: '2026-06-14T10:00:00.000Z',
        },
      ],
    })
  ),
  http.post(`${APPLICATION}/visit-booking`, async ({ request }) => {
    const { slotId } = await record(request);
    visits = [{ ...homeCheck, slotId, scheduledAt: slotTime(slotId) }];
    return HttpResponse.json({ data: visits[0] }, { status: 201 });
  }),
  http.put(`${APPLICATION}/visit-booking/:visitId`, async ({ request }) => {
    const { slotId } = await record(request);
    visits = [{ ...homeCheck, slotId, scheduledAt: slotTime(slotId), rescheduleCount: 1 }];
    return HttpResponse.json({ data: visits[0] });
  }),
  http.post(`${APPLICATION}/visit-booking/:visitId/cancel`, async ({ request }) => {
    await record(request);
    visits = [{ ...homeCheck, status: 'cancelled' }];
    return HttpResponse.json({ data: visits[0] });
  })
);

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
beforeEach(() => {
  gateState.value = true;
  status = 'submitted';
  visits = [];
  slots = freeSlots;
  sent = [];
  paths = [];
  vi.mocked(toast.success).mockClear();
  server.events.on('request:start', ({ request }) => {
    paths = [...paths, new URL(request.url).pathname];
  });
});
afterEach(() => {
  server.resetHandlers();
  server.events.removeAllListeners();
});
afterAll(() => server.close());

const renderPage = () => {
  window.history.pushState({}, '', '/applications/app-1');
  return render(
    <Routes>
      <Route path='/applications/:id' element={<ApplicationDetailsPage />} />
    </Routes>
  );
};
const visitsSection = async () => within(await screen.findByRole('region', { name: 'Visits' }));

describe('visits on the application page', () => {
  it('books a free time, shown in UK time, and confirms it', async () => {
    const user = userEvent.setup();
    renderPage();
    const section = await visitsSection();

    const picker = await section.findByLabelText(/Time for your home check/);
    // 10:00 UTC in June is 11:00 in the UK. In January the two are the same.
    expect(
      within(picker).getByRole('option', { name: /^Friday 14 June 2030 at 11:00/ })
    ).toBeInTheDocument();
    await user.selectOptions(picker, 'slot-2');
    await user.click(section.getByRole('button', { name: 'Book home check' }));

    expect(
      await section.findByText('Monday 14 January 2030 at 15:30, in person')
    ).toBeInTheDocument();
    expect(sent).toEqual([
      {
        method: 'POST',
        path: '/api/v1/applications/app-1/visit-booking',
        body: { slotId: 'slot-2' },
      },
    ]);
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Home check booked for Monday 14 January 2030 at 15:30'
      )
    );
    expect(section.getByRole('heading', { name: 'Visits' })).toHaveFocus();
    // One open visit of each type: there is nothing more to book.
    expect(section.queryByRole('button', { name: 'Book home check' })).not.toBeInTheDocument();
  });

  it('asks for a time before booking', async () => {
    const user = userEvent.setup();
    renderPage();
    const section = await visitsSection();

    await user.click(await section.findByRole('button', { name: 'Book home check' }));

    expect(section.getByText('Select a time')).toBeInTheDocument();
    expect(sent).toEqual([]);
  });

  it('moves a visit to another time, with a reason', async () => {
    visits = [homeCheck];
    slots = [freeSlots[1]];
    const user = userEvent.setup();
    renderPage();
    const section = await visitsSection();

    await user.click(await section.findByRole('button', { name: 'Move home check' }));
    await user.selectOptions(section.getByLabelText(/New time/), 'slot-2');
    await user.click(section.getByRole('button', { name: 'Move visit' }));
    expect(section.getByText('Give a short reason')).toBeInTheDocument();

    await user.type(section.getByLabelText(/Why do you need to move it/), ' Working late ');
    await user.click(section.getByRole('button', { name: 'Move visit' }));

    expect(
      await section.findByText('Monday 14 January 2030 at 15:30, in person')
    ).toBeInTheDocument();
    expect(sent).toEqual([
      {
        method: 'PUT',
        path: '/api/v1/applications/app-1/visit-booking/visit-1',
        body: { slotId: 'slot-2', reason: 'Working late' },
      },
    ]);
  });

  it('cancels a visit, and the time can be booked again', async () => {
    visits = [homeCheck];
    const user = userEvent.setup();
    renderPage();
    const section = await visitsSection();

    await user.click(await section.findByRole('button', { name: 'Cancel home check' }));
    await user.type(section.getByLabelText(/Why do you need to cancel/), 'Unwell');
    await user.click(section.getByRole('button', { name: 'Cancel this visit' }));

    expect(await section.findByRole('button', { name: 'Book home check' })).toBeInTheDocument();
    expect(sent).toEqual([
      {
        method: 'POST',
        path: '/api/v1/applications/app-1/visit-booking/visit-1/cancel',
        body: { reason: 'Unwell' },
      },
    ]);
  });

  it('explains when a time has just been taken, and reloads the free times', async () => {
    server.use(
      http.post(`${APPLICATION}/visit-booking`, () => {
        slots = [freeSlots[1]];
        return HttpResponse.json({ error: 'precondition failed' }, { status: 409 });
      })
    );
    const user = userEvent.setup();
    renderPage();
    const section = await visitsSection();

    await user.selectOptions(await section.findByLabelText(/Time for your home check/), 'slot-1');
    await user.click(section.getByRole('button', { name: 'Book home check' }));

    expect(await section.findByText(/The time may have just been taken/)).toBeInTheDocument();
    await waitFor(() =>
      expect(section.queryByRole('option', { name: /14 June 2030/ })).not.toBeInTheDocument()
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it.each([
    ['less than 24 hours away', { scheduledAt: new Date(Date.now() + 3_600_000).toISOString() }],
    ['You have changed your visits twice', { rescheduleCount: 2 }],
    ['The rescue arranged this visit', { slotId: undefined }],
  ])('sends the adopter to the rescue instead of a refusal: %s', async (message, fields) => {
    visits = [{ ...homeCheck, ...fields }];
    renderPage();
    const section = await visitsSection();

    expect(await section.findByText(new RegExp(message))).toBeInTheDocument();
    expect(section.queryByRole('button', { name: /^(Move|Cancel)/ })).not.toBeInTheDocument();
  });

  it('gives the link for a booked video call', async () => {
    visits = [
      {
        ...homeCheck,
        visitType: 'meet_and_greet',
        mode: 'video',
        videoLink: 'https://meet.example.test/abc',
      },
    ];
    renderPage();
    const section = await visitsSection();

    expect(await section.findByRole('link', { name: 'Join the video call' })).toHaveAttribute(
      'href',
      'https://meet.example.test/abc'
    );
  });

  it('does not offer times once the application is decided', async () => {
    status = 'approved';
    renderPage();
    const section = await visitsSection();

    expect(await section.findByText('You have no visits booked.')).toBeInTheDocument();
    expect(paths).not.toContain('/api/v1/applications/app-1/visit-slots');
  });

  it('offers a retry when the visits cannot be loaded', async () => {
    server.use(
      http.get(`${APPLICATION}/home-visits`, () =>
        HttpResponse.json({ error: 'internal_error' }, { status: 500 })
      )
    );
    renderPage();
    const section = await visitsSection();

    expect(await section.findByText('We could not load your visits')).toBeInTheDocument();
  });

  it('lists what has happened, newest first, without calling a visit a status change', async () => {
    renderPage();

    const history = within(await screen.findByRole('region', { name: 'History' }));
    const [booked, submitted] = await history.findAllByRole('listitem');
    expect(booked).toHaveTextContent('Meet and greet booked for Sunday 14 June 2026 at 11:00');
    expect(booked).toHaveTextContent(/by the rescue$/);
    expect(booked).not.toHaveTextContent(/status|application/i);
    expect(submitted).toHaveTextContent(/^Application sent.*by you$/);
  });

  it('shows and requests nothing while the gate is off', async () => {
    gateState.value = false;
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Application Status' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Visits' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'History' })).not.toBeInTheDocument();
    expect(paths.filter(path => /home-visits|visit-slots/.test(path))).toEqual([]);
  });
});
