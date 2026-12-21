/**
 * Behavioural tests for the rescue's Visit slots page (#1931, step 4 of #1753). Staff publish
 * the times adopters can book a visit (type, length, in person or by video with a link, and
 * optionally a checker chosen in advance) and remove the slots nobody has booked.
 *
 * Requests go through the real apiService and MSW, which stands in for the gateway's
 * /api/v1/rescues/:rescueId/visit-slots routes.
 */

import { apiService } from '@adopt-dont-shop/lib.api';
import { toast } from '@adopt-dont-shop/lib.components';
import { within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, screen, userEvent, waitFor } from '../test-utils';
import type { StaffMember } from '../services/staffService';
import type { VisitSlot } from '../services/visitSlotService';
import VisitSlots from './VisitSlots';

const API = 'http://localhost:5000';
const RESCUE_ID = '11111111-1111-4111-8111-111111111111';
const SLOTS_URL = `${API}/api/v1/rescues/${RESCUE_ID}/visit-slots`;

vi.mock('../hooks/useMyRescueId', () => ({
  useMyRescueId: () => RESCUE_ID,
}));

const volunteer: StaffMember = {
  id: 'staff-row-1',
  userId: '22222222-2222-4222-8222-222222222222',
  rescueId: RESCUE_ID,
  firstName: 'Vera',
  lastName: 'Volunteer',
  email: 'vera@example.test',
  title: 'Volunteer',
  isVerified: true,
  isAdmin: false,
  addedAt: '2026-01-01T00:00:00.000Z',
};

vi.mock('../hooks/useStaff', () => ({
  useStaff: () => ({ staff: [volunteer] }),
}));

const freeSlot: VisitSlot = {
  slotId: 'slot-free',
  rescueId: RESCUE_ID,
  startsAt: '2030-06-14T09:00:00.000Z',
  durationMinutes: 60,
  visitType: 'home_check',
  mode: 'in_person',
  booked: false,
};

const bookedSlot: VisitSlot = {
  slotId: 'slot-booked',
  rescueId: RESCUE_ID,
  startsAt: '2030-06-15T13:00:00.000Z',
  durationMinutes: 45,
  visitType: 'meet_and_greet',
  mode: 'video',
  booked: true,
  videoLink: 'https://meet.example.test/abc',
  checkerUserId: volunteer.userId,
};

let stored: VisitSlot[];
let created: unknown[];
let deleted: string[];

