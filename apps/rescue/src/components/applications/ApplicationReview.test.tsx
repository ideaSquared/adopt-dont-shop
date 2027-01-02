/**
 * ADS-579: rejection confirmation flow.
 *
 * Behaviour under test: when a rescue staff member selects "rejected" in the
 * status dropdown and clicks "Save status", a confirmation dialog must
 * appear. The onStatusUpdate callback must only fire after the user confirms.
 * Cancelling must keep the application unchanged.
 *
 * Other transitions (approved, withdrawn) intentionally bypass the
 * confirmation — those branches are exercised here too, to lock in that we
 * didn't accidentally gate every transition behind the dialog.
 */
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render as rtlRender, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';

// The review looks up the pet's foster placement with a query, so every render
// sits inside a QueryClientProvider (retries off).
const render = (ui: React.ReactElement) =>
  rtlRender(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>
  );

// ADS-644: ApplicationReview now renders cross-link <Link>s and calls
// fosterService.list to find the pet's active foster placement. Stub the
// service so tests don't need network access.
vi.mock('../../services/fosterService', () => ({
  fosterService: { list: vi.fn().mockResolvedValue([]) },
}));

// vanilla-extract CSS objects evaluated at import time are noisy in JSDOM and
// not what these tests care about. Replace with simple class strings.
// Vanilla-extract CSS modules export a mix of class strings and recipe
// callables. We don't care about styling here; just provide both shapes so
// the component renders.
vi.mock('./ApplicationReview.css', () => {
  const EXPORTS = [
    'addEventForm',
    'addEventTitle',
    'button',
    'buttonGroup',
    'card',
    'cardTitle',
    'closeButton',
    'completeVisitForm',
    'completeVisitTitle',
    'content',
    'emptyTimeline',
    'emptyVisits',
    'errorContainer',
    'errorMessage',
    'errorText',
    'field',
    'fieldLabel',
    'fieldValue',
    'fieldValueFullWidth',
    'fieldVertical',
    'formActions',
    'formField',
    'formGroup',
    'formInput',
    'formLabel',
    'formRow',
    'formSelect',
    'formTextarea',
    'grid',
    'header',
    'headerContent',
    'headerLeft',
    'headerLink',
    'headerLinks',
    'headerRight',
    'headerSubtitle',
    'headerTitle',
    'label',
    'loadingContainer',
    'loadingText',
    'modal',
    'notesInput',
    'overlay',
    'referenceActions',
    'referenceCard',
    'referenceContact',
    'referenceForm',
    'referenceHeader',
    'referenceInfo',
    'referenceName',
    'referenceNotes',
    'referenceRelation',
    'referenceStatus',
    'requestEmailNote',
    'requestEmailStatus',
    'rescheduleForm',
    'rescheduleTitle',
    'scheduleVisitForm',
    'scheduleVisitTitle',
    'section',
    'sectionHeader',
    'sectionTitle',
    'select',
    'spinner',
    'phoneActions',
    'stageBadge',
    'statusBadge',
    'statusSelect',
    'statusUpdateContainer',
    'textArea',
    'timelineContainer',
    'timelineContent',
    'timelineData',
    'timelineDescription',
    'timelineHeader',
    'timelineIcon',
    'timelineItem',
    'timelineTimestamp',
    'timelineTitle',
    'timelineUser',
    'visitActions',
    'visitCard',
    'visitCompletedInfo',
    'visitDate',
    'visitDetailsContent',
    'visitDetailsHeader',
    'visitDetailsModal',
    'visitHeader',
    'visitInfo',
    'visitDetailsBody',
    'visitNotes',
    'visitOutcome',
    'visitStaff',
    'visitStatus',
    'visitTime',
  ] as const;
  const out: Record<string, unknown> = {};
  for (const name of EXPORTS) {
    const fn = (..._args: unknown[]) => name;
    out[name] = Object.assign(fn, { toString: () => name });
  }
  return out;
});

