import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Link, Route, Routes } from 'react-router';
import { toast } from '@adopt-dont-shop/lib.components';
import { render, screen, fireEvent, waitFor } from '../test-utils';
import { apiService } from '@adopt-dont-shop/lib.api';
import { petManagementService, type Pet } from '@adopt-dont-shop/lib.pets';

/**
 * /pets/:petId deep-links a single pet: the page opens that pet in its
 * detail form, and closing the form returns to /pets.
 */

const { getPetByIdMock, useRescuePlanMock } = vi.hoisted(() => ({
  getPetByIdMock: vi.fn(),
  useRescuePlanMock: vi.fn().mockReturnValue({ petLimitReached: false }),
}));

vi.mock('../hooks/useRescuePlan', () => ({ useRescuePlan: useRescuePlanMock }));

vi.mock('@adopt-dont-shop/lib.pets', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@adopt-dont-shop/lib.pets');
  return {
    ...actual,
    petManagementService: {
      getMyRescuePets: vi.fn().mockResolvedValue({
        pets: [],
        pagination: { totalPages: 1, hasNext: false, hasPrev: false },
      }),
      deletePet: vi.fn().mockResolvedValue(undefined),
      getPetStatistics: vi.fn().mockResolvedValue({
        total: 0,
        available: 0,
        pending: 0,
        adopted: 0,
        foster: 0,
        medicalHold: 0,
        behavioralHold: 0,
        notAvailable: 0,
      }),
    },
  };
});

// The app's configured pet client (it carries the backend base URL).
vi.mock('../services/libraryServices', () => ({
  petService: { getPetById: getPetByIdMock },
}));

// GET /auth/me does not carry the rescue id; it comes from the staff membership.
vi.mock('../services/staffService', () => ({
  staffService: { getMyRescueId: vi.fn().mockResolvedValue('rescue-1') },
}));

vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({ user: { userId: 'staff-1' }, refreshUser: vi.fn() }),
}));

vi.mock('@adopt-dont-shop/lib.api', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@adopt-dont-shop/lib.api');
  return { ...actual, apiService: { get: vi.fn().mockResolvedValue({ data: {} }) } };
});

vi.mock('../components/pets/PetFormModal.tsx', () => ({
  default: ({ pet, onClose }: { pet?: { name: string }; onClose: () => void }) => (
    <div role="dialog" aria-label="Pet form">
      <p>Editing {pet?.name}</p>
      <button onClick={onClose}>Close form</button>
    </div>
  ),
}));

import PetManagement from './PetManagement';

const renderAt = (path: string) => {
  window.history.pushState({}, '', path);
  return render(
    <>
      <Link to="/pets/pet-1">Open Buddy</Link>
      <Routes>
        <Route path="/pets/:petId?" element={<PetManagement />} />
      </Routes>
    </>
  );
};

