import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { ApiService } from '@adopt-dont-shop/lib.api';
import { realFetch } from '../../test-utils/setup-tests';
import { PetManagementService } from '../pets-management-service';

// Drives getPetStatistics through a real ApiService against an MSW handler
// that answers with the body GET /api/v1/pets/stats actually sends
// (services/gateway/src/routes/pets.ts: the proto GetPetStatsResponse as
// camelCase JSON), so a client expecting another shape fails here.

const GATEWAY = 'http://gateway.test';

const server = setupServer();

beforeAll(() => {
  // The shared setup swaps fetch for a vi.fn; MSW needs the real one.
  vi.stubGlobal('fetch', realFetch);
  server.listen({ onUnhandledFrame: 'error' });
});
afterEach(() => server.resetHandlers());
afterAll(() => {
  server.close();
  vi.unstubAllGlobals();
});

const createService = () =>
  new PetManagementService(new ApiService({ apiUrl: GATEWAY }), { debug: false });

const GATEWAY_STATS = {
  total: 22,
  available: 10,
  pending: 3,
  adopted: 7,
  foster: 0,
  medicalHold: 2,
  behavioralHold: 0,
  notAvailable: 0,
  deceased: 0,
  monthlyAdoptions: 4,
  averageDaysToAdoption: 13,
};

describe('PetManagementService.getPetStatistics against the gateway', () => {
  it('returns the per-status counts the gateway sends for the rescue', async () => {
    const rescueIds: (string | null)[] = [];
    server.use(
      http.get(`${GATEWAY}/api/v1/pets/stats`, ({ request }) => {
        rescueIds.push(new URL(request.url).searchParams.get('rescueId'));
        return HttpResponse.json({ success: true, data: GATEWAY_STATS });
      })
    );

    const stats = await createService().getPetStatistics('rescue-1');

    expect(stats).toEqual(GATEWAY_STATS);
    expect(rescueIds).toEqual(['rescue-1']);
    // Read through the declared type, so `tsc` fails if it drifts from the
    // gateway again (it used to promise onHold / byType, which never arrive).
    expect(stats.medicalHold + stats.behavioralHold).toBe(2);
    expect(stats.averageDaysToAdoption).toBe(13);
  });

  it('reads a count the gateway leaves out as zero rather than undefined', async () => {
    server.use(
      http.get(`${GATEWAY}/api/v1/pets/stats`, () =>
        HttpResponse.json({ success: true, data: { total: 5, available: 5 } })
      )
    );

    const stats = await createService().getPetStatistics('rescue-1');

    expect(stats).toEqual({
      total: 5,
      available: 5,
      pending: 0,
      adopted: 0,
      foster: 0,
      medicalHold: 0,
      behavioralHold: 0,
      notAvailable: 0,
      deceased: 0,
      monthlyAdoptions: 0,
      averageDaysToAdoption: 0,
    });
  });

  it('rejects when the gateway refuses the request', async () => {
    server.use(
      http.get(`${GATEWAY}/api/v1/pets/stats`, () =>
        HttpResponse.json({ success: false, error: 'pets service down' }, { status: 503 })
      )
    );

    await expect(createService().getPetStatistics('rescue-1')).rejects.toMatchObject({
      status: 503,
    });
  });
});
