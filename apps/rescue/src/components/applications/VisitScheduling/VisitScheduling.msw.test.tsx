/**
 * Staff schedule a home check or a meet-and-greet from an application, pick who does it and how it
 * happens, and change that later (#1931, step 4 of #1753).
 *
 * Requests go through the real apiService and MSW, which stands in for the gateway.
 */

import { apiService } from '@adopt-dont-shop/lib.api';
import { toast } from '@adopt-dont-shop/lib.components';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useApplicationDetails } from '../../../hooks/useApplications';
import type { StaffMember } from '../../../services/staffService';
import { renderWithProviders, screen, userEvent, waitFor } from '../../../test-utils';
import type { HomeVisit } from '../../../types/applications';
import { VisitSchedulingContainer } from './VisitSchedulingContainer';

const API = 'http://localhost:5000';
const APPLICATION_URL = `${API}/api/v1/applications/app-1`;
const LINK = 'https://meet.example.test/abc';

const member = (userId: string, firstName: string, lastName: string): StaffMember => ({
  id: `row-${userId}`,
  userId,
  rescueId: 'rescue-1',
  firstName,
  lastName,
  email: `${userId}@example.test`,
  title: 'Volunteer',
  isVerified: true,
  isAdmin: false,
  addedAt: '2026-01-01T00:00:00.000Z',
});
const staff = [member('user-vera', 'Vera', 'Volunteer'), member('user-sam', 'Sam', 'Carer')];

const homeCheck: HomeVisit = {
  id: 'visit-1',
  applicationId: 'app-1',
  scheduledDate: '2030-06-14',
  scheduledTime: '10:00:00',
  assignedStaff: 'user-vera',
  visitType: 'home_check',
  mode: 'in_person',
  status: 'scheduled',
};

let visits: HomeVisit[];
let scheduled: Record<string, unknown>[];
let updated: Record<string, unknown>[];