// useStaff hits an auth-protected API; stub it.
// The answers panel loads the rescue's questionnaire; these tests cover the
// modal around it (see ApplicationDetails.test.tsx for the panel itself).
vi.mock('../../hooks/useApplicationQuestions', () => ({
  useApplicationQuestions: () => ({ data: [], isLoading: false }),
}));

vi.mock('../../hooks/useStaff', () => ({
  useStaff: () => ({ staff: [], loading: false, error: null }),
}));

vi.mock('./StageTransitionPanel.css', () => {
  const out: Record<string, unknown> = {};
  for (const name of [
    'subtitle',
    'stageDisplay',
    'stageBox',
    'arrow',
    'formField',
    'label',
    'actionList',
    'actionLabel',
    'actionDescription',
    'buttonGroup',
    'noActionsMessage',
    'panel',
    'title',
  ]) {
    out[name] = name;
  }
  out.actionOption = Object.assign((..._args: unknown[]) => 'actionOption', {
    toString: () => 'actionOption',
  });
  return out;
});

// Every permission granted unless a test narrows it.
const mockedUseHasPermission = vi.fn();
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useHasPermission: (permission: string) => mockedUseHasPermission(permission),
}));

// Real-enough useConfirm + ConfirmDialog so we can observe the dialog being
// invoked. The global lib.components mock in setup-tests.ts does not export
// these.
vi.mock('@adopt-dont-shop/lib.components', async importOriginal => {
  type ConfirmOptions = {
    title?: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    variant?: 'danger' | 'warning' | 'info';
  };
  type Resolver = (v: boolean) => void;
  const useConfirm = () => {
    const [isOpen, setIsOpen] = useState(false);
    const [opts, setOpts] = useState<ConfirmOptions>({ message: '' });
    const [resolver, setResolver] = useState<{ resolve: Resolver } | null>(null);

    const confirm = (o: ConfirmOptions) => {
      setOpts(o);
      setIsOpen(true);
      return new Promise<boolean>(resolve => {
        setResolver({ resolve });
      });
    };
    const onClose = () => {
      setIsOpen(false);
      resolver?.resolve(false);
      setResolver(null);
    };
    const onConfirm = () => {
      setIsOpen(false);
      resolver?.resolve(true);
      setResolver(null);
    };
    return {
      confirm,
      confirmProps: { isOpen, onClose, onConfirm, ...opts },
    };
  };

  const ConfirmDialog = (props: {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void;
    title?: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    'data-testid'?: string;
  }) => {
    if (!props.isOpen) {
      return null;
    }
    return (
      <div role="dialog" data-testid={props['data-testid']}>
        <h2>{props.title}</h2>
        <p>{props.message}</p>
        <button onClick={props.onClose}>{props.cancelText ?? 'Cancel'}</button>
        <button onClick={props.onConfirm}>{props.confirmText ?? 'Confirm'}</button>
      </div>
    );
  };

  // ADS-586: `toast` is consumed by ApplicationReview for error feedback.
  const toast = Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    message: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  });

  // Real shared components (Modal, Tabs, Button, ...): the review's dialog and tab
  // behaviour is part of what these tests cover. Only the confirm flow, toasts and
  // the Radix select (swapped for a native one so tests can drive it) are replaced.
  const actual = await importOriginal<typeof import('@adopt-dont-shop/lib.components')>();

  const SelectInput = ({
    options = [],
    value,
    onChange,
    label,
  }: {
    options?: { value: string; label: string }[];
    value?: string;
    onChange?: (value: string) => void;
    label?: string;
  }) => (
    <select aria-label={label} value={value ?? ''} onChange={e => onChange?.(e.target.value)}>
      <option value="">Select an option...</option>
      {options.map(option => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );

  return { ...actual, useConfirm, ConfirmDialog, toast, SelectInput };
});

import ApplicationReview from './ApplicationReview';

