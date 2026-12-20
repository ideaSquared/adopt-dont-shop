import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from '@adopt-dont-shop/lib.components';
import FosterCoordination from './FosterCoordination';
import { fosterService } from '../services/fosterService';
import { petService } from '../services/libraryServices';
import { staffService } from '../services/staffService';
import { recruitmentService } from '../services/recruitmentService';
import { fosterRequestService } from '../services/fosterRequestService';

const renderAt = (initialEntry: string) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[initialEntry]}>
        <FosterCoordination />
      </MemoryRouter>
    </QueryClientProvider>
  );

vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useAuth: () => ({
    // GET /auth/me does not carry the rescue id, so the page must not rely on it.
    user: { userId: 'user-1' },
  }),
}));

vi.mock('../services/fosterService', () => ({
  fosterService: {
    list: vi.fn(),
    create: vi.fn(),
    end: vi.fn(),
  },
}));

vi.mock('../services/recruitmentService', () => ({
  recruitmentService: {
    list: vi.fn().mockResolvedValue([]),
    decide: vi.fn(),
  },
}));

vi.mock('../services/fosterRequestService', () => ({
  fosterRequestService: {
    list: vi.fn().mockResolvedValue([]),
    send: vi.fn(),
    close: vi.fn(),
    countMatches: vi.fn(),
  },
}));

vi.mock('../services/libraryServices', () => ({
  petService: {
    getPetsByRescue: vi.fn(),
  },
}));

vi.mock('../services/staffService', () => ({
  staffService: {
    getRescueStaff: vi.fn(),
    getMyRescueId: vi.fn(),
  },
}));

// Radix Select (behind SelectInput) needs these jsdom gaps filled.
Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', { value: vi.fn() });
Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { value: vi.fn() });
Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn() });
Element.prototype.scrollIntoView = vi.fn();
// Must be a regular function: Radix calls it with `new`.
globalThis.ResizeObserver = vi.fn().mockImplementation(function () {
  return { observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() };
});

const openNewPlacement = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'New foster placement' }));
  return screen.getByRole('dialog');
};

const openPicker = async (
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  name: string
) => {
  await user.click(within(dialog).getByRole('combobox', { name }));
  return screen.findByRole('listbox');
};

const confirmSpy = vi.fn();

vi.mock('@adopt-dont-shop/lib.components', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@adopt-dont-shop/lib.components');
  return {
    ...actual,
    Modal: ({
      isOpen,
      title,
      children,
    }: {
      isOpen: boolean;
      title?: string;
      children: React.ReactNode;
    }) =>
      isOpen
        ? React.createElement(
            'div',
            { role: 'dialog' },
            title ? React.createElement('h2', null, title) : null,
            children
          )
        : null,
    ConfirmDialog: () => null,
    useConfirm: () => ({
      isOpen: false,
      confirm: confirmSpy,
      confirmProps: { isOpen: false, onClose: () => {}, onConfirm: () => {}, message: '' },
    }),
  };
});

const mockedFoster = fosterService as unknown as {
  list: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
};
const mockedPet = petService as unknown as {
  getPetsByRescue: ReturnType<typeof vi.fn>;
};
const mockedStaff = staffService as unknown as {
  getRescueStaff: ReturnType<typeof vi.fn>;
  getMyRescueId: ReturnType<typeof vi.fn>;
};

