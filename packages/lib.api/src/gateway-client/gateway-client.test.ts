import { ApiError } from '../errors';
import { ApiService } from '../services/api-service';
import { createGatewayClient, type GatewayResponse } from './gateway-client';

const mockFetch = vi.fn();
global.fetch = mockFetch;

const jsonResponse = (body: unknown, init: { ok?: boolean; status?: number } = {}) =>
  ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    statusText: '',
    headers: new Headers([['content-type', 'application/json']]),
    json: () => Promise.resolve(body),
  }) as Response;

const PET = { pet_id: 'pet 1', name: 'Rex', status: 'available' };

describe('createGatewayClient', () => {
  let client: ReturnType<typeof createGatewayClient>;

  beforeEach(() => {
    vi.clearAllMocks();
    client = createGatewayClient(new ApiService({ apiUrl: 'https://api.example.com' }));
  });

  it('fills path params into the template, URL-encoded, and returns the body', async () => {
    mockFetch.mockResolvedValueOnce(jsonResponse({ success: true, data: PET }));

    const res = await client.get('/api/v1/pets/{id}', { path: { id: 'pet 1' } });

    expect(res.data.name).toBe('Rex');
    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.example.com/api/v1/pets/pet%201',
      expect.objectContaining({ method: 'GET', credentials: 'include' })
    );
  });

  it('passes the query to ApiService.get, which serialises it as before', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({
        success: true,
        data: [],
        pagination: { page: 2, limit: 5, total: 0, totalPages: 1, hasNext: false, hasPrev: true },
      })
    );

    await client.get('/api/v1/pets', { query: { page: 2, limit: 5, search: undefined } });

    expect(mockFetch).toHaveBeenCalledWith(
      'https://api.example.com/api/v1/pets?page=2&limit=5',
      expect.anything()
    );
  });

  it('sends state-changing requests with credentials and the CSRF token', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'csrf-1' }))
      .mockResolvedValueOnce(jsonResponse({ success: true, data: PET }));

    await client.post('/api/v1/pets/{id}/status', {
      path: { id: 'pet-1' },
      body: { toStatus: 'adopted', reason: 'Found a home' },
    });

    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      'https://api.example.com/api/v1/pets/pet-1/status',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({ 'x-csrf-token': 'csrf-1' }),
        body: JSON.stringify({ toStatus: 'adopted', reason: 'Found a home' }),
      })
    );
  });

  it('appends the query to a non-GET URL with component encoding', async () => {
    mockFetch
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'csrf-1' }))
      .mockResolvedValueOnce(jsonResponse({ success: true, data: PET }));

    await client.delete('/api/v1/pets/{id}/images', {
      path: { id: 'pet-1' },
      query: { imageUrl: 'https://cdn/img a.jpg' },
    });

    expect(mockFetch).toHaveBeenLastCalledWith(
      'https://api.example.com/api/v1/pets/pet-1/images?imageUrl=https%3A%2F%2Fcdn%2Fimg%20a.jpg',
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('surfaces gateway failures through ApiService error mapping', async () => {
    mockFetch.mockResolvedValueOnce(
      jsonResponse({ success: false, error: 'upstream down' }, { ok: false, status: 503 })
    );

    const err = await client
      .get('/api/v1/pets/{id}', { path: { id: 'missing' } })
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 503 });
  });

  it('calls ApiService with exactly the arguments a direct call would', async () => {
    const api = {
      get: vi.fn().mockResolvedValue({}),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      delete: vi.fn().mockResolvedValue({}),
    };
    const typed = createGatewayClient(api);

    await typed.get('/api/v1/pets/breeds');
    await typed.post('/api/v1/pets/{id}/favorite', { path: { id: 'p1' } });
    await typed.patch('/api/v1/pets/{id}', { path: { id: 'p1' }, body: { name: 'Rex' } });
    await typed.put('/api/v1/notifications/preferences', { body: { email: false } });

    expect(api.get).toHaveBeenCalledWith('/api/v1/pets/breeds');
    expect(api.post).toHaveBeenCalledWith('/api/v1/pets/p1/favorite');
    expect(api.patch).toHaveBeenCalledWith('/api/v1/pets/p1', { name: 'Rex' });
    expect(api.put).toHaveBeenCalledWith('/api/v1/notifications/preferences', { email: false });
  });
});

// Type-level contract: these lines are checked by `tsc` (pnpm type-check), not
// run. Each @ts-expect-error fails the type-check if the call ever compiles.
describe('createGatewayClient types', () => {
  const api = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  };
  const typed = createGatewayClient(api);

  it('rejects calls that do not match the published spec', () => {
    const neverCalled = () => {
      // @ts-expect-error unknown route: '/api/v1/petz' is not a gateway path
      void typed.get('/api/v1/petz');
      // @ts-expect-error wrong method: the gateway has no PUT on /api/v1/pets/{id}
      void typed.put('/api/v1/pets/{id}', { path: { id: 'p1' } });
      // @ts-expect-error missing path param: {id} must be supplied
      void typed.get('/api/v1/pets/{id}');
      void typed.post('/api/v1/pets/{id}/status', {
        path: { id: 'p1' },
        // @ts-expect-error wrong body field: the status body is { toStatus, reason }
        body: { status: 'adopted' },
      });
      // @ts-expect-error missing required body field: toStatus is required
      void typed.post('/api/v1/pets/{id}/status', { path: { id: 'p1' }, body: {} });
    };
    expect(neverCalled).toBeTypeOf('function');
  });

  it('types the response from the 2xx schema', () => {
    type Pet = GatewayResponse<'/api/v1/pets/{id}', 'get'>['data'];

    expectTypeOf<Pet['pet_id']>().toEqualTypeOf<string>();
    expectTypeOf<Pet['status']>().toEqualTypeOf<
      | 'available'
      | 'pending'
      | 'adopted'
      | 'foster'
      | 'medical_hold'
      | 'behavioral_hold'
      | 'not_available'
      | 'deceased'
      | undefined
    >();
    expectTypeOf<
      GatewayResponse<'/api/v1/pets', 'get'>['pagination']['totalPages']
    >().toEqualTypeOf<number>();
  });
});