beforeEach(() => {
  mockedUseHasPermission.mockReturnValue({ allowed: true, isLoading: false, error: null });
});

type RenderProps = {
  onStatusUpdate?: ReturnType<typeof vi.fn>;
  onStageTransition?: ReturnType<typeof vi.fn>;
  stage?: 'PENDING' | 'REVIEWING' | 'VISITING' | 'DECIDING' | 'RESOLVED';
  status?: string;
};

const renderReview = (props: RenderProps = {}) => {
  const onStatusUpdate = props.onStatusUpdate ?? vi.fn().mockResolvedValue(undefined);
  const baseApplication = {
    id: 'app-1',
    status: props.status ?? 'submitted',
    petName: 'Buddy',
    applicantName: 'John Doe',
    submittedDaysAgo: 2,
    stage: props.stage ?? ('PENDING' as const),
  };
  render(
    <MemoryRouter>
      <ApplicationReview
        application={baseApplication}
        references={[]}
        homeVisits={[]}
        timeline={[]}
        loading={false}
        error={null}
        onClose={vi.fn()}
        onStatusUpdate={onStatusUpdate}
        onStageTransition={props.onStageTransition ?? vi.fn().mockResolvedValue(undefined)}
        onReferenceUpdate={vi.fn()}
        onScheduleVisit={vi.fn()}
        onUpdateVisit={vi.fn()}
        onAddTimelineEvent={vi.fn()}
      />
    </MemoryRouter>
  );
  return { onStatusUpdate };
};

const openStatusPanelAndSelect = (status: string) => {
  fireEvent.click(screen.getByRole('button', { name: /change status/i }));
  const select = screen.getByLabelText(/new status/i) as HTMLSelectElement;
  fireEvent.change(select, { target: { value: status } });
};

const clickUpdate = () => {
  fireEvent.click(screen.getByRole('button', { name: /save status/i }));
};

describe('ApplicationReview - ADS-579 rejection confirmation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a confirmation dialog before rejecting and proceeds only on confirm', async () => {
    const { onStatusUpdate } = renderReview();

    openStatusPanelAndSelect('rejected');
    clickUpdate();

    // Confirmation dialog is visible and describes the destructive action.
    const dialog = await screen.findByTestId('reject-confirm-dialog');
    expect(dialog).toHaveTextContent(/reject this application/i);
    expect(dialog).toHaveTextContent(/notified by email/i);

    // Backend not yet called.
    expect(onStatusUpdate).not.toHaveBeenCalled();

    // Confirm.
    fireEvent.click(screen.getByRole('button', { name: /reject application/i }));

    await waitFor(() => {
      expect(onStatusUpdate).toHaveBeenCalledWith('rejected', '');
    });
  });

  it('asks before withdrawing and proceeds only on confirm', async () => {
    const { onStatusUpdate } = renderReview();

    openStatusPanelAndSelect('withdrawn');
    clickUpdate();

    const dialog = await screen.findByTestId('reject-confirm-dialog');
    expect(dialog).toHaveTextContent(/withdraw this application/i);
    expect(dialog).toHaveTextContent(/notified by email/i);
    expect(onStatusUpdate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Withdraw application' }));

    await waitFor(() => {
      expect(onStatusUpdate).toHaveBeenCalledWith('withdrawn', '');
    });
  });

  it('shows what the current stage means in the header', () => {
    renderReview();

    expect(
      screen.getByText('Applications submitted and awaiting initial review')
    ).toBeInTheDocument();
  });

  it('cancelling the rejection confirmation does NOT update status', async () => {
    const { onStatusUpdate } = renderReview();

    openStatusPanelAndSelect('rejected');
    clickUpdate();

    const dialog = await screen.findByTestId('reject-confirm-dialog');
    const cancelInDialog = Array.from(dialog.querySelectorAll('button')).find(
      b => b.textContent === 'Cancel'
    );
    expect(cancelInDialog).toBeDefined();
    fireEvent.click(cancelInDialog!);

    // Wait a microtask to give any erroneous follow-up call a chance to land.
    await new Promise(r => setTimeout(r, 0));
    expect(onStatusUpdate).not.toHaveBeenCalled();
  });

  it('shows a confirmation dialog before approving and proceeds only on confirm', async () => {
    const { onStatusUpdate } = renderReview();

    openStatusPanelAndSelect('approved');
    clickUpdate();

    // Confirmation dialog is visible for approval.
    const dialog = await screen.findByTestId('reject-confirm-dialog');
    expect(dialog).toHaveTextContent(/approve this application/i);

    // Backend not yet called.
    expect(onStatusUpdate).not.toHaveBeenCalled();

    // Confirm.
    fireEvent.click(screen.getByRole('button', { name: /approve application/i }));

    await waitFor(() => {
      expect(onStatusUpdate).toHaveBeenCalledWith('approved', '');
    });
  });
});

