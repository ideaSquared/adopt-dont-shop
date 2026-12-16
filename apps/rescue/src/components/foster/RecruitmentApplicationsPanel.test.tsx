import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderWithProviders, screen, waitFor, within } from '../../test-utils/render';
import userEvent from '@testing-library/user-event';
import { toast } from '@adopt-dont-shop/lib.components';
import RecruitmentApplicationsPanel from './RecruitmentApplicationsPanel';
import { recruitmentService, type RecruitmentApplication } from '../../services/recruitmentService';

vi.mock('../../services/recruitmentService', () => ({
  recruitmentService: { list: vi.fn(), decide: vi.fn() },
}));

const confirmSpy = vi.fn();
vi.mock('@adopt-dont-shop/lib.components', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@adopt-dont-shop/lib.components');
  return {
    ...actual,
    ConfirmDialog: () => null,
    useConfirm: () => ({
      confirm: confirmSpy,
      confirmProps: { isOpen: false, onClose: () => {}, onConfirm: () => {}, message: '' },
    }),
  };
});

// Radix Select (behind SelectInput) needs these jsdom gaps filled.
Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', { value: vi.fn() });
Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { value: vi.fn() });
Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn() });
Element.prototype.scrollIntoView = vi.fn();

const mocked = vi.mocked(recruitmentService);

const fosterApplication: RecruitmentApplication = {
  applicationId: 'app-1',
  rescueId: 'rescue-1',
  userId: 'user-1',
  kind: 'foster',
  status: 'submitted',
  answers: {
    reason: 'We have a quiet house and time at home.',
    experience: 'Fostered cats for two years.',
    hasOtherPets: true,
    hasChildren: false,
    speciesComfort: ['cat', 'rabbit'],
    availability: 'Weekdays from March',
  },
  createdAt: '2026-12-01T10:00:00.000Z',
};

const volunteerApplication: RecruitmentApplication = {
  ...fosterApplication,
  applicationId: 'app-2',
  userId: 'user-2',
  kind: 'volunteer',
  answers: { ...fosterApplication.answers, reason: 'I want to walk dogs.' },
};

describe('RecruitmentApplicationsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(toast, 'success').mockImplementation(() => '');
    confirmSpy.mockResolvedValue(true);
    mocked.list.mockResolvedValue([fosterApplication, volunteerApplication]);
    mocked.decide.mockResolvedValue({ ...fosterApplication, status: 'approved' });
  });

  it("lists the rescue's submitted applications with their answers", async () => {
    renderWithProviders(<RecruitmentApplicationsPanel rescueId="rescue-1" />);

    const foster = await screen.findByRole('article', { name: /foster application/i });
    expect(within(foster).getByText('We have a quiet house and time at home.')).toBeInTheDocument();
    expect(within(foster).getByText('Fostered cats for two years.')).toBeInTheDocument();
    expect(within(foster).getByText('Weekdays from March')).toBeInTheDocument();
    expect(within(foster).getByText('Cat, Rabbit')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: /volunteer application/i })).toBeInTheDocument();
    // Only this rescue's applications, waiting for a decision, by default.
    expect(mocked.list).toHaveBeenCalledWith('rescue-1', { status: 'submitted' });
  });

  it('filters by kind', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RecruitmentApplicationsPanel rescueId="rescue-1" />);
    await screen.findByRole('article', { name: /foster application/i });

    await user.click(screen.getByRole('combobox', { name: 'Type' }));
    await user.click(await screen.findByRole('option', { name: 'Volunteer' }));

    await waitFor(() =>
      expect(mocked.list).toHaveBeenLastCalledWith('rescue-1', {
        kind: 'volunteer',
        status: 'submitted',
      })
    );
  });

  it('approves a foster, says a foster profile was created and refreshes the list', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RecruitmentApplicationsPanel rescueId="rescue-1" />);
    const foster = await screen.findByRole('article', { name: /foster application/i });
    mocked.list.mockResolvedValue([volunteerApplication]);

    await user.click(within(foster).getByRole('button', { name: 'Approve' }));

    expect(mocked.decide).toHaveBeenCalledWith('app-1', 'approved');
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Foster approved. Their foster profile has been created and they have been told.'
      )
    );
    await waitFor(() =>
      expect(screen.queryByRole('article', { name: /foster application/i })).toBeNull()
    );
  });

  it('declines only after confirmation', async () => {
    const user = userEvent.setup();
    renderWithProviders(<RecruitmentApplicationsPanel rescueId="rescue-1" />);
    const volunteer = await screen.findByRole('article', { name: /volunteer application/i });
    mocked.decide.mockResolvedValue({ ...volunteerApplication, status: 'declined' });

    await user.click(within(volunteer).getByRole('button', { name: 'Decline' }));

    expect(confirmSpy).toHaveBeenCalled();
    expect(mocked.decide).toHaveBeenCalledWith('app-2', 'declined');
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Application declined. The applicant has been told.'
      )
    );
  });

  it('does not decline when the confirmation is dismissed', async () => {
    confirmSpy.mockResolvedValue(false);
    const user = userEvent.setup();
    renderWithProviders(<RecruitmentApplicationsPanel rescueId="rescue-1" />);
    const volunteer = await screen.findByRole('article', { name: /volunteer application/i });

    await user.click(within(volunteer).getByRole('button', { name: 'Decline' }));

    expect(mocked.decide).not.toHaveBeenCalled();
  });

  it('shows the error when a decision fails', async () => {
    mocked.decide.mockRejectedValue(new Error('application is already approved'));
    const user = userEvent.setup();
    renderWithProviders(<RecruitmentApplicationsPanel rescueId="rescue-1" />);
    const foster = await screen.findByRole('article', { name: /foster application/i });

    await user.click(within(foster).getByRole('button', { name: 'Approve' }));

    expect(await screen.findByText('application is already approved')).toBeInTheDocument();
  });

  it('hides approve and decline once an application is decided', async () => {
    mocked.list.mockResolvedValue([{ ...fosterApplication, status: 'approved' }]);
    renderWithProviders(<RecruitmentApplicationsPanel rescueId="rescue-1" />);

    const foster = await screen.findByRole('article', { name: /foster application/i });
    expect(within(foster).queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(within(foster).getByText('Approved')).toBeInTheDocument();
  });

  it('says so when there are no applications', async () => {
    mocked.list.mockResolvedValue([]);
    renderWithProviders(<RecruitmentApplicationsPanel rescueId="rescue-1" />);

    expect(await screen.findByText('No applications match these filters.')).toBeInTheDocument();
  });

  it('shows an error when the applications cannot be loaded', async () => {
    mocked.list.mockRejectedValue(new Error('Network down'));
    renderWithProviders(<RecruitmentApplicationsPanel rescueId="rescue-1" />);

    expect(await screen.findByText(/Network down/)).toBeInTheDocument();
  });
});
