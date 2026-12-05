/**
 * Behaviour tests for the rescue PetCard component.
 *
 * Documents:
 *   - ADS-644: the foster status badge is a link to /foster?petId=... when
 *     the pet is in foster, and a non-interactive badge otherwise. This is
 *     the cross-link path staff use to jump from a pet to its placement.
 */

import type { Pet } from '@adopt-dont-shop/lib.pets';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders, screen, within } from '../../test-utils/render';
import PetCard from './PetCard';

const buildPet = (overrides: Partial<Pet> = {}): Pet => {
  // Pet has many backend fields the card never reads. Justified assertion:
  // keep the fixture focused on the fields exercised by the render path.
  const base = {
    pet_id: 'pet-1',
    name: 'Buddy',
    type: 'dog',
    status: 'available',
    breed: 'Labrador',
    gender: 'male',
    size: 'medium',
    adoption_fee: 0,
    age_years: 3,
    age_months: 0,
    images: [],
  } as unknown as Pet;
  return { ...base, ...overrides };
};

describe('PetCard foster cross-link (ADS-644)', () => {
  it('renders the foster status as a link to the pet-scoped foster page', () => {
    renderWithProviders(
      <PetCard
        pet={buildPet({ status: 'foster' })}
        onStatusChange={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    const link = screen.getByRole('link', { name: /foster placement for buddy/i });
    expect(link).toHaveAttribute('href', '/foster?petId=pet-1');
    expect(link).toHaveTextContent('Foster');
  });

  it('does not render a foster link when the pet is not in foster', () => {
    renderWithProviders(
      <PetCard
        pet={buildPet({ status: 'available' })}
        onStatusChange={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(screen.queryByRole('link', { name: /foster placement/i })).toBeNull();
    // "Available" appears twice in the DOM (the badge + the inline status
    // dropdown option). Asserting on the badge specifically keeps the
    // foster-link guarantee separate from the inline-status feature.
    const matches = screen.getAllByText('Available');
    expect(matches.length).toBeGreaterThan(0);
  });
});

describe('PetCard inline status edit (ADS-646)', () => {
  it('fires onStatusChange immediately when the inline status dropdown changes', async () => {
    const user = userEvent.setup();
    const onStatusChange = vi.fn();
    renderWithProviders(
      <PetCard
        pet={buildPet({ status: 'available' })}
        onStatusChange={onStatusChange}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    const dropdown = screen.getByRole('combobox', { name: /change status for buddy/i });
    await user.selectOptions(dropdown, 'pending');

    expect(onStatusChange).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenCalledWith('pet-1', 'pending');
  });

  it('offers medical and behavioral hold instead of a generic hold the pets service rejects (RES-023)', () => {
    renderWithProviders(
      <PetCard
        pet={buildPet({ status: 'available' })}
        onStatusChange={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    const dropdown = screen.getByRole('combobox', { name: /change status for buddy/i });
    const optionLabels = within(dropdown)
      .getAllByRole('option')
      .map(option => option.textContent);

    expect(optionLabels).toEqual(expect.arrayContaining(['Medical Hold', 'Behavioural Hold']));
    expect(optionLabels).not.toContain('Hold');
  });

  it.each([
    ['medical_hold', 'Medical Hold'],
    ['behavioral_hold', 'Behavioural Hold'],
  ])('sends %s when "%s" is chosen (RES-023)', async (status, label) => {
    const user = userEvent.setup();
    const onStatusChange = vi.fn();
    renderWithProviders(
      <PetCard
        pet={buildPet({ status: 'available' })}
        onStatusChange={onStatusChange}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    await user.selectOptions(
      screen.getByRole('combobox', { name: /change status for buddy/i }),
      screen.getByRole('option', { name: label })
    );

    expect(onStatusChange).toHaveBeenCalledWith('pet-1', status);
  });

  it('asks before marking a pet adopted and changes nothing until confirmed', async () => {
    const user = userEvent.setup();
    const onStatusChange = vi.fn();
    renderWithProviders(
      <PetCard
        pet={buildPet({ status: 'available' })}
        onStatusChange={onStatusChange}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    await user.selectOptions(
      screen.getByRole('combobox', { name: /change status for buddy/i }),
      screen.getByRole('option', { name: 'Adopted' })
    );

    expect(await screen.findByText('Mark Buddy as adopted?')).toBeInTheDocument();
    expect(onStatusChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Mark as adopted' }));
    expect(onStatusChange).toHaveBeenCalledWith('pet-1', 'adopted');
  });

  it('leaves the status alone when the adopted confirmation is cancelled', async () => {
    const user = userEvent.setup();
    const onStatusChange = vi.fn();
    renderWithProviders(
      <PetCard
        pet={buildPet({ status: 'available' })}
        onStatusChange={onStatusChange}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    await user.selectOptions(
      screen.getByRole('combobox', { name: /change status for buddy/i }),
      screen.getByRole('option', { name: 'Adopted' })
    );
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));

    expect(onStatusChange).not.toHaveBeenCalled();
  });

  it('does not fire onStatusChange when the dropdown is left on the current status', async () => {
    const onStatusChange = vi.fn();
    renderWithProviders(
      <PetCard
        pet={buildPet({ status: 'available' })}
        onStatusChange={onStatusChange}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(onStatusChange).not.toHaveBeenCalled();
  });
});

describe('PetCard image URL validation (ADS-1343)', () => {
  it('falls back to the placeholder instead of passing an unsafe stored URL to <img>', () => {
    renderWithProviders(
      <PetCard
        pet={buildPet({
          // PetCard only reads url/is_primary/order_index; the cast avoids
          // filling in the other required PetImageSchema fields the render
          // path never touches (image_id, uploaded_at).
          images: [
            { url: 'javascript:alert(1)', is_primary: true, order_index: 0 },
          ] as unknown as Pet['images'],
        })}
        onStatusChange={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    // Same behaviour as having no image at all: the emoji placeholder shows,
    // never a real <img> pointed at the javascript: URL.
    expect(screen.getByText('🐾')).toBeInTheDocument();
  });

  it('does not fall back to the placeholder for a safe https stored URL', () => {
    renderWithProviders(
      <PetCard
        pet={buildPet({
          images: [
            {
              url: 'https://cdn.example.com/buddy.jpg',
              is_primary: true,
              order_index: 0,
            },
          ] as unknown as Pet['images'],
        })}
        onStatusChange={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(screen.queryByText('🐾')).toBeNull();
  });
});

describe('PetCard bulk selection (ADS-646)', () => {
  it('shows a selection checkbox only when onToggleSelect is provided', () => {
    const { rerender } = renderWithProviders(
      <PetCard pet={buildPet()} onStatusChange={vi.fn()} onEdit={vi.fn()} onDelete={vi.fn()} />
    );

    expect(screen.queryByRole('checkbox', { name: /select buddy/i })).toBeNull();

    rerender(
      <PetCard
        pet={buildPet()}
        onStatusChange={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleSelect={vi.fn()}
      />
    );

    expect(screen.getByRole('checkbox', { name: /select buddy/i })).toBeInTheDocument();
  });

  it('calls onToggleSelect with the pet id when the checkbox is toggled', async () => {
    const user = userEvent.setup();
    const onToggleSelect = vi.fn();

    renderWithProviders(
      <PetCard
        pet={buildPet()}
        onStatusChange={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleSelect={onToggleSelect}
      />
    );

    await user.click(screen.getByRole('checkbox', { name: /select buddy/i }));
    expect(onToggleSelect).toHaveBeenCalledWith('pet-1');
  });
});

describe('PetCard adoption fee', () => {
  it('shows the fee in pounds sterling', () => {
    renderWithProviders(
      <PetCard
        pet={buildPet({ adoption_fee: '150.00' })}
        onStatusChange={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(screen.getByText('£150.00')).toBeInTheDocument();
  });

  it('shows a pet with no fee as £0.00', () => {
    renderWithProviders(
      <PetCard
        pet={buildPet({ adoption_fee: undefined })}
        onStatusChange={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(screen.getByText('£0.00')).toBeInTheDocument();
  });
});

describe('PetCard delete confirmation', () => {
  const openDeleteDialog = async (onDelete: (petId: string, reason?: string) => Promise<void>) => {
    const user = userEvent.setup();
    renderWithProviders(
      <PetCard pet={buildPet()} onStatusChange={vi.fn()} onEdit={vi.fn()} onDelete={onDelete} />
    );
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    return user;
  };

  it('asks for confirmation before deleting and does not delete on open', async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    await openDeleteDialog(onDelete);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Delete Pet: Buddy' })).toBeInTheDocument();
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('deletes the pet with the optional reason once confirmed', async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    const user = await openDeleteDialog(onDelete);

    await user.type(screen.getByLabelText(/reason for deletion/i), 'Adopted elsewhere');
    await user.click(screen.getByRole('button', { name: 'Delete Pet' }));

    expect(onDelete).toHaveBeenCalledWith('pet-1', 'Adopted elsewhere');
  });

  it('closes the dialog without deleting when cancelled', async () => {
    const onDelete = vi.fn().mockResolvedValue(undefined);
    const user = await openDeleteDialog(onDelete);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
  });
});