describe('FosterCoordination', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(toast, 'success').mockImplementation(() => '');
    confirmSpy.mockResolvedValue(true);
    mockedFoster.list.mockResolvedValue([]);
    mockedFoster.create.mockResolvedValue({ placementId: 'pl-1' });
    mockedFoster.end.mockResolvedValue({ placementId: 'pl-1' });
    mockedPet.getPetsByRescue.mockResolvedValue({
      data: [
        { pet_id: 'pet-1', name: 'Buddy', breed: 'Labrador' },
        { pet_id: 'pet-2', name: 'Whiskers', breed: 'Tabby' },
      ],
      pagination: { page: 1, limit: 20, total: 2, totalPages: 1, hasNext: false, hasPrev: false },
    });
    mockedStaff.getMyRescueId.mockResolvedValue('rescue-1');
    mockedStaff.getRescueStaff.mockResolvedValue([
      {
        id: 's-1',
        userId: 'staff-1',
        rescueId: 'rescue-1',
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'ada@example.org',
        title: 'Foster Lead',
        isVerified: true,
        addedAt: '2024-01-01',
      },
    ]);
  });

  it("opens the applications tab on the staff member's rescue (#1922)", async () => {
    const user = userEvent.setup();
    renderAt('/foster');

    expect(screen.getByRole('tab', { name: 'Placements' })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await user.click(screen.getByRole('tab', { name: 'Applications' }));

    expect(
      await screen.findByRole('heading', { name: 'Foster and volunteer applications' })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(recruitmentService.list).toHaveBeenCalledWith('rescue-1', { status: 'submitted' })
    );
  });

  it('finds a foster for a pet: previews the match count, sends, then shows the requests (#1926)', async () => {
    const user = userEvent.setup();
    mockedPet.getPetsByRescue.mockResolvedValue({
      data: [{ pet_id: 'pet-1', name: 'Buddy', breed: 'Labrador', type: 'dog', size: 'medium' }],
      pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasNext: false, hasPrev: false },
    });
    vi.mocked(fosterRequestService.countMatches).mockResolvedValue(3);
    vi.mocked(fosterRequestService.send).mockResolvedValue({
      requestId: 'req-1',
      rescueId: 'rescue-1',
      petId: 'pet-1',
      message: 'Can you help?',
      species: 'dog',
      size: 'medium',
      neededBy: '2099-01-01',
      status: 'open',
      createdBy: 'user-1',
      createdAt: '2026-12-20T09:00:00.000Z',
      recipientCount: 3,
      responses: [],
    });
    renderAt('/foster');

    await user.click(screen.getByRole('button', { name: 'Find a foster' }));
    const dialog = screen.getByRole('dialog');
    const petList = await openPicker(user, dialog, 'Pet');
    await user.click(await within(petList).findByRole('option', { name: /Buddy/ }));
    expect(await within(dialog).findByText(/3 fosters match this pet/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Message to fosters/), 'Can you help?');
    await user.click(within(dialog).getByRole('button', { name: 'Send request' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Request sent to 3 fosters'));
    expect(fosterRequestService.send).toHaveBeenCalledWith(
      expect.objectContaining({ rescueId: 'rescue-1', petId: 'pet-1', message: 'Can you help?' })
    );
    expect(screen.getByRole('tab', { name: 'Requests' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(fosterRequestService.list).toHaveBeenCalledWith('rescue-1', 'open'));
  });

  it('renders pet and staff pickers populated from the rescue services', async () => {
    const user = userEvent.setup();
    renderAt('/foster');
    const dialog = await openNewPlacement(user);

    const petList = await openPicker(user, dialog, 'Pet');
    expect(await within(petList).findByRole('option', { name: /Buddy/ })).toBeInTheDocument();
    expect(within(petList).getByRole('option', { name: /Whiskers/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    const staffList = await openPicker(user, dialog, 'Foster carer');
    expect(within(staffList).getByRole('option', { name: /Ada Lovelace/ })).toBeInTheDocument();
  });

  it('shows an error with a retry in the picker when the pets fetch fails, distinct from loading', async () => {
    const user = userEvent.setup();
    mockedPet.getPetsByRescue.mockRejectedValueOnce(new Error('pets down'));
    renderAt('/foster');
    const dialog = await openNewPlacement(user);

    expect(await within(dialog).findByText('Unable to load pets')).toBeInTheDocument();
    const petPicker = within(dialog).getByRole('combobox', { name: 'Pet' });
    expect(petPicker).toHaveTextContent('Failed to load pets');
    expect(petPicker).not.toHaveTextContent('Loading pets...');

    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));

    const petList = await openPicker(user, dialog, 'Pet');
    expect(await within(petList).findByRole('option', { name: /Buddy/ })).toBeInTheDocument();
    expect(within(dialog).queryByText('Unable to load pets')).not.toBeInTheDocument();
  });

  it('tells the user on the page that pet names could not be loaded, and retry works', async () => {
    mockedPet.getPetsByRescue.mockRejectedValueOnce(new Error('pets down'));
    renderAt('/foster');

    expect(await screen.findByText('Unable to load pets')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => {
      expect(screen.queryByText('Unable to load pets')).not.toBeInTheDocument();
    });
  });

  it('shows "No pets" rather than loading or an error when the rescue has none', async () => {
    const user = userEvent.setup();
    mockedPet.getPetsByRescue.mockResolvedValue({
      data: [],
      pagination: { page: 1, limit: 20, total: 0, totalPages: 1, hasNext: false, hasPrev: false },
    });
    renderAt('/foster');
    const dialog = await openNewPlacement(user);

    await waitFor(() => {
      expect(within(dialog).getByRole('combobox', { name: 'Pet' })).toHaveTextContent(
        'No pets in your rescue'
      );
    });
    expect(screen.queryByText('Unable to load pets')).not.toBeInTheDocument();
  });

  it('loads every page of pets, beyond 200', async () => {
    const totalPages = 13;
    mockedPet.getPetsByRescue.mockImplementation(async (_rescueId: string, page: number) => ({
      data: [{ pet_id: `pet-p${page}`, name: `Pet page ${page}`, breed: 'Mixed' }],
      pagination: {
        page,
        limit: 20,
        total: totalPages * 20,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1,
      },
    }));
    const user = userEvent.setup();
    renderAt('/foster');
    const dialog = await openNewPlacement(user);

    await waitFor(() => {
      expect(mockedPet.getPetsByRescue).toHaveBeenCalledTimes(totalPages);
    });
    const petList = await openPicker(user, dialog, 'Pet');
    expect(await within(petList).findByRole('option', { name: /Pet page 13/ })).toBeInTheDocument();
    expect(within(petList).getByRole('option', { name: /Pet page 1 \(/ })).toBeInTheDocument();
    expect(mockedPet.getPetsByRescue).toHaveBeenCalledTimes(totalPages);
    // 100 per page, the gateway's maximum, so each request carries five times as many pets.
    expect(mockedPet.getPetsByRescue).toHaveBeenCalledWith('rescue-1', 1, 100);
  });

  it('looks pets up under the rescue from the staff membership and names them in the list', async () => {
    mockedFoster.list.mockResolvedValueOnce([
      {
        placementId: 'pl-1',
        petId: 'pet-1',
        fosterUserId: 'staff-1',
        rescueId: 'rescue-1',
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        notes: null,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ]);

    renderAt('/foster');

    expect(await screen.findByText('Buddy (Labrador)')).toBeInTheDocument();
    expect(mockedPet.getPetsByRescue).toHaveBeenCalledWith('rescue-1', 1, 100);
  });

  it('shows the foster email on its own line, labelled for the phone card layout', async () => {
    mockedFoster.list.mockResolvedValueOnce([
      {
        placementId: 'pl-1',
        petId: 'pet-1',
        fosterUserId: 'staff-1',
        rescueId: 'rescue-1',
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        notes: null,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ]);

    renderAt('/foster');

    const cell = (await screen.findByText(/^Ada\b/)).closest('td');
    expect(cell).toHaveAttribute('data-label', 'Foster carer');
    expect(cell?.querySelector('span')?.textContent).toContain('@');
  });

  it('creates a placement using the picker-selected pet and foster user', async () => {
    const user = userEvent.setup();
    renderAt('/foster');
    const dialog = await openNewPlacement(user);

    const petList = await openPicker(user, dialog, 'Pet');
    await user.click(await within(petList).findByRole('option', { name: /Buddy/ }));
    const staffList = await openPicker(user, dialog, 'Foster carer');
    await user.click(await within(staffList).findByRole('option', { name: /Ada Lovelace/ }));
    fireEvent.change(dialog.querySelector('input[type="date"]')!, {
      target: { value: '2026-05-20' },
    });

    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await waitFor(() => {
      expect(mockedFoster.create).toHaveBeenCalledWith(
        expect.objectContaining({
          petId: 'pet-1',
          fosterUserId: 'staff-1',
          rescueId: 'rescue-1',
        })
      );
      expect(toast.success).toHaveBeenCalledWith('Foster placement created');
    });
  });

  it('requires confirmation before ending a placement', async () => {
    mockedFoster.list.mockResolvedValueOnce([
      {
        placementId: 'pl-1',
        petId: 'pet-1',
        fosterUserId: 'staff-1',
        rescueId: 'rescue-1',
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        notes: null,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ]);

    renderAt('/foster');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'End placement' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'End placement' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalledWith(
        expect.objectContaining({ variant: 'danger', title: 'End foster placement?' })
      );
    });
    await waitFor(() => {
      expect(mockedFoster.end).toHaveBeenCalledWith(
        'pl-1',
        expect.objectContaining({ outcome: 'return_to_rescue' })
      );
      expect(toast.success).toHaveBeenCalledWith('Foster placement ended');
    });
  });

  // ADS-644: cross-links + deep linking to a single pet's placement.
  describe('cross-links (ADS-644)', () => {
    const placement = {
      placementId: 'pl-1',
      petId: 'pet-1',
      fosterUserId: 'staff-1',
      rescueId: 'rescue-1',
      startDate: '2026-01-01',
      endDate: null,
      status: 'active' as const,
      notes: null,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    };

    it('renders View pet and Applications links pointing at the placement pet', async () => {
      mockedFoster.list.mockResolvedValueOnce([placement]);

      renderAt('/foster');

      const petLink = await screen.findByRole('link', { name: 'View pet' });
      const appsLink = screen.getByRole('link', { name: 'Applications' });
      expect(petLink).toHaveAttribute('href', '/pets/pet-1');
      expect(appsLink).toHaveAttribute('href', '/applications?petId=pet-1');
    });

    it('scopes the visible placements to the petId from the URL', async () => {
      mockedFoster.list.mockResolvedValueOnce([
        placement,
        { ...placement, placementId: 'pl-2', petId: 'pet-other' },
      ]);

      renderAt('/foster?petId=pet-1');

      await waitFor(() => {
        expect(screen.getAllByRole('link', { name: 'View pet' })).toHaveLength(1);
      });
      const links = screen.getAllByRole('link', { name: 'View pet' });
      expect(links[0]).toHaveAttribute('href', '/pets/pet-1');
    });
  });

  it('does not call fosterService.end when confirmation is dismissed', async () => {
    confirmSpy.mockResolvedValueOnce(false);
    mockedFoster.list.mockResolvedValueOnce([
      {
        placementId: 'pl-1',
        petId: 'pet-1',
        fosterUserId: 'staff-1',
        rescueId: 'rescue-1',
        startDate: '2026-01-01',
        endDate: null,
        status: 'active',
        notes: null,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ]);

    renderAt('/foster');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'End placement' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'End placement' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => {
      expect(confirmSpy).toHaveBeenCalled();
    });
    expect(mockedFoster.end).not.toHaveBeenCalled();
  });
});