const server = setupServer(
  http.get(APPLICATION_URL, () => HttpResponse.json({ id: 'app-1', status: 'under_review' })),
  http.get(`${APPLICATION_URL}/references`, () => HttpResponse.json({ data: [] })),
  http.get(`${APPLICATION_URL}/timeline`, () => HttpResponse.json({ timeline: [] })),
  http.get(`${APPLICATION_URL}/home-visits`, () => HttpResponse.json({ success: true, visits })),
  http.post(`${APPLICATION_URL}/home-visit/schedule`, async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>;
    scheduled = [...scheduled, body];
    const { visitType, mode, videoLink, assignedStaff } = body as Partial<HomeVisit>;
    visits = [
      ...visits,
      {
        ...homeCheck,
        id: `visit-${visits.length + 1}`,
        visitType,
        mode,
        videoLink,
        assignedStaff: assignedStaff ?? '',
      },
    ];
    return HttpResponse.json({ application: { applicationId: 'app-1' } });
  }),
  http.put(`${APPLICATION_URL}/home-visits/:visitId`, async ({ request, params }) => {
    const body = (await request.json()) as Record<string, string>;
    updated = [...updated, body];
    visits = visits.map(visit =>
      visit.id === params.visitId
        ? {
            ...visit,
            assignedStaff: body.assigned_staff ?? visit.assignedStaff,
            mode: body.mode === 'video' ? 'video' : 'in_person',
            videoLink: body.video_link,
          }
        : visit
    );
    return HttpResponse.json({ success: true, visit: visits[0] });
  }),
  http.get(`${API}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'test-csrf' }))
);

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledRequest: 'error' });
});
beforeEach(() => {
  visits = [];
  scheduled = [];
  updated = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const Harness = () => {
  const details = useApplicationDetails('app-1');
  return details.application ? (
    <VisitSchedulingContainer
      homeVisits={details.homeVisits}
      homeVisitsError={details.homeVisitsError}
      staff={staff}
      staffLoading={false}
      onScheduleVisit={details.scheduleHomeVisit}
      onUpdateVisit={details.updateHomeVisit}
    />
  ) : null;
};

const choose = (user: ReturnType<typeof userEvent.setup>, label: string, option: string) =>
  user.selectOptions(screen.getByRole('combobox', { name: label }), option);

describe('scheduling a visit', () => {
  it('books a meet-and-greet by video with the chosen volunteer', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    await user.click(await screen.findByRole('button', { name: 'Schedule Visit' }));
    await user.type(screen.getByLabelText('Date'), '2030-06-14');
    await user.type(screen.getByLabelText('Time'), '10:00');
    await choose(user, 'Visit Type', 'Meet and greet');
    await choose(user, 'How', 'Video call');
    await choose(user, 'Checker', 'Vera Volunteer - Volunteer');

    const submit = screen.getAllByRole('button', { name: 'Schedule Visit' }).at(-1);
    // A video visit cannot be scheduled until it has a usable link.
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText(/Video call link/), 'http://meet.example.test');
    expect(screen.getByText('Enter a link that starts with https://')).toBeInTheDocument();
    expect(submit).toBeDisabled();
    await user.clear(screen.getByLabelText(/Video call link/));
    await user.type(screen.getByLabelText(/Video call link/), LINK);
    await user.click(submit as HTMLElement);

    expect(await screen.findByText('Checker: Vera Volunteer')).toBeInTheDocument();
    expect(screen.getByText('Meet and greet, video call')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Join the video call' })).toHaveAttribute('href', LINK);
    expect(scheduled).toEqual([
      expect.objectContaining({
        scheduledAt: new Date('2030-06-14T10:00').toISOString(),
        visitType: 'meet_and_greet',
        mode: 'video',
        videoLink: LINK,
        assignedStaff: 'user-vera',
      }),
    ]);
  });

  it('asks staff to check the details when the server refuses a new visit', async () => {
    server.use(
      http.post(`${APPLICATION_URL}/home-visit/schedule`, () =>
        HttpResponse.json({ error: 'assigned_staff is not staff of this rescue' }, { status: 400 })
      )
    );
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    await user.click(await screen.findByRole('button', { name: 'Schedule Visit' }));
    await user.type(screen.getByLabelText('Date'), '2030-06-14');
    await user.type(screen.getByLabelText('Time'), '10:00');
    await choose(user, 'Checker', 'Vera Volunteer - Volunteer');
    await user.click(
      screen.getAllByRole('button', { name: 'Schedule Visit' }).at(-1) as HTMLElement
    );

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "We couldn't schedule this visit. Check the details and try again.",
        expect.anything()
      )
    );
  });

  it('offers only the type of visit that is not already arranged', async () => {
    visits = [homeCheck];
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    await user.click(await screen.findByRole('button', { name: 'Schedule Visit' }));

    const type = screen.getByRole('combobox', { name: 'Visit Type' });
    expect(type).toHaveTextContent('Meet and greet');
    expect(type).not.toHaveTextContent('Home check');
    expect(type).toHaveValue('meet_and_greet');
  });
});

describe('changing an arranged visit', () => {
  it('hands it to someone else and moves it to a video call', async () => {
    visits = [homeCheck];
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    await user.click(await screen.findByRole('button', { name: 'Change Details' }));
    await choose(user, 'Checker', 'Sam Carer - Volunteer');
    await choose(user, 'How', 'Video call');
    await user.type(screen.getByLabelText(/Video call link/), LINK);
    await user.click(screen.getByRole('button', { name: 'Save Details' }));

    expect(await screen.findByText('Checker: Sam Carer')).toBeInTheDocument();
    expect(screen.getByText('Home check, video call')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Save Details' })).not.toBeInTheDocument()
    );
    expect(updated).toEqual([{ assigned_staff: 'user-sam', mode: 'video', video_link: LINK }]);
  });

  it('does not send a video link for an in-person visit', async () => {
    visits = [{ ...homeCheck, mode: 'video', videoLink: LINK }];
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    await user.click(await screen.findByRole('button', { name: 'Change Details' }));
    await choose(user, 'How', 'In person');
    await user.click(screen.getByRole('button', { name: 'Save Details' }));

    await waitFor(() => expect(updated).toEqual([{ mode: 'in_person' }]));
  });

  it('saves other changes when the checker has left the rescue', async () => {
    visits = [{ ...homeCheck, assignedStaff: 'user-gone' }];
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    await user.click(await screen.findByRole('button', { name: 'Change Details' }));
    await choose(user, 'How', 'Video call');
    await user.type(screen.getByLabelText(/Video call link/), LINK);
    await user.click(screen.getByRole('button', { name: 'Save Details' }));

    // The service refuses a checker who is not staff, so the unchanged one is not sent.
    await waitFor(() => expect(updated).toEqual([{ mode: 'video', video_link: LINK }]));
    expect(await screen.findByText('Home check, video call')).toBeInTheDocument();
    expect(screen.getByText('Checker: A former staff member')).toBeInTheDocument();
  });

  it('keeps the form open when saving fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    visits = [homeCheck];
    server.use(
      http.put(`${APPLICATION_URL}/home-visits/:visitId`, () =>
        HttpResponse.json({ error: 'nope' }, { status: 400 })
      )
    );
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    await user.click(await screen.findByRole('button', { name: 'Change Details' }));
    await choose(user, 'Checker', 'Sam Carer - Volunteer');
    await user.click(screen.getByRole('button', { name: 'Save Details' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Details' })).toBeEnabled());
    expect(screen.getByRole('combobox', { name: 'Checker' })).toHaveValue('user-sam');
  });

  it('says when nobody is assigned, and when the checker has left', async () => {
    visits = [
      { ...homeCheck, assignedStaff: '' },
      { ...homeCheck, id: 'visit-2', visitType: 'meet_and_greet', assignedStaff: 'user-gone' },
    ];
    renderWithProviders(<Harness />);

    expect(await screen.findByText('Checker: Nobody yet')).toBeInTheDocument();
    expect(screen.getByText('Checker: A former staff member')).toBeInTheDocument();
  });
});