// ADS-644: cross-links from an application back to the pet card and the
// pet's current active foster placement.
import { fosterService as fosterServiceForLinks } from '../../services/fosterService';

describe('ApplicationReview cross-links (ADS-644)', () => {
  const mockedFoster = fosterServiceForLinks as unknown as {
    list: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockedFoster.list.mockReset();
    mockedFoster.list.mockResolvedValue([]);
  });

  const renderWithPet = (petId: string | undefined) => {
    const baseApplication = {
      id: 'app-1',
      status: 'submitted',
      petName: 'Buddy',
      petId,
      applicantName: 'John Doe',
      submittedDaysAgo: 2,
      stage: 'PENDING' as const,
    };
    render(
      <MemoryRouter>
        <ApplicationReview
          application={baseApplication}
          references={[]}
          homeVisits={[]}
          timeline={[]}
          loading={false}
          error={null}
          onClose={vi.fn()}
          onStatusUpdate={vi.fn().mockResolvedValue(undefined)}
          onStageTransition={vi.fn().mockResolvedValue(undefined)}
          onReferenceUpdate={vi.fn()}
          onScheduleVisit={vi.fn()}
          onUpdateVisit={vi.fn()}
          onAddTimelineEvent={vi.fn()}
        />
      </MemoryRouter>
    );
  };

  it('shows a link to the pet card when the application has a petId', async () => {
    renderWithPet('pet-1');
    const link = await screen.findByRole('link', { name: 'View pet card' });
    expect(link).toHaveAttribute('href', '/pets/pet-1');
  });

  it('does not show pet links when the application has no petId', async () => {
    renderWithPet(undefined);
    expect(screen.queryByRole('link', { name: /view pet/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /foster placement/i })).toBeNull();
  });

  it('adds a foster placement link only when the pet has an active placement', async () => {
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
    renderWithPet('pet-1');
    const link = await screen.findByRole('link', { name: 'View foster placement' });
    expect(link).toHaveAttribute('href', '/foster?petId=pet-1');
  });

  it('omits the foster placement link when the pet has no active placement', async () => {
    mockedFoster.list.mockResolvedValueOnce([
      {
        placementId: 'pl-1',
        petId: 'other-pet',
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
    renderWithPet('pet-1');
    // Wait for the placement lookup to settle, then assert the link is absent.
    await screen.findByRole('link', { name: 'View pet card' });
    await waitFor(() => {
      expect(mockedFoster.list).toHaveBeenCalled();
    });
    expect(screen.queryByRole('link', { name: 'View foster placement' })).toBeNull();
  });
});

/**
 * UX P0/P1 #7: the modal backdrop used to claim role="button" with
 * aria-label="Close modal" purely to satisfy lint. That announced an extra
 * button to screen readers — the real close button inside the modal is the
 * accessible affordance. The backdrop should be `role="presentation"`.
 */
describe('ApplicationReview backdrop accessibility (UX P0/P1 #7 + UX P2 I)', () => {
  it('renders the modal backdrop without role="button"', () => {
    renderReview();

    // No button on the page should be labelled "Close modal" — the only
    // close affordance is the explicit Close button inside the modal.
    expect(screen.queryByRole('button', { name: /close modal/i })).toBeNull();
  });

  it('renders the visit-details backdrop without role="button" (UX P2 I)', () => {
    const completedVisit = {
      id: 'visit-1',
      applicationId: 'app-1',
      scheduledDate: '2026-06-01',
      scheduledTime: '10:00',
      assignedStaff: 'staff-1',
      status: 'completed' as const,
      outcome: 'approved' as const,
    };
    const baseApplication = {
      id: 'app-1',
      status: 'submitted',
      petName: 'Buddy',
      applicantName: 'John Doe',
      submittedDaysAgo: 2,
      stage: 'PENDING' as const,
    };
    render(
      <MemoryRouter>
        <ApplicationReview
          application={baseApplication}
          references={[]}
          homeVisits={[completedVisit]}
          timeline={[]}
          loading={false}
          error={null}
          onClose={vi.fn()}
          onStatusUpdate={vi.fn().mockResolvedValue(undefined)}
          onStageTransition={vi.fn().mockResolvedValue(undefined)}
          onReferenceUpdate={vi.fn()}
          onScheduleVisit={vi.fn()}
          onUpdateVisit={vi.fn()}
          onAddTimelineEvent={vi.fn()}
        />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole('tab', { name: /visits/i }));
    fireEvent.click(screen.getByRole('button', { name: /view details/i }));

    // The "Close details" backdrop label should no longer be announced as a button.
    expect(screen.queryByRole('button', { name: /close details/i })).toBeNull();
  });
});

/**
 * UX P2 B: cancelling a home visit used to call window.prompt(), which is
 * not accessible, can't be styled, and is blocked by some browsers. The
 * cancellation reason is now collected via an inline modal form that matches
 * the existing reschedule/complete patterns and requires a non-empty reason.
 */
/**
 * UX P2 G: when references or home-visits fail to load, the rest of the
 * applicant data should still render and the user should see a per-section
 * inline error rather than a generic "Failed to load application details".
 */
describe('ApplicationReview per-section error indicators (UX P2 G)', () => {
  const renderWithErrors = (errors: { referencesError?: string; homeVisitsError?: string }) => {
    const baseApplication = {
      id: 'app-1',
      status: 'submitted',
      petName: 'Buddy',
      applicantName: 'John Doe',
      submittedDaysAgo: 2,
      stage: 'PENDING' as const,
    };
    render(
      <MemoryRouter>
        <ApplicationReview
          application={baseApplication}
          references={[]}
          homeVisits={[]}
          timeline={[]}
          referencesError={errors.referencesError ?? null}
          homeVisitsError={errors.homeVisitsError ?? null}
          loading={false}
          error={null}
          onClose={vi.fn()}
          onStatusUpdate={vi.fn().mockResolvedValue(undefined)}
          onStageTransition={vi.fn().mockResolvedValue(undefined)}
          onReferenceUpdate={vi.fn()}
          onScheduleVisit={vi.fn()}
          onUpdateVisit={vi.fn()}
          onAddTimelineEvent={vi.fn()}
        />
      </MemoryRouter>
    );
  };

  it('surfaces a references load error without taking down the modal', () => {
    renderWithErrors({ referencesError: 'network down' });

    fireEvent.click(screen.getByRole('tab', { name: /references/i }));
    const alert = screen.getByText(/failed to load reference checks/i);
    expect(alert).toBeInTheDocument();
    // Surrounding screen still renders: the section header is still visible.
    expect(screen.getByRole('heading', { name: /reference checks/i })).toBeInTheDocument();
  });

  it('surfaces a home-visits load error without taking down the modal', () => {
    renderWithErrors({ homeVisitsError: 'network down' });

    fireEvent.click(screen.getByRole('tab', { name: /visits/i }));
    expect(screen.getByText(/failed to load visits/i)).toBeInTheDocument();
    // The "Schedule Visit" affordance still renders.
    expect(screen.getByRole('button', { name: /schedule visit/i })).toBeInTheDocument();
  });
});

describe('ApplicationReview cancel-visit modal (UX P2 B)', () => {
  const scheduledVisit = {
    id: 'visit-1',
    applicationId: 'app-1',
    scheduledDate: '2026-06-01',
    scheduledTime: '10:00',
    assignedStaff: 'staff-1',
    status: 'scheduled' as const,
  };

  const renderWithVisit = () => {
    const onUpdateVisit = vi.fn().mockResolvedValue(undefined);
    const baseApplication = {
      id: 'app-1',
      status: 'submitted',
      petName: 'Buddy',
      applicantName: 'John Doe',
      submittedDaysAgo: 2,
      stage: 'PENDING' as const,
    };
    render(
      <MemoryRouter>
        <ApplicationReview
          application={baseApplication}
          references={[]}
          homeVisits={[scheduledVisit]}
          timeline={[]}
          loading={false}
          error={null}
          onClose={vi.fn()}
          onStatusUpdate={vi.fn().mockResolvedValue(undefined)}
          onStageTransition={vi.fn().mockResolvedValue(undefined)}
          onReferenceUpdate={vi.fn()}
          onScheduleVisit={vi.fn()}
          onUpdateVisit={onUpdateVisit}
          onAddTimelineEvent={vi.fn()}
        />
      </MemoryRouter>
    );
    return { onUpdateVisit };
  };

  const openCancelModal = () => {
    // Switch to the Visits tab.
    fireEvent.click(screen.getByRole('tab', { name: /visits/i }));
    // Click the visit's Cancel Visit button.
    fireEvent.click(screen.getByRole('button', { name: /cancel visit/i }));
  };

  let promptSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    promptSpy = vi.spyOn(window, 'prompt').mockImplementation(() => {
      throw new Error('window.prompt must not be used — use the cancel modal');
    });
  });

  it('opens an in-page dialog instead of calling window.prompt', () => {
    renderWithVisit();
    openCancelModal();

    expect(screen.getByRole('dialog', { name: /cancel visit/i })).toBeInTheDocument();
    expect(promptSpy).not.toHaveBeenCalled();
  });

  it('blocks submit while the reason is empty or whitespace', () => {
    const { onUpdateVisit } = renderWithVisit();
    openCancelModal();

    const submit = screen.getByRole('button', { name: /confirm cancellation/i });
    expect(submit).toBeDisabled();

    const reasonInput = screen.getByLabelText(/reason for cancellation/i);
    expect(reasonInput).toBeRequired();
    expect(reasonInput).toHaveAttribute('aria-required', 'true');

    fireEvent.change(reasonInput, { target: { value: '   ' } });
    expect(submit).toBeDisabled();

    fireEvent.change(reasonInput, { target: { value: 'Family emergency' } });
    expect(submit).not.toBeDisabled();

    expect(onUpdateVisit).not.toHaveBeenCalled();
  });

  it('calls onUpdateVisit with the typed reason when submitted', async () => {
    const { onUpdateVisit } = renderWithVisit();
    openCancelModal();

    fireEvent.change(screen.getByLabelText(/reason for cancellation/i), {
      target: { value: 'Family emergency' },
    });
    fireEvent.click(screen.getByRole('button', { name: /confirm cancellation/i }));

    await waitFor(() => {
      expect(onUpdateVisit).toHaveBeenCalledWith(
        'visit-1',
        expect.objectContaining({
          status: 'cancelled',
          cancelReason: 'Family emergency',
        })
      );
    });
  });
});

