/**
 * The profile form's Country select offers the full shared country list. The global test setup
 * replaces lib.components with simple stubs, so unmock it here to render the real select.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createMockUser } from '@adopt-dont-shop/lib.dev-tools';

vi.unmock('@adopt-dont-shop/lib.components');

const { ProfileEditForm } = await import('./ProfileEditForm');

const baseUser = createMockUser({
  userId: 'user-1',
  email: 'ada@example.com',
  firstName: 'Ada',
  lastName: 'Lovelace',
});

const countryTrigger = () => screen.getByRole('combobox', { name: /^country/i });

describe('ProfileEditForm country list', () => {
  it('shows a saved country that was not in the old three-country list', () => {
    render(
      <ProfileEditForm user={{ ...baseUser, country: 'FR' }} onSave={vi.fn()} onCancel={vi.fn()} />
    );

    expect(countryTrigger()).toHaveTextContent('France');
  });

  it('still shows the countries that used to be offered', () => {
    const { unmount } = render(
      <ProfileEditForm user={{ ...baseUser, country: 'US' }} onSave={vi.fn()} onCancel={vi.fn()} />
    );
    expect(countryTrigger()).toHaveTextContent('United States');
    unmount();

    render(
      <ProfileEditForm user={{ ...baseUser, country: 'CA' }} onSave={vi.fn()} onCancel={vi.fn()} />
    );
    expect(countryTrigger()).toHaveTextContent('Canada');
  });

  it('defaults to the United Kingdom when no country is saved', () => {
    render(<ProfileEditForm user={baseUser} onSave={vi.fn()} onCancel={vi.fn()} />);

    expect(countryTrigger()).toHaveTextContent('United Kingdom');
  });
});
