/**
 * Behavior tests for the ReportDetailModal.
 *
 * - When the reported entity has a reportedUserId, the modal renders the user's
 *   prior report history and active sanctions inline so a moderator has full
 *   context before acting on the current report.
 * - When the reported entity has no reportedUserId, neither section is rendered.
 * - The "View <entity>" action navigates to the correct in-app admin route for
 *   the reported entity type (and never opens externally for known types).
 * - Clicking the "View <entity>" action closes the modal before navigating so
 *   the moderator lands on the entity page, not behind the overlay.
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within, userEvent } from '../../test-utils';
import { ReportDetailModal } from './ReportDetailModal';
import { openExternal } from '@adopt-dont-shop/lib.utils';
import type {
  Report,
  ModeratorAction,
  ReportSeverity,
  ReportStatus,
} from '@adopt-dont-shop/lib.moderation';

const mockUseReports = vi.fn();
const mockUseUserSanctions = vi.fn();
const mockUseEntityActivity = vi.fn();
const mockNavigate = vi.fn();

vi.mock('../../hooks', () => ({
  useEntityActivity: (...args: unknown[]) => mockUseEntityActivity(...args),
  useUserSanctions: (...args: unknown[]) => mockUseUserSanctions(...args),
}));

vi.mock('@adopt-dont-shop/lib.moderation', () => ({
  useReports: (...args: unknown[]) => mockUseReports(...args),
  getSeverityLabel: (severity: string) => severity.charAt(0).toUpperCase() + severity.slice(1),
  getStatusLabel: (status: string) =>
    status.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
  getActionTypeLabel: (type: string) =>
    type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
  getEnforcementStateLabel: (state: string) =>
    state === 'not_applicable' ? null : state.charAt(0).toUpperCase() + state.slice(1),
  getRefusalReasonText: (reason: string | undefined) => `refusal text for ${reason ?? 'unknown'}`,
  formatRelativeTime: (_d: Date) => '3 days ago',
}));

vi.mock('@adopt-dont-shop/lib.utils', async () => {
  const actual = await vi.importActual<typeof import('@adopt-dont-shop/lib.utils')>(
    '@adopt-dont-shop/lib.utils'
  );
  return { ...actual, openExternal: vi.fn() };
});

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const makeReport = (overrides: Partial<Report> = {}): Report => ({
  reportId: 'report-current',
  reporterId: 'reporter-1',
  reportedEntityType: 'user',
  reportedEntityId: 'target-user-1',
  reportedUserId: 'target-user-1',
  category: 'harassment',
  severity: 'high' as ReportSeverity,
  status: 'pending' as ReportStatus,
  title: 'Repeated harassment of other adopters',
  description:
    'This user has been sending unsolicited messages to multiple adopters across the platform.',
  evidence: [],
  metadata: {},
  createdAt: new Date('2024-02-01T10:00:00Z'),
  updatedAt: new Date('2024-02-01T10:00:00Z'),
  ...overrides,
});

const makePriorReport = (overrides: Partial<Report> = {}): Report =>
  makeReport({
    reportId: 'report-prior',
    title: 'Older spam report',
    status: 'resolved' as ReportStatus,
    severity: 'medium' as ReportSeverity,
    ...overrides,
  });

const makeAction = (overrides: Partial<ModeratorAction> = {}): ModeratorAction => ({
  actionId: 'action-1',
  moderatorId: 'mod-1',
  targetEntityType: 'user',
  targetEntityId: 'target-user-1',
  targetUserId: 'target-user-1',
  actionType: 'user_suspended',
  severity: 'high',
  reason: 'Repeated rule violations',
  metadata: {},
  isActive: true,
  enforcementState: 'applied',
  evidence: [],
  notificationSent: true,
  createdAt: new Date('2024-01-30T10:00:00Z'),
  updatedAt: new Date('2024-01-30T10:00:00Z'),
  ...overrides,
});

const stubHooks = () => {
  mockUseReports.mockReturnValue({
    data: { data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });
  mockUseUserSanctions.mockReturnValue({
    data: { active: [], refused: [] },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
  });
  mockUseEntityActivity.mockReturnValue({ data: [], isLoading: false, error: null });
};

describe('ReportDetailModal — prior history and active sanctions', () => {
  beforeEach(() => {
    mockUseReports.mockReset();
    mockUseUserSanctions.mockReset();
    mockUseEntityActivity.mockReset();
    mockNavigate.mockReset();
    mockUseEntityActivity.mockReturnValue({ data: [], isLoading: false, error: null });
    mockUseReports.mockReturnValue({
      data: { data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  it('renders prior reports excluding the current one when reportedUserId is set', async () => {
    const current = makeReport();
    mockUseReports.mockReturnValue({
      data: {
        data: [current, makePriorReport({ reportId: 'prior-1', title: 'Prior offence A' })],
        pagination: { page: 1, limit: 10, total: 2, totalPages: 1 },
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockUseUserSanctions.mockReturnValue({
      data: { active: [], refused: [] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    const user = userEvent.setup();
    render(<ReportDetailModal isOpen onClose={() => undefined} report={current} />);

    // Prior history lives on the Context tab; switch from the default Overview tab.
    await user.click(screen.getByRole('tab', { name: 'Context' }));

    await waitFor(() => {
      expect(screen.getByTestId('prior-history-list')).toBeInTheDocument();
    });
    expect(screen.getByText('Prior offence A')).toBeInTheDocument();
    expect(screen.getByTestId('no-active-sanctions')).toBeInTheDocument();
  });

  it('renders active sanctions when the reported user has any', async () => {
    const current = makeReport();
    mockUseReports.mockReturnValue({
      data: { data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockUseUserSanctions.mockReturnValue({
      data: { active: [makeAction()], refused: [] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    const user = userEvent.setup();
    render(<ReportDetailModal isOpen onClose={() => undefined} report={current} />);

    await user.click(screen.getByRole('tab', { name: 'Context' }));

    expect(screen.getByTestId('active-sanctions-list')).toBeInTheDocument();
    expect(screen.getByText(/repeated rule violations/i)).toBeInTheDocument();
    expect(screen.getByTestId('no-prior-history')).toBeInTheDocument();
  });

  it('shows the date an active sanction expires', async () => {
    const current = makeReport();
    mockUseReports.mockReturnValue({
      data: { data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockUseUserSanctions.mockReturnValue({
      data: {
        active: [makeAction({ expiresAt: new Date('2026-08-15T12:00:00Z') })],
        refused: [],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    const user = userEvent.setup();
    render(<ReportDetailModal isOpen onClose={() => undefined} report={current} />);
    await user.click(screen.getByRole('tab', { name: 'Context' }));

    expect(screen.getByText(/expires 15 August 2026/i)).toBeInTheDocument();
  });

  it('shows a ban that auth has not applied yet as pending, in words', async () => {
    const current = makeReport();
    mockUseUserSanctions.mockReturnValue({
      data: {
        active: [makeAction({ actionType: 'user_banned', enforcementState: 'pending' })],
        refused: [],
      },
      isLoading: false,
      error: null,
    });

    const user = userEvent.setup();
    render(<ReportDetailModal isOpen onClose={() => undefined} report={current} />);
    await user.click(screen.getByRole('tab', { name: 'Context' }));

    const list = screen.getByTestId('active-sanctions-list');
    // Status is text, not colour alone, and sits in a status region so a
    // change from pending to applied is announced.
    expect(within(list).getByRole('status')).toHaveTextContent(/pending/i);
    expect(within(list).getByRole('status')).toHaveTextContent(/not yet applied/i);
  });

  it('shows an applied ban as applied', async () => {
    const current = makeReport();
    mockUseUserSanctions.mockReturnValue({
      data: {
        active: [makeAction({ actionType: 'user_banned', enforcementState: 'applied' })],
        refused: [],
      },
      isLoading: false,
      error: null,
    });

    const user = userEvent.setup();
    render(<ReportDetailModal isOpen onClose={() => undefined} report={current} />);
    await user.click(screen.getByRole('tab', { name: 'Context' }));

    expect(
      within(screen.getByTestId('active-sanctions-list')).getByRole('status')
    ).toHaveTextContent(/applied/i);
  });

  it('shows no enforcement status on actions that are not bans or suspensions', async () => {
    const current = makeReport();
    mockUseUserSanctions.mockReturnValue({
      data: {
        active: [makeAction({ actionType: 'warning_issued', enforcementState: 'not_applicable' })],
        refused: [],
      },
      isLoading: false,
      error: null,
    });

    const user = userEvent.setup();
    render(<ReportDetailModal isOpen onClose={() => undefined} report={current} />);
    await user.click(screen.getByRole('tab', { name: 'Context' }));

    expect(
      within(screen.getByTestId('active-sanctions-list')).queryByRole('status')
    ).not.toBeInTheDocument();
  });

  it('shows a refused ban as refused with the reason, not as an active sanction', async () => {
    const current = makeReport();
    mockUseUserSanctions.mockReturnValue({
      data: {
        active: [],
        refused: [
          makeAction({
            actionType: 'user_banned',
            isActive: false,
            enforcementState: 'refused',
            refusalReason: 'not_permitted',
          }),
        ],
      },
      isLoading: false,
      error: null,
    });

    const user = userEvent.setup();
    render(<ReportDetailModal isOpen onClose={() => undefined} report={current} />);
    await user.click(screen.getByRole('tab', { name: 'Context' }));

    const refused = screen.getByTestId('refused-sanctions-list');
    expect(within(refused).getByText(/refused/i)).toBeInTheDocument();
    expect(within(refused).getByText(/refusal text for not_permitted/i)).toBeInTheDocument();
    expect(within(refused).getByText(/account was not restricted/i)).toBeInTheDocument();
    // It is not listed as an active sanction, and the "none active" message
    // does not hide that something was refused.
    expect(screen.queryByTestId('active-sanctions-list')).not.toBeInTheDocument();
    expect(screen.getByTestId('no-active-sanctions')).toBeInTheDocument();
  });

  it('does not render a refused section when nothing was refused', async () => {
    const current = makeReport();
    mockUseUserSanctions.mockReturnValue({
      data: { active: [makeAction()], refused: [] },
      isLoading: false,
      error: null,
    });

    const user = userEvent.setup();
    render(<ReportDetailModal isOpen onClose={() => undefined} report={current} />);
    await user.click(screen.getByRole('tab', { name: 'Context' }));

    expect(screen.queryByTestId('refused-sanctions-list')).not.toBeInTheDocument();
  });

  it('omits the context tab when reportedUserId is null', () => {
    const current = makeReport({ reportedUserId: null });
    mockUseReports.mockReturnValue({
      data: { data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockUseUserSanctions.mockReturnValue({
      data: { active: [], refused: [] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportDetailModal isOpen onClose={() => undefined} report={current} />);

    expect(screen.queryByRole('tab', { name: 'Context' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('prior-history-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('no-prior-history')).not.toBeInTheDocument();
    expect(screen.queryByTestId('active-sanctions-list')).not.toBeInTheDocument();
    expect(screen.queryByTestId('no-active-sanctions')).not.toBeInTheDocument();
  });

  it('renders the breadcrumb header with Moderation root link', () => {
    const current = makeReport();
    mockUseReports.mockReturnValue({
      data: { data: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    mockUseUserSanctions.mockReturnValue({
      data: { active: [], refused: [] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<ReportDetailModal isOpen onClose={() => undefined} report={current} />);

    const moderationLink = screen.getByRole('link', { name: 'Moderation' });
    expect(moderationLink).toHaveAttribute('href', '/moderation');
    expect(screen.getByText(/Report #report-c/)).toBeInTheDocument();
  });
});

describe('ReportDetailModal — view-in-context navigation', () => {
  beforeEach(() => {
    mockUseReports.mockReset();
    mockUseUserSanctions.mockReset();
    mockUseEntityActivity.mockReset();
    mockNavigate.mockReset();
    vi.mocked(openExternal).mockReset();
    stubHooks();
  });

  it.each([
    ['user', '/users/target-user-1'],
    ['rescue', '/rescues/target-user-1'],
    ['pet', '/pets/target-user-1'],
    ['application', '/applications/target-user-1'],
    ['message', '/messages?chatId=target-user-1'],
    ['conversation', '/messages?chatId=target-user-1'],
  ])('targets the correct in-app route for %s reports', (entityType, expectedRoute) => {
    const report = makeReport({
      reportedEntityType: entityType,
      reportedEntityId: 'target-user-1',
      reportedUserId: null,
    });

    render(<ReportDetailModal isOpen onClose={() => undefined} report={report} />);

    const button = screen.getByTestId('view-entity-button');
    expect(button.getAttribute('data-view-url')).toBe(expectedRoute);
  });

  it('does not render a view-entity button for unknown entity types', () => {
    const report = makeReport({
      reportedEntityType: 'something-else',
      reportedEntityId: 'x',
      reportedUserId: null,
    });

    render(<ReportDetailModal isOpen onClose={() => undefined} report={report} />);

    expect(screen.queryByTestId('view-entity-button')).not.toBeInTheDocument();
  });

  it('closes the modal and navigates in-app when the view-entity button is clicked', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const report = makeReport({
      reportedEntityType: 'conversation',
      reportedEntityId: 'chat-42',
      reportedUserId: null,
    });

    render(<ReportDetailModal isOpen onClose={onClose} report={report} />);

    await user.click(screen.getByTestId('view-entity-button'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('/messages?chatId=chat-42');
  });

  it('does not call openExternal when viewing an in-app entity', async () => {
    const user = userEvent.setup();
    const report = makeReport({
      reportedEntityType: 'message',
      reportedEntityId: 'chat-99',
      reportedUserId: null,
    });

    render(<ReportDetailModal isOpen onClose={() => undefined} report={report} />);

    await user.click(screen.getByTestId('view-entity-button'));

    expect(openExternal).not.toHaveBeenCalled();
  });

  it('renders the reported-entity section so the user can find the view button by label', () => {
    const report = makeReport({
      reportedEntityType: 'message',
      reportedEntityId: 'chat-1',
      reportedUserId: null,
    });

    render(<ReportDetailModal isOpen onClose={() => undefined} report={report} />);

    // Sanity: the button is labelled by entity type so moderators understand the action.
    const button = screen.getByTestId('view-entity-button');
    expect(within(button).getByText(/View Message/)).toBeInTheDocument();
  });
  it('links the reporter, reported user and reported entity by name', () => {
    const report = makeReport({
      reporterName: 'Rita Reporter',
      reportedUserName: 'Sam Target',
      reportedEntityName: 'Sam Target',
    });

    render(<ReportDetailModal isOpen onClose={() => undefined} report={report} />);

    expect(screen.getByRole('link', { name: 'Rita Reporter' })).toHaveAttribute(
      'href',
      '/users/reporter-1'
    );
    const targetLinks = screen.getAllByRole('link', { name: 'Sam Target' });
    expect(targetLinks.map(link => link.getAttribute('href'))).toEqual([
      '/users/target-user-1',
      '/users/target-user-1',
    ]);
    expect(screen.queryByText(/reporter-1/)).not.toBeInTheDocument();
  });

  it('links a reported pet by its name', () => {
    const report = makeReport({
      reportedEntityType: 'pet',
      reportedEntityId: 'pet-7',
      reportedEntityName: 'Buddy',
      reportedUserId: null,
    });

    render(<ReportDetailModal isOpen onClose={() => undefined} report={report} />);

    expect(screen.getByRole('link', { name: 'Buddy' })).toHaveAttribute('href', '/pets/pet-7');
  });
});

describe('ReportDetailModal — activity tab', () => {
  beforeEach(() => {
    mockUseReports.mockReset();
    mockUseUserSanctions.mockReset();
    mockUseEntityActivity.mockReset();
    mockNavigate.mockReset();
    stubHooks();
  });

  it('renders the activity list returned by useEntityActivity', async () => {
    mockUseEntityActivity.mockReturnValue({
      data: [
        {
          activityId: '7',
          activityType: 'other',
          action: 'REPORT_ASSIGNED',
          description: 'Updated report: assigned to moderator',
          category: 'Report',
          ipAddress: null,
          userAgent: null,
          createdAt: '2024-02-02T09:00:00Z',
        },
      ],
      isLoading: false,
      error: null,
    });

    const user = userEvent.setup();
    render(
      <ReportDetailModal
        isOpen
        onClose={() => undefined}
        report={makeReport({ reportedUserId: null })}
      />
    );

    await user.click(screen.getByRole('tab', { name: 'Activity' }));

    expect(mockUseEntityActivity).toHaveBeenCalledWith('report', 'report-current');
    expect(screen.getByText(/Updated report: assigned to moderator/)).toBeInTheDocument();
  });

  it('renders an empty-state message when there are no activity entries', async () => {
    mockUseEntityActivity.mockReturnValue({ data: [], isLoading: false, error: null });

    const user = userEvent.setup();
    render(
      <ReportDetailModal
        isOpen
        onClose={() => undefined}
        report={makeReport({ reportedUserId: null })}
      />
    );

    await user.click(screen.getByRole('tab', { name: 'Activity' }));

    expect(screen.getByText(/No activity recorded for this report/)).toBeInTheDocument();
  });

  it('renders an error-state message when useEntityActivity fails', async () => {
    mockUseEntityActivity.mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('boom'),
    });

    const user = userEvent.setup();
    render(
      <ReportDetailModal
        isOpen
        onClose={() => undefined}
        report={makeReport({ reportedUserId: null })}
      />
    );

    await user.click(screen.getByRole('tab', { name: 'Activity' }));

    expect(screen.getByText(/Failed to load activity history/)).toBeInTheDocument();
  });

  it('is a dialog named by the report title that closes on Escape', () => {
    const onClose = vi.fn();
    const report = makeReport({ title: 'Abusive message' });

    render(<ReportDetailModal isOpen onClose={onClose} report={report} />);

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Abusive message' }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when closed', () => {
    render(<ReportDetailModal isOpen={false} onClose={() => undefined} report={makeReport({})} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('ReportDetailModal — take action', () => {
  beforeEach(() => {
    mockUseReports.mockReturnValue({ data: { data: [] }, isLoading: false, error: null });
    mockUseUserSanctions.mockReturnValue({ data: [], isLoading: false, error: null });
    mockUseEntityActivity.mockReturnValue({ data: [], isLoading: false, error: null });
  });

  it('offers a worded Take action button that acts on the open report', async () => {
    const onTakeAction = vi.fn();
    const report = makeReport({ status: 'pending' });
    render(
      <ReportDetailModal isOpen onClose={vi.fn()} report={report} onTakeAction={onTakeAction} />
    );

    await userEvent.click(screen.getByRole('button', { name: 'Take action' }));

    expect(onTakeAction).toHaveBeenCalledWith(report);
  });

  it('offers the button while a report is under review', () => {
    render(
      <ReportDetailModal
        isOpen
        onClose={vi.fn()}
        report={makeReport({ status: 'under_review' })}
        onTakeAction={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: 'Take action' })).toBeInTheDocument();
  });

  it('hides the button once a report is resolved', () => {
    render(
      <ReportDetailModal
        isOpen
        onClose={vi.fn()}
        report={makeReport({ status: 'resolved' })}
        onTakeAction={vi.fn()}
      />
    );

    expect(screen.queryByRole('button', { name: 'Take action' })).not.toBeInTheDocument();
  });
});
