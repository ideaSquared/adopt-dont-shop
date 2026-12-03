import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { ApiService } from '@adopt-dont-shop/lib.api';
import { realFetch } from '../../test-utils/setup-tests';
import { PetManagementService } from '../pets-management-service';

// Drives PetManagementService through a real ApiService against MSW handlers
// that answer with the bodies the gateway actually sends
// (services/gateway/src/routes/pets.ts), so a client that expects a different
// shape fails here rather than in the browser.

const GATEWAY = 'http://gateway.test';

const server = setupServer(
  http.get(`${GATEWAY}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'csrf-1' }))
);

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

describe('PetManagementService against the gateway', () => {
  describe('deletePet', () => {
    it('resolves when the gateway confirms the delete with { success: true }', async () => {
      server.use(
        http.delete(`${GATEWAY}/api/v1/pets/:id`, () => HttpResponse.json({ success: true }))
      );

      await expect(createService().deletePet('pet-1')).resolves.toBeUndefined();
    });

    it('sends no request body, since the gateway reads only the pet id', async () => {
      const bodies: string[] = [];
      server.use(
        http.delete(`${GATEWAY}/api/v1/pets/:id`, async ({ request, params }) => {
          bodies.push(await request.text());
          return params.id === 'pet-1'
            ? HttpResponse.json({ success: true })
            : HttpResponse.json({ success: false, error: 'wrong pet' }, { status: 404 });
        })
      );

      await createService().deletePet('pet-1');

      expect(bodies).toEqual(['']);
    });

    it('rejects when the gateway fails the delete', async () => {
      server.use(
        http.delete(`${GATEWAY}/api/v1/pets/:id`, () =>
          HttpResponse.json({ success: false, error: 'pets service down' }, { status: 503 })
        )
      );

      await expect(createService().deletePet('pet-1')).rejects.toMatchObject({ status: 503 });
    });
  });
});