describe('PetManagement deep link', () => {
  beforeEach(() => {
    getPetByIdMock.mockReset();
    useRescuePlanMock.mockReturnValue({ petLimitReached: false });
    vi.spyOn(toast, 'error').mockImplementation(() => '');
  });

  it('opens the linked pet in its detail form', async () => {
    getPetByIdMock.mockResolvedValue({ pet_id: 'pet-1', name: 'Buddy' });

    renderAt('/pets/pet-1');

    expect(await screen.findByText('Editing Buddy')).toBeInTheDocument();
    expect(getPetByIdMock).toHaveBeenCalledWith('pet-1');
  });

  it('returns to the pet list when the form is closed', async () => {
    getPetByIdMock.mockResolvedValue({ pet_id: 'pet-1', name: 'Buddy' });

    renderAt('/pets/pet-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Close form' }));

    await waitFor(() => expect(window.location.pathname).toBe('/pets'));
    expect(screen.queryByRole('dialog', { name: 'Pet form' })).not.toBeInTheDocument();
  });

  it('returns to the list with an explanation when the linked pet cannot be found', async () => {
    getPetByIdMock.mockRejectedValue(new Error('pet not found'));

    renderAt('/pets/pet-gone');

    await waitFor(() => expect(window.location.pathname).toBe('/pets'));
    expect(toast.error).toHaveBeenCalledWith('That pet could not be found');
    expect(screen.queryByRole('dialog', { name: 'Pet form' })).not.toBeInTheDocument();
  });

  it('loads the pet afresh each time its link is opened, never from a stale cache', async () => {
    getPetByIdMock.mockResolvedValueOnce({ pet_id: 'pet-1', name: 'Buddy' });
    getPetByIdMock.mockResolvedValueOnce({ pet_id: 'pet-1', name: 'Buddy (renamed)' });

    renderAt('/pets/pet-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Close form' }));
    await waitFor(() => expect(window.location.pathname).toBe('/pets'));

    fireEvent.click(screen.getByRole('link', { name: 'Open Buddy' }));

    expect(await screen.findByText('Editing Buddy (renamed)')).toBeInTheDocument();
    expect(getPetByIdMock).toHaveBeenCalledTimes(2);
  });

  it('opens no pet form on the plain list', async () => {
    renderAt('/pets');

    await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog', { name: 'Pet form' })).not.toBeInTheDocument();
    expect(getPetByIdMock).not.toHaveBeenCalled();
  });

  it('enables CSV import once the rescue id is known from the staff membership', async () => {
    renderAt('/pets');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Import CSV' })).toBeEnabled());
  });

  it('warns that the plan has no room for more pets and points to the plans', async () => {
    useRescuePlanMock.mockReturnValue({ petLimitReached: true });

    renderAt('/pets');

    expect(await screen.findByText(/cannot add or re-list pets until you upgrade/i)).toBeVisible();
    expect(screen.getByRole('link', { name: 'View plans' })).toHaveAttribute('href', '/plan');
  });

  it('shows no plan warning while the rescue has room for more pets', async () => {
    renderAt('/pets');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Import CSV' })).toBeEnabled());
    expect(screen.queryByRole('link', { name: 'View plans' })).not.toBeInTheDocument();
  });

  it('shows the rescue pet counts per status, including foster and holds', async () => {
    vi.mocked(petManagementService.getPetStatistics).mockResolvedValueOnce({
      total: 64,
      available: 40,
      pending: 4,
      adopted: 10,
      foster: 3,
      medicalHold: 2,
      behavioralHold: 1,
      notAvailable: 4,
    } as Awaited<ReturnType<typeof petManagementService.getPetStatistics>>);

    renderAt('/pets');

    const group = await screen.findByRole('group', { name: 'Filter pets by status' });
    await waitFor(() => expect(group).toHaveTextContent(/Foster\s*3/));
    expect(group).toHaveTextContent(/Medical Hold\s*2/);
    expect(group).toHaveTextContent(/Behavioural Hold\s*1/);
    expect(group).toHaveTextContent(/Not Available\s*4/);
    expect(petManagementService.getPetStatistics).toHaveBeenCalledWith('rescue-1');
    expect(screen.getByText('Total Pets')).toBeInTheDocument();
    expect(screen.getAllByText('64').length).toBeGreaterThan(0);
  });

  it('says how many pets match the filters', async () => {
    vi.mocked(petManagementService.getMyRescuePets).mockResolvedValueOnce({
      pets: [],
      pagination: { page: 1, limit: 12, total: 64, totalPages: 6, hasNext: true, hasPrev: false },
    });

    renderAt('/pets');

    expect(await screen.findByText('64 pets found')).toBeInTheDocument();
  });

  it('offers a retry when the pet list fails to load', async () => {
    vi.mocked(petManagementService.getMyRescuePets).mockRejectedValueOnce(new Error('boom'));

    renderAt('/pets');

    expect(await screen.findByText('boom')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(screen.queryByText('boom')).not.toBeInTheDocument());
  });
});

describe('PetManagement delete', () => {
  it('deletes the pet with the given reason and shows no error once the delete succeeds', async () => {
    vi.mocked(petManagementService.getMyRescuePets).mockResolvedValue({
      // PetCard reads only these fields; the full Pet type has dozens more
      // that the delete path never touches.
      pets: [
        {
          pet_id: 'pet-1',
          name: 'Buddy',
          type: 'dog',
          status: 'available',
          size: 'medium',
          adoption_fee: 0,
          images: [],
        } as unknown as Pet,
      ],
      pagination: { page: 1, limit: 12, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });

    renderAt('/pets');
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    fireEvent.change(screen.getByLabelText(/reason for deletion/i), {
      target: { value: 'Duplicate listing' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete Pet' }));

    await waitFor(() =>
      expect(petManagementService.deletePet).toHaveBeenCalledWith('pet-1', 'Duplicate listing')
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: /delete pet: buddy/i })).not.toBeInTheDocument()
    );
    expect(screen.queryByText(/failed to delete pet/i)).not.toBeInTheDocument();
  });
});

describe('PetManagement search placement', () => {
  const originalMatchMedia = window.matchMedia;

  const pretendToBeAPhone = () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as typeof window.matchMedia;
  };

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  const comesBefore = (earlier: HTMLElement, later: HTMLElement) =>
    Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

  const findParts = async () => {
    const search = await screen.findByLabelText('Search');
    const total = await screen.findByText('Total Pets');
    const chips = await screen.findByRole('group', { name: 'Filter pets by status' });
    return { search, total, chips };
  };

  it('puts the search box before the pet counts and status chips on a phone', async () => {
    pretendToBeAPhone();
    renderAt('/pets');

    const { search, total, chips } = await findParts();

    expect(comesBefore(search, total)).toBe(true);
    expect(comesBefore(search, chips)).toBe(true);
  });

  it('shows how many pets were found right under the search box on a phone', async () => {
    pretendToBeAPhone();
    vi.mocked(petManagementService.getMyRescuePets).mockResolvedValueOnce({
      pets: [],
      pagination: { page: 1, limit: 12, total: 64, totalPages: 6, hasNext: true, hasPrev: false },
    });
    renderAt('/pets');

    const { search, total } = await findParts();
    const found = await screen.findByText('64 pets found');

    expect(comesBefore(search, found)).toBe(true);
    expect(comesBefore(found, total)).toBe(true);
  });

  it('keeps the pet counts and status chips above the search box on a wide screen', async () => {
    renderAt('/pets');

    const { search, total, chips } = await findParts();

    expect(comesBefore(total, search)).toBe(true);
    expect(comesBefore(chips, search)).toBe(true);
  });
});