const server = setupServer(
  http.get(SLOTS_URL, () => HttpResponse.json({ data: stored })),
  http.post(SLOTS_URL, async ({ request }) => {
    const body = (await request.json()) as Omit<VisitSlot, 'slotId' | 'rescueId' | 'booked'>;
    created = [...created, body];
    const slot: VisitSlot = { ...body, slotId: 'slot-new', rescueId: RESCUE_ID, booked: false };
    stored = [...stored, slot];
    return HttpResponse.json({ data: slot }, { status: 201 });
  }),
  http.delete(`${SLOTS_URL}/:slotId`, ({ params }) => {
    const slotId = String(params.slotId);
    deleted = [...deleted, slotId];
    stored = stored.filter(s => s.slotId !== slotId);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${API}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'test-csrf' }))
);

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledRequest: 'warn' });
});
beforeEach(() => {
  stored = [freeSlot, bookedSlot];
  created = [];
  deleted = [];
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  window.history.pushState({}, '', '/visit-slots');
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const rows = async () => {
  const table = await screen.findByRole('table');
  return within(table).getAllByRole('row').slice(1);
};

const fillTime = async (user: ReturnType<typeof userEvent.setup>, date: string, time: string) => {
  await user.type(screen.getByLabelText('Date'), date);
  await user.type(screen.getByLabelText('Start time'), time);
};

describe('Visit slots page', () => {
  it('lists upcoming slots with their type, mode, checker and booking status', async () => {
    renderWithProviders(<VisitSlots />);

    expect(screen.getByRole('heading', { level: 1, name: 'Visit slots' })).toBeInTheDocument();
    const [free, booked] = await rows();
    expect(within(free).getByText('Home check')).toBeInTheDocument();
    expect(within(free).getByText('In person')).toBeInTheDocument();
    expect(within(free).getByText('Not assigned')).toBeInTheDocument();
    expect(within(free).getByText('Free')).toBeInTheDocument();
    expect(within(booked).getByText('Meet and greet')).toBeInTheDocument();
    expect(within(booked).getByText('Video call')).toBeInTheDocument();
    expect(within(booked).getByText('Vera Volunteer')).toBeInTheDocument();
    expect(within(booked).getByText('Booked')).toBeInTheDocument();
  });

  it('says so when there are no upcoming slots', async () => {
    stored = [];
    renderWithProviders(<VisitSlots />);

    expect(await screen.findByText(/No upcoming slots/)).toBeInTheDocument();
  });

  it('publishes an in-person slot at the chosen local time', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VisitSlots />);
    await rows();

    await fillTime(user, '2030-07-01', '10:30');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Length' }), '45');
    await user.click(screen.getByRole('button', { name: 'Publish slot' }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toEqual({
      startsAt: new Date('2030-07-01T10:30').toISOString(),
      durationMinutes: 45,
      visitType: 'home_check',
      mode: 'in_person',
    });
    expect(toast.success).toHaveBeenCalledWith('Slot published. Adopters can book it now.');
    expect(await rows()).toHaveLength(3);
  });

  it('publishes a video meet-and-greet with a link and a checker chosen in advance', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VisitSlots />);
    await rows();

    expect(screen.queryByLabelText('Video call link')).not.toBeInTheDocument();
    await fillTime(user, '2030-07-02', '14:00');
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Visit type' }),
      'meet_and_greet'
    );
    await user.selectOptions(screen.getByRole('combobox', { name: 'How' }), 'video');
    await user.type(screen.getByLabelText('Video call link'), 'https://meet.example.test/xyz');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Checker' }), volunteer.userId);
    await user.click(screen.getByRole('button', { name: 'Publish slot' }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toEqual({
      startsAt: new Date('2030-07-02T14:00').toISOString(),
      durationMinutes: 60,
      visitType: 'meet_and_greet',
      mode: 'video',
      videoLink: 'https://meet.example.test/xyz',
      checkerUserId: volunteer.userId,
    });
  });

  it('asks for a date and time before publishing', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VisitSlots />);
    await rows();

    await user.click(screen.getByRole('button', { name: 'Publish slot' }));

    expect(await screen.findByText('Choose a date')).toBeInTheDocument();
    expect(screen.getByText('Choose a start time')).toBeInTheDocument();
    expect(screen.getByLabelText('Date')).toHaveAttribute('aria-invalid', 'true');
    expect(created).toHaveLength(0);
  });

  it('refuses a time in the past', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VisitSlots />);
    await rows();

    await fillTime(user, '2020-01-01', '09:00');
    await user.click(screen.getByRole('button', { name: 'Publish slot' }));

    expect(await screen.findByText('Choose a time in the future')).toBeInTheDocument();
    expect(created).toHaveLength(0);
  });

  it('refuses a video link that is not https', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VisitSlots />);
    await rows();

    await fillTime(user, '2030-07-02', '14:00');
    await user.selectOptions(screen.getByRole('combobox', { name: 'How' }), 'video');
    await user.type(screen.getByLabelText('Video call link'), 'http://meet.example.test/xyz');
    await user.click(screen.getByRole('button', { name: 'Publish slot' }));

    expect(await screen.findByText('Enter a link that starts with https://')).toBeInTheDocument();
    expect(created).toHaveLength(0);
  });

  it('shows the service error when publishing fails', async () => {
    server.use(
      http.post(SLOTS_URL, () =>
        HttpResponse.json({ error: 'checker is not a member of this rescue' }, { status: 400 })
      )
    );
    const user = userEvent.setup();
    renderWithProviders(<VisitSlots />);
    await rows();

    await fillTime(user, '2030-07-01', '10:30');
    await user.click(screen.getByRole('button', { name: 'Publish slot' }));

    expect(await screen.findByText(/checker is not a member of this rescue/)).toBeInTheDocument();
  });

  it('removes a free slot after confirming', async () => {
    const user = userEvent.setup();
    renderWithProviders(<VisitSlots />);
    const [free] = await rows();

    await user.click(within(free).getByRole('button', { name: /Remove the slot on/ }));

    await waitFor(() => expect(deleted).toEqual(['slot-free']));
    expect(toast.success).toHaveBeenCalledWith('Slot removed.');
    await waitFor(async () => expect(await rows()).toHaveLength(1));
  });

  it('offers no remove button on a booked slot', async () => {
    renderWithProviders(<VisitSlots />);
    const [, booked] = await rows();

    expect(within(booked).queryByRole('button', { name: /Remove/ })).not.toBeInTheDocument();
    expect(within(booked).getByText('Booked slots cannot be removed')).toBeInTheDocument();
  });

  it('shows an error with a retry when the slots cannot be loaded', async () => {
    server.use(
      http.get(SLOTS_URL, () => HttpResponse.json({ error: 'unavailable' }, { status: 503 }))
    );
    renderWithProviders(<VisitSlots />);

    expect(await screen.findByText('Unable to load visit slots')).toBeInTheDocument();
  });
});