describe('ApplicationReview tabs', () => {
  const renderWithCounts = () => {
    const baseApplication = {
      id: 'app-1',
      status: 'submitted',
      petName: 'Buddy',
      applicantName: 'John Doe',
      submittedDaysAgo: 2,
      stage: 'PENDING' as const,
    };
    render(
      <MemoryRouter>
        <ApplicationReview
          application={baseApplication}
          references={[]}
          homeVisits={[]}
          timeline={[]}
          loading={false}
          error={null}
          onClose={vi.fn()}
          onStatusUpdate={vi.fn().mockResolvedValue(undefined)}
          onStageTransition={vi.fn().mockResolvedValue(undefined)}
          onReferenceUpdate={vi.fn()}
          onScheduleVisit={vi.fn()}
          onUpdateVisit={vi.fn()}
          onAddTimelineEvent={vi.fn()}
        />
      </MemoryRouter>
    );
  };

  it('exposes the sections as a tablist with counts in the labels', () => {
    renderWithCounts();

    const tablist = screen.getByRole('tablist', { name: /application sections/i });
    const tabs = within(tablist).getAllByRole('tab');
    expect(tabs.map(tab => tab.textContent)).toEqual([
      'Application Details',
      'References (0)',
      'Visits (0)',
      'Timeline (0)',
    ]);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('shows only the selected section in a linked tabpanel', () => {
    renderWithCounts();

    const timelineTab = screen.getByRole('tab', { name: /timeline/i });
    fireEvent.click(timelineTab);

    expect(timelineTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', timelineTab.id);
  });

  it('moves between sections with the arrow keys', () => {
    renderWithCounts();

    const details = screen.getByRole('tab', { name: /application details/i });
    details.focus();
    fireEvent.keyDown(details, { key: 'ArrowRight' });

    const references = screen.getByRole('tab', { name: /references/i });
    expect(references).toHaveAttribute('aria-selected', 'true');
    expect(references).toHaveFocus();
  });
});

describe('ApplicationReview - Move stage', () => {
  it('offers Move stage to someone who can review applications', () => {
    renderReview();
    expect(screen.getByRole('button', { name: 'Move stage' })).toBeInTheDocument();
  });

  it('hides Move stage from someone without applications.review', () => {
    mockedUseHasPermission.mockImplementation((permission: string) => ({
      allowed: permission !== 'applications.review',
      isLoading: false,
      error: null,
    }));
    renderReview();
    expect(screen.queryByRole('button', { name: 'Move stage' })).toBeNull();
  });

  it('shows the stage choices inside the review instead of opening a second dialog', () => {
    renderReview();

    fireEvent.click(screen.getByRole('button', { name: 'Move stage' }));

    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /start review/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
  });

  it('moves the application with the chosen stage action and notes', async () => {
    const onStageTransition = vi.fn().mockResolvedValue(undefined);
    renderReview({ onStageTransition });

    fireEvent.click(screen.getByRole('button', { name: 'Move stage' }));
    fireEvent.click(screen.getByRole('button', { name: /start review/i }));
    fireEvent.change(screen.getByLabelText('Notes (optional)'), {
      target: { value: 'Looks good' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() =>
      expect(onStageTransition).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'START_REVIEW' }),
        'Looks good'
      )
    );
  });

  it('hides the stage panel again after Cancel', () => {
    renderReview();

    fireEvent.click(screen.getByRole('button', { name: 'Move stage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
  });
});

describe('ApplicationReview - next step', () => {
  it('names the next stage on a primary button and moves the application on tap', async () => {
    const onStageTransition = vi.fn().mockResolvedValue(undefined);
    renderReview({ onStageTransition });

    fireEvent.click(screen.getByRole('button', { name: 'Move to Reviewing' }));

    await waitFor(() =>
      expect(onStageTransition).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'START_REVIEW', nextStage: 'REVIEWING' }),
        undefined
      )
    );
    expect(screen.queryByRole('button', { name: 'Confirm' })).toBeNull();
  });

  it('opens the stage panel with the step chosen when the next stage needs input', () => {
    const onStageTransition = vi.fn().mockResolvedValue(undefined);
    renderReview({ stage: 'REVIEWING', onStageTransition });

    fireEvent.click(screen.getByRole('button', { name: 'Move to Visiting' }));

    expect(onStageTransition).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/visit date and time/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeInTheDocument();
  });

  it('keeps Move stage available for anything else', () => {
    renderReview();

    expect(screen.getByRole('button', { name: 'Move stage' })).toBeInTheDocument();
  });

  it('offers no next step once the application is resolved', () => {
    renderReview({ stage: 'RESOLVED' });

    expect(screen.queryByRole('button', { name: /^Move to / })).toBeNull();
  });

  it.each(['rejected', 'withdrawn'])('offers no next step for a %s application', status => {
    renderReview({ status, stage: 'REVIEWING' });

    expect(screen.queryByRole('button', { name: /^Move to / })).toBeNull();
  });

  it.each([
    ['approve or reject', () => false],
    ['reject only', (permission: string) => permission === 'applications.reject'],
    ['approve only', (permission: string) => permission === 'applications.approve'],
  ])('final decision step with %s permission', (name, canDecide) => {
    mockedUseHasPermission.mockImplementation((permission: string) => ({
      allowed: permission === 'applications.review' || canDecide(permission),
      isLoading: false,
      error: null,
    }));
    renderReview({ stage: 'DECIDING' });

    const hasDecisionPermission = name !== 'approve or reject';
    expect(Boolean(screen.queryByRole('button', { name: 'Move to Resolved' }))).toBe(
      hasDecisionPermission
    );
  });

  it('hides the next step from someone without applications.review', () => {
    mockedUseHasPermission.mockImplementation((permission: string) => ({
      allowed: permission !== 'applications.review',
      isLoading: false,
      error: null,
    }));
    renderReview();

    expect(screen.queryByRole('button', { name: /^Move to / })).toBeNull();
  });
});

describe('ApplicationReview - on a phone', () => {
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

  const comesAfter = (later: HTMLElement, earlier: HTMLElement) =>
    Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('pins Move stage and Change status below the tabs instead of in the header', () => {
    pretendToBeAPhone();
    renderReview();

    const panel = screen.getByRole('tabpanel');
    expect(comesAfter(screen.getByRole('button', { name: 'Move stage' }), panel)).toBe(true);
    expect(comesAfter(screen.getByRole('button', { name: 'Change status' }), panel)).toBe(true);
    expect(screen.getAllByRole('button', { name: 'Change status' })).toHaveLength(1);
  });

  it('still opens the status panel from the pinned Change status button', () => {
    pretendToBeAPhone();
    renderReview();

    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));

    expect(screen.getByLabelText('New Status')).toBeInTheDocument();
  });

  it('brings the status panel into view when it is opened from the pinned button', () => {
    pretendToBeAPhone();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderReview();

    fireEvent.click(screen.getByRole('button', { name: 'Change status' }));

    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('brings the stage panel into view when it is opened from the pinned button', () => {
    pretendToBeAPhone();
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderReview();

    fireEvent.click(screen.getByRole('button', { name: 'Move stage' }));

    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('pins the next step button below the tabs too', () => {
    pretendToBeAPhone();
    renderReview();

    const panel = screen.getByRole('tabpanel');
    expect(comesAfter(screen.getByRole('button', { name: 'Move to Reviewing' }), panel)).toBe(true);
  });

  it('keeps the actions in the header on a wide screen', () => {
    renderReview();

    const panel = screen.getByRole('tabpanel');
    expect(comesAfter(screen.getByRole('button', { name: 'Move stage' }), panel)).toBe(false);
    expect(comesAfter(screen.getByRole('button', { name: 'Change status' }), panel)).toBe(false);
  });
});
