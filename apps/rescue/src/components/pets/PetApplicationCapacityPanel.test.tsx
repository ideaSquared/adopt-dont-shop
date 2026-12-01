/**
 * Behavioural tests for the staff capacity panel (#1917): cap, open
 * applications and waitlist length, shown only behind the
 * `application_waitlist` gate and the applications-read permission.
 */

import { apiService } from '@adopt-dont-shop/lib.api';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithProviders, screen } from '../../test-utils/render';
import PetApplicationCapacityPanel from './PetApplicationCapacityPanel';

const mockUseFeatureGate = vi.fn();
vi.mock('@adopt-dont-shop/lib.feature-flags', () => ({
  useFeatureGate: (name: string) => mockUseFeatureGate(name),
}));

const mockUseHasPermission = vi.fn();
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useHasPermission: (permission: string) => mockUseHasPermission(permission),
}));

const API = 'http://localhost:5000';
let requests = 0;

const server = setupServer();

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledFrame: 'error' });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const respondWith = (body: Record<string, unknown>, status = 200) =>
  server.use(
    http.get(`${API}/api/v1/pets/pet-1/waitlist`, () => {
      requests += 1;
      return HttpResponse.json(body, { status });
    })
  );

describe('PetApplicationCapacityPanel', () => {
  beforeEach(() => {
    requests = 0;
    mockUseFeatureGate.mockReturnValue({ value: true });
    mockUseHasPermission.mockReturnValue({ allowed: true, isLoading: false, error: null });
  });

  it('shows the cap, open application count and waitlist length', async () => {
    respondWith({
      entries: [],
      open_application_count: 2,
      max_open_applications: 3,
      waitlist_length: 4,
    });
    renderWithProviders(<PetApplicationCapacityPanel petId="pet-1" />);

    expect(await screen.findByText('Max open applications')).toBeInTheDocument();
    expect(screen.getByText('Max open applications').nextElementSibling).toHaveTextContent('3');
    expect(screen.getByText('Open applications').nextElementSibling).toHaveTextContent('2');
    expect(screen.getByText('Waitlist length').nextElementSibling).toHaveTextContent('4');
    expect(mockUseFeatureGate).toHaveBeenCalledWith('application_waitlist');
  });

  it('says "No limit" for a pet without a cap', async () => {
    respondWith({
      entries: [],
      open_application_count: 1,
      max_open_applications: null,
      waitlist_length: 0,
    });
    renderWithProviders(<PetApplicationCapacityPanel petId="pet-1" />);

    expect(await screen.findByText('No limit')).toBeInTheDocument();
  });

  it('shows an error with a retry when the request fails', async () => {
    respondWith({ message: 'boom' }, 500);
    renderWithProviders(<PetApplicationCapacityPanel petId="pet-1" />);

    expect(await screen.findByText(/could not load application capacity/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
  });

  it('renders nothing and makes no request when the gate is off', () => {
    mockUseFeatureGate.mockReturnValue({ value: false });
    respondWith({
      entries: [],
      open_application_count: 0,
      max_open_applications: 3,
      waitlist_length: 0,
    });
    renderWithProviders(<PetApplicationCapacityPanel petId="pet-1" />);

    expect(screen.queryByText(/application capacity/i)).not.toBeInTheDocument();
    expect(requests).toBe(0);
  });

  it('renders nothing and makes no request without the applications-read permission', () => {
    mockUseHasPermission.mockReturnValue({ allowed: false, isLoading: false, error: null });
    respondWith({
      entries: [],
      open_application_count: 0,
      max_open_applications: 3,
      waitlist_length: 0,
    });
    renderWithProviders(<PetApplicationCapacityPanel petId="pet-1" />);

    expect(screen.queryByText(/application capacity/i)).not.toBeInTheDocument();
    expect(requests).toBe(0);
  });
});
