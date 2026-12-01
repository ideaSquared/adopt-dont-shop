/**
 * Behavioural tests for the "Max open applications" field of the rescue
 * PetFormModal (#1914). Staff can set the per-pet cap, clear it, and cannot
 * save a value that is not a whole number greater than 0.
 *
 * Saves go through the real pet management service, the real apiService and
 * MSW, so the assertions are on the PATCH body the gateway would receive.
 */

import { apiService } from '@adopt-dont-shop/lib.api';
import type { Pet, PetCreateData, PetUpdateData } from '@adopt-dont-shop/lib.pets';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, screen, waitFor } from '../../test-utils/render';
import PetFormModal from './PetFormModal';

vi.unmock('@adopt-dont-shop/lib.pets');

const { PetManagementService } = await vi.importActual<typeof import('@adopt-dont-shop/lib.pets')>(
  '@adopt-dont-shop/lib.pets'
);

const API = 'http://localhost:5000';
const CAP_LABEL = /max open applications \(leave blank for no limit\)/i;

let patchBodies: Record<string, unknown>[] = [];

const server = setupServer(
  http.get(`${API}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'test-csrf' })),
  http.get(`${API}/api/v1/pets/breeds/:type`, () => HttpResponse.json({ success: true, data: [] })),
  http.patch(`${API}/api/v1/pets/:petId`, async ({ request }) => {
    const body = await request.json();
    patchBodies = [...patchBodies, body as Record<string, unknown>];
    return HttpResponse.json({ success: true, data: { pet_id: 'pet-1', name: 'Rex' } });
  })
);

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledFrame: 'warn' });
});
afterEach(() => {
  server.resetHandlers();
  patchBodies = [];
});
afterAll(() => server.close());

const pet = (cap?: number | null): Pet => ({
  pet_id: 'pet-1',
  name: 'Rex',
  type: 'dog',
  ...(cap === undefined ? {} : { max_open_applications: cap }),
});

const renderEditForm = (existing: Pet) => {
  const service = new PetManagementService(apiService);
  const onSubmit = vi.fn(async (data: PetCreateData | PetUpdateData) => {
    await service.updatePet(existing.pet_id, data);
  });
  renderWithProviders(
    <PetFormModal isOpen={true} pet={existing} onClose={() => {}} onSubmit={onSubmit} />
  );
  return { onSubmit };
};

const save = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: /update pet/i }));

describe('PetFormModal — max open applications', () => {
  it('shows the existing cap', () => {
    renderEditForm(pet(3));
    expect(screen.getByLabelText(CAP_LABEL)).toHaveValue(3);
  });

  it('lets staff set a cap', async () => {
    const user = userEvent.setup();
    renderEditForm(pet());

    await user.type(screen.getByLabelText(CAP_LABEL), '5');
    await save(user);

    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0].max_open_applications).toBe(5);
  });

  it('lets staff clear a cap by blanking the field', async () => {
    const user = userEvent.setup();
    renderEditForm(pet(3));

    await user.clear(screen.getByLabelText(CAP_LABEL));
    await save(user);

    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]).toHaveProperty('max_open_applications', null);
  });

  it('leaves the cap alone when staff edit something else', async () => {
    const user = userEvent.setup();
    renderEditForm(pet(3));

    await user.type(screen.getByLabelText(/pet name/i), 's');
    await save(user);

    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]).not.toHaveProperty('max_open_applications');
  });

  it.each(['0', '-2', '1.5'])('rejects %s and does not save', async value => {
    const user = userEvent.setup();
    const { onSubmit } = renderEditForm(pet());

    await user.type(screen.getByLabelText(CAP_LABEL), value);
    await save(user);

    expect(await screen.findByText(/whole number greater than 0/i)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(patchBodies).toHaveLength(0);
  });
});