describe('PetManagement header actions', () => {
  const originalMatchMedia = window.matchMedia;

  const pretendToBeAPhone = () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as typeof window.matchMedia;
  };

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('keeps Add New Pet as the only top-level action on a phone and tucks Import CSV into a More actions menu', async () => {
    pretendToBeAPhone();
    renderAt('/pets');

    expect(await screen.findByRole('button', { name: 'Add New Pet' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import CSV' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));

    expect(await screen.findByRole('menuitem', { name: 'Import CSV' })).toBeInTheDocument();
  });

  it('opens the CSV import from the More actions menu on a phone', async () => {
    pretendToBeAPhone();
    renderAt('/pets');

    fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    const importItem = await screen.findByRole('menuitem', { name: 'Import CSV' });
    await waitFor(() => expect(importItem).toBeEnabled());
    fireEvent.click(importItem);

    expect(await screen.findByText('Import pets from CSV')).toBeInTheDocument();
  });

  it('shows Import CSV beside Add New Pet on a wide screen', async () => {
    renderAt('/pets');

    expect(await screen.findByRole('button', { name: 'Import CSV' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add New Pet' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
  });
});

describe('PetManagement selecting pets for bulk actions', () => {
  const originalMatchMedia = window.matchMedia;

  const pretendToBeAPhone = () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as typeof window.matchMedia;
  };

  const listOnePet = () =>
    vi.mocked(petManagementService.getMyRescuePets).mockResolvedValue({
      pets: [
        {
          pet_id: 'pet-1',
          name: 'Buddy',
          type: 'dog',
          status: 'available',
          size: 'medium',
          adoption_fee: 0,
          images: [],
        } as unknown as Pet,
      ],
      pagination: { page: 1, limit: 12, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });

  const selectBox = () => screen.queryByRole('checkbox', { name: /select buddy for bulk action/i });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('shows no selection checkboxes on the pet cards on a phone until selecting is turned on', async () => {
    pretendToBeAPhone();
    listOnePet();
    renderAt('/pets');

    expect(await screen.findByText('Buddy')).toBeInTheDocument();
    expect(selectBox()).not.toBeInTheDocument();
  });

  it('turns selecting on from the More actions menu, and picking a pet shows the bulk actions', async () => {
    pretendToBeAPhone();
    listOnePet();
    renderAt('/pets');

    fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Select pets' }));

    fireEvent.click(await screen.findByRole('checkbox', { name: /select buddy for bulk action/i }));

    expect(await screen.findByRole('region', { name: 'Bulk pet actions' })).toBeInTheDocument();
  });

  it('turns selecting off again from the menu, hiding the checkboxes and dropping the picks', async () => {
    pretendToBeAPhone();
    listOnePet();
    renderAt('/pets');

    fireEvent.click(await screen.findByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Select pets' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /select buddy for bulk action/i }));

    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Done selecting' }));

    await waitFor(() => expect(selectBox()).not.toBeInTheDocument());
    expect(screen.queryByRole('region', { name: 'Bulk pet actions' })).not.toBeInTheDocument();
  });

  it('keeps the selection checkboxes on every pet card on a wide screen, with no menu step', async () => {
    listOnePet();
    renderAt('/pets');

    expect(await screen.findByText('Buddy')).toBeInTheDocument();
    expect(selectBox()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument();
  });
});
