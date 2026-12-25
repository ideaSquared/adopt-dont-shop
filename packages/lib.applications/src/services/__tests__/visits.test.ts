import { ApiService } from '@adopt-dont-shop/lib.api';

import { ApplicationsService } from '../applications-service';

describe('visits', () => {
  const api = new ApiService();
  const service = new ApplicationsService(api);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads a visit recorded before visits had a type or a mode', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({
      success: true,
      visits: [{ id: 'visit-1', status: 'completed', assignedStaff: '' }],
    });

    expect(await service.getVisits('app-1')).toEqual([
      {
        id: 'visit-1',
        status: 'completed',
        visitType: 'home_check',
        mode: 'in_person',
        rescheduleCount: 0,
      },
    ]);
  });

  it('reads the free times', async () => {
    const slot = {
      slotId: 'slot-1',
      startsAt: '2030-06-14T10:00:00.000Z',
      durationMinutes: 30,
      visitType: 'meet_and_greet',
      mode: 'video',
    };
    vi.spyOn(api, 'get').mockResolvedValue({ data: [{ ...slot, booked: false }] });

    expect(await service.getBookableSlots('app-1')).toEqual([slot]);
  });

  it('books, moves and cancels a visit', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: {} });
    const put = vi.spyOn(api, 'put').mockResolvedValue({ data: {} });

    await service.bookVisit('app-1', 'slot-1');
    await service.rescheduleVisit('app-1', 'visit-1', { slotId: 'slot-2', reason: 'Work' });
    await service.cancelVisit('app-1', 'visit-1', 'Ill');

    const url = '/api/v1/applications/app-1/visit-booking';
    expect(post).toHaveBeenCalledWith(url, { slotId: 'slot-1' });
    expect(put).toHaveBeenCalledWith(`${url}/visit-1`, { slotId: 'slot-2', reason: 'Work' });
    expect(post).toHaveBeenCalledWith(`${url}/visit-1/cancel`, { reason: 'Ill' });
  });

  it('asks for the timeline with the application, which leaves staff notes out', async () => {
    const entry = {
      id: 'evt-1',
      event_type: 'status_change',
      title: 'Status changed',
      created_at: '2026-06-01T10:00:00.000Z',
      created_by: '',
      new_status: 'under_review',
    };
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: {}, timeline: [entry] });

    expect(await service.getApplicationTimeline('app-1')).toEqual([entry]);
    expect(get).toHaveBeenCalledWith('/api/v1/applications/app-1', { timeline: 'true' });
  });
});
