import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { Route, Routes } from 'react-router';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Pet } from '@adopt-dont-shop/lib.pets';

import { fireEvent, render, screen, waitFor } from '../test-utils';

/**
 * The delete dialog's optional reason travels all the way to the gateway:
 * the page hands it to the real PetManagementService, which sends it as the
 * DELETE body. Only the network is faked (MSW).
 */

// vi.mock factories are hoisted above plain constants, so the values they
// use come from vi.hoisted.
const { API, BUDDY } = vi.hoisted(() => ({
  API: 'http://gateway.test',
  BUDDY: {
    pet_id: 'pet-1',
    name: 'Buddy',
    type: 'dog',
    status: 'available',
    size: 'medium',
    adoption_fee: 0,
    images: [],
  },
}));

vi.mock('@adopt-dont-shop/lib.pets', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.pets')>(
    '@adopt-dont-shop/lib.pets'
  );
  const { ApiService } = await vi.importActual<typeof import('@adopt-dont-shop/lib.api')>(
    '@adopt-dont-shop/lib.api'
  );
  const service = new actual.PetManagementService(new ApiService({ apiUrl: API }));
  return {
    ...actual,
    petManagementService: {
      getMyRescuePets: vi.fn().mockResolvedValue({
        // PetCard reads only these fields; the full Pet type has dozens more
        // that the delete path never touches.
        pets: [BUDDY as unknown as Pet],
        pagination: { page: 1, limit: 12, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
      }),
      deletePet: (petId: string, reason?: string) => service.deletePet(petId, reason),
      getPetStatistics: vi.fn().mockRejectedValue(new Error('stats not under test')),
    },
  };
});

// The page's stats call is not under test.
vi.mock('@adopt-dont-shop/lib.api', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@adopt-dont-shop/lib.api');
  return { ...actual, apiService: { get: vi.fn().mockResolvedValue({ data: {} }) } };
});

vi.mock('../services/libraryServices', () => ({ petService: { getPetById: vi.fn() } }));

vi.mock('../services/staffService', () => ({
  staffService: { getMyRescueId: vi.fn().mockResolvedValue('rescue-1') },
}));

vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({ user: { userId: 'staff-1' }, refreshUser: vi.fn() }),
}));

import PetManagement from './PetManagement';

type DeleteRequest = { petId: string; body: string; contentType: string | null };

const server = setupServer(
  http.get(`${API}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'csrf-1' }))
);

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const captureDeletes = (): DeleteRequest[] => {
  const requests: DeleteRequest[] = [];
  server.use(
    http.delete(`${API}/api/v1/pets/:id`, async ({ request, params }) => {
      requests.push({
        petId: String(params.id),
        body: await request.text(),
        contentType: request.headers.get('content-type'),
      });
      return HttpResponse.json({ success: true });
    })
  );
  return requests;
};

const deleteBuddyWithReason = async (reason: string) => {
  window.history.pushState({}, '', '/pets');
  render(
    <Routes>
      <Route path="/pets/:petId?" element={<PetManagement />} />
    </Routes>
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
  fireEvent.change(screen.getByLabelText(/reason for deletion/i), { target: { value: reason } });
  fireEvent.click(screen.getByRole('button', { name: 'Delete Pet' }));
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: /delete pet: buddy/i })).not.toBeInTheDocument()
  );
};

describe('PetManagement delete reason', () => {
  it('sends the reason typed into the delete dialog as the request body', async () => {
    const requests = captureDeletes();

    await deleteBuddyWithReason('Rehomed privately');

    expect(requests).toHaveLength(1);
    expect(requests[0].petId).toBe('pet-1');
    expect(JSON.parse(requests[0].body)).toEqual({ reason: 'Rehomed privately' });
    expect(screen.queryByText(/failed to delete pet/i)).not.toBeInTheDocument();
  });

  it('sends no body when the reason is left blank', async () => {
    const requests = captureDeletes();

    await deleteBuddyWithReason('   ');

    expect(requests).toEqual([{ petId: 'pet-1', body: '', contentType: null }]);
  });
});
