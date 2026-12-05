import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { createMockUser } from '@adopt-dont-shop/lib.dev-tools';
import { render, screen, waitFor } from '@/test-utils/render';

vi.unmock('@adopt-dont-shop/lib.auth');
const { authService } = await vi.importActual<typeof import('@adopt-dont-shop/lib.auth')>(
  '@adopt-dont-shop/lib.auth'
);
import { ProfileEditForm } from './ProfileEditForm';

// The county travels as the top-level `county` field of PATCH /api/v1/users/account, the shape the
// gateway accepts and returns for the user.
const patchBodies: unknown[] = [];
const server = setupServer(
  http.patch('*/api/v1/users/account', async ({ request }) => {
    const body = await request.json();
    patchBodies.push(body);
    return HttpResponse.json({
      user: { ...createMockUser({ userId: 'user-1' }), ...(body as object) },
    });
  })
);

beforeAll(() => server.listen({ onUnhandledRequest: 'bypass' }));
afterEach(() => {
  server.resetHandlers();
  patchBodies.length = 0;
});
afterAll(() => server.close());

describe('ProfileEditForm county, saved through the account API', () => {
  it('sends the county to the gateway and receives it back', async () => {
    const user = userEvent.setup();
    const current = {
      ...createMockUser({ userId: 'user-1', firstName: 'Ada', lastName: 'Lovelace' }),
      county: 'West Yorkshire',
    };
    const onSave = vi.fn((data: Parameters<typeof authService.updateProfile>[0]) =>
      authService.updateProfile(data).then(() => undefined)
    );
    render(<ProfileEditForm user={current} onSave={onSave} onCancel={vi.fn()} />);

    expect(screen.getByLabelText(/county/i)).toHaveValue('West Yorkshire');
    await user.clear(screen.getByLabelText(/county/i));
    await user.type(screen.getByLabelText(/county/i), 'Kent');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(patchBodies).toHaveLength(1));
    expect(patchBodies[0]).toMatchObject({ county: 'Kent' });
  });
});
