import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '../../test-utils';
import userEvent from '@testing-library/user-event';
import { TicketDetailModal } from './TicketDetailModal';
import type { SupportTicket } from '@adopt-dont-shop/lib.support-tickets';

const mockUseEntityActivity = vi.fn();
const mockUseUserById = vi.fn();
vi.mock('../../hooks', () => ({
  useEntityActivity: (...args: unknown[]) => mockUseEntityActivity(...args),
  useUserById: (...args: unknown[]) => mockUseUserById(...args),
}));

const makeTicket = (overrides: Partial<SupportTicket> = {}): SupportTicket => ({
  ticketId: 'ticket_1700000000_abcdef',
  userId: 'user-1',
  userEmail: 'user@example.com',
  userName: 'Test User',
  assignedTo: null,
  status: 'open',
  priority: 'normal',
  category: 'general_question',
  subject: 'Question about adoptions',
  description: 'Hello, I have a question about how adoptions work on this platform.',
  tags: [],
  responses: [],
  attachments: [],
  metadata: {},
  firstResponseAt: null,
  lastResponseAt: null,
  resolvedAt: null,
  closedAt: null,
  escalatedAt: null,
  escalatedTo: null,
  escalationReason: null,
  satisfactionRating: null,
  satisfactionFeedback: null,
  internalNotes: null,
  dueDate: null,
  estimatedResolutionTime: null,
  actualResolutionTime: null,
  createdAt: new Date('2024-02-01T10:00:00Z'),
  updatedAt: new Date('2024-02-01T10:00:00Z'),
  ...overrides,
});

beforeEach(() => {
  mockUseEntityActivity.mockReturnValue({ data: [], isLoading: false, error: null });
  mockUseUserById.mockReturnValue({ data: undefined, isLoading: false, isError: false });
});

describe('TicketDetailModal — breadcrumb navigation', () => {
  it('renders breadcrumb segments linking back to the support list and current status', () => {
    const ticket = makeTicket();
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={ticket}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const ticketsLink = screen.getByRole('link', { name: 'Tickets' });
    expect(ticketsLink).toHaveAttribute('href', '/support');

    const statusLink = screen.getByRole('link', { name: 'Open' });
    expect(statusLink).toHaveAttribute('href', '/support?status=open');
  });

  it('navigates to the next sibling when the next button is clicked', async () => {
    const onNavigate = vi.fn();
    const ticket = makeTicket({ ticketId: 'ticket_b' });
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={ticket}
        onReply={vi.fn().mockResolvedValue(undefined)}
        siblingIds={['ticket_a', 'ticket_b', 'ticket_c']}
        onNavigate={onNavigate}
      />
    );

    await userEvent.click(screen.getByRole('button', { name: /next item/i }));
    expect(onNavigate).toHaveBeenCalledWith('ticket_c');
  });

  it('disables next when the current ticket is the last sibling', () => {
    const ticket = makeTicket({ ticketId: 'ticket_c' });
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={ticket}
        onReply={vi.fn().mockResolvedValue(undefined)}
        siblingIds={['ticket_a', 'ticket_b', 'ticket_c']}
        onNavigate={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: /next item/i })).toBeDisabled();
  });
});

describe('TicketDetailModal — assignee', () => {
  const renderWith = (assignedTo: string | null) =>
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket({ assignedTo })}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

  it('shows Unassigned and looks nobody up when the ticket has no assignee', () => {
    renderWith(null);

    expect(screen.getByText('Unassigned')).toBeInTheDocument();
    expect(mockUseUserById).toHaveBeenCalledWith(undefined);
  });

  it('shows the assignee by name, not by id', () => {
    mockUseUserById.mockReturnValue({
      data: { userId: 'u7', firstName: 'Priya', lastName: 'Shah', email: 'priya@example.com' },
      isLoading: false,
      isError: false,
    });
    renderWith('u7');

    expect(mockUseUserById).toHaveBeenCalledWith('u7');
    expect(screen.getByText('Priya Shah')).toBeInTheDocument();
    expect(screen.queryByText('u7')).not.toBeInTheDocument();
  });

  it('falls back to a neutral label, never the raw id, when the lookup fails', () => {
    mockUseUserById.mockReturnValue({ data: undefined, isLoading: false, isError: true });
    renderWith('u7');

    expect(screen.getByText('Unknown staff member')).toBeInTheDocument();
    expect(screen.queryByText('u7')).not.toBeInTheDocument();
  });

  it('shows a loading label, not the raw id, while the name is being fetched', () => {
    mockUseUserById.mockReturnValue({ data: undefined, isLoading: true, isError: false });
    renderWith('u7');

    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByText('u7')).not.toBeInTheDocument();
  });
});

describe('TicketDetailModal — phones', () => {
  it('opens full-screen on phones', () => {
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket()}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    expect(screen.getByRole('dialog')).toHaveAttribute('data-full-screen-on-phones', 'true');
  });
});

describe('TicketDetailModal — customer link', () => {
  it('renders the customer name as a link to the user detail route', () => {
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket({ userId: 'user-99', userName: 'Jane Doe' })}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );
    const link = screen.getByRole('link', { name: 'Jane Doe' });
    expect(link).toHaveAttribute('href', '/users/user-99');
  });

  it('calls onClose when the customer link is clicked', () => {
    const onClose = vi.fn();
    render(
      <TicketDetailModal
        isOpen
        onClose={onClose}
        ticket={makeTicket({ userId: 'user-99', userName: 'Jane Doe' })}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByRole('link', { name: 'Jane Doe' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('falls back to plain text when the ticket has no userId', () => {
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket({ userId: null, userName: 'Jane Doe' })}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );
    expect(screen.queryByRole('link', { name: 'Jane Doe' })).not.toBeInTheDocument();
    expect(screen.getByText('Jane Doe')).toBeInTheDocument();
  });
});

describe('TicketDetailModal — EntityInspector tabs', () => {
  it('renders Overview, Responses, and Activity tabs', () => {
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket()}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    expect(screen.getByRole('tab', { name: /overview/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /responses/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /activity/i })).toBeInTheDocument();
  });

  it('shows ticket description on the Overview tab by default', () => {
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket()}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    expect(screen.getByText('Description')).toBeInTheDocument();
    expect(
      screen.getByText('Hello, I have a question about how adoptions work on this platform.')
    ).toBeInTheDocument();
  });

  it('switches to Responses tab when clicked and renders the reply form', async () => {
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket()}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    await userEvent.click(screen.getByRole('tab', { name: /responses/i }));
    expect(screen.getByText('Add Response')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/type your response here/i)).toBeInTheDocument();
  });

  it('keeps the reply box out of the Overview tab', () => {
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket()}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    expect(screen.queryByPlaceholderText(/type your response here/i)).not.toBeInTheDocument();
  });

  it('pins the reply box in the dialog footer, outside the tab content, on Responses', async () => {
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket()}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    await userEvent.click(screen.getByRole('tab', { name: /responses/i }));

    const replyField = screen.getByPlaceholderText(/type your response here/i);
    expect(
      within(screen.getByTestId('ticket-detail-inspector')).queryByPlaceholderText(
        /type your response here/i
      )
    ).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('dialog')).getByPlaceholderText(/type your response here/i)
    ).toBe(replyField);
  });

  it('hides the reply box again when leaving the Responses tab', async () => {
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket()}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    await userEvent.click(screen.getByRole('tab', { name: /responses/i }));
    await userEvent.click(screen.getByRole('tab', { name: /activity/i }));

    expect(screen.queryByPlaceholderText(/type your response here/i)).not.toBeInTheDocument();
  });

  it('requests activity for the ticket via useEntityActivity', async () => {
    const ticket = makeTicket({ ticketId: 'ticket-xyz' });
    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={ticket}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    await userEvent.click(screen.getByRole('tab', { name: /activity/i }));
    expect(mockUseEntityActivity).toHaveBeenCalledWith('support_ticket', 'ticket-xyz');
  });

  it('renders activity entries from useEntityActivity on the Activity tab', async () => {
    mockUseEntityActivity.mockReturnValue({
      data: [
        {
          activityId: '1',
          activityType: 'other',
          action: 'UPDATE',
          description: 'Updated support_ticket: Unable to upload pet photos',
          category: 'support_ticket',
          ipAddress: null,
          userAgent: null,
          createdAt: '2024-02-01T12:00:00Z',
        },
      ],
      isLoading: false,
      error: null,
    });

    render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket()}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    await userEvent.click(screen.getByRole('tab', { name: /activity/i }));
    expect(
      screen.getByText('Updated support_ticket: Unable to upload pet photos')
    ).toBeInTheDocument();
  });

  it('submits a reply via onReply when the response form is submitted', async () => {
    const onReply = vi.fn().mockResolvedValue(undefined);
    render(<TicketDetailModal isOpen onClose={vi.fn()} ticket={makeTicket()} onReply={onReply} />);

    await userEvent.click(screen.getByRole('tab', { name: /responses/i }));
    await userEvent.type(
      screen.getByPlaceholderText(/type your response here/i),
      'Looking into this'
    );
    await userEvent.click(screen.getByRole('button', { name: /send response/i }));

    expect(onReply).toHaveBeenCalledWith('Looking into this', false);
  });

  it('resets the reply form when the ticket prop changes (ADS-704)', async () => {
    const { rerender } = render(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket({ ticketId: 'ticket_a' })}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    await userEvent.click(screen.getByRole('tab', { name: /responses/i }));
    const replyField = screen.getByPlaceholderText(/type your response here/i);
    await userEvent.type(replyField, 'draft for ticket A');
    expect(replyField).toHaveValue('draft for ticket A');

    rerender(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket({ ticketId: 'ticket_b' })}
        onReply={vi.fn().mockResolvedValue(undefined)}
      />
    );

    await userEvent.click(screen.getByRole('tab', { name: /responses/i }));
    expect(screen.getByPlaceholderText(/type your response here/i)).toHaveValue('');
  });

  it('keeps the Responses tab open and confirms when a reply is sent', async () => {
    const onReply = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <TicketDetailModal isOpen onClose={vi.fn()} ticket={makeTicket()} onReply={onReply} />
    );

    await userEvent.click(screen.getByRole('tab', { name: /responses/i }));
    await userEvent.type(screen.getByPlaceholderText(/type your response here/i), 'On it');
    await userEvent.click(screen.getByRole('button', { name: /send response/i }));

    rerender(
      <TicketDetailModal
        isOpen
        onClose={vi.fn()}
        ticket={makeTicket({
          responses: [
            {
              responseId: 'r1',
              ticketId: 'ticket_1700000000_abcdef',
              responderId: 'staff-1',
              responderType: 'staff',
              content: 'On it',
              isInternal: false,
              attachments: [],
              createdAt: new Date('2024-02-01T11:00:00Z'),
            },
          ],
        })}
        onReply={onReply}
      />
    );

    expect(await screen.findByText('On it')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /responses/i })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByPlaceholderText(/type your response here/i)).toBeInTheDocument();
  });

  it('shows an error and keeps the draft when the reply fails', async () => {
    const onReply = vi.fn().mockRejectedValue(new Error('boom'));
    render(<TicketDetailModal isOpen onClose={vi.fn()} ticket={makeTicket()} onReply={onReply} />);

    await userEvent.click(screen.getByRole('tab', { name: /responses/i }));
    await userEvent.type(screen.getByPlaceholderText(/type your response here/i), 'Important text');
    await userEvent.click(screen.getByRole('button', { name: /send response/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/reply was not sent/i);
    expect(screen.getByPlaceholderText(/type your response here/i)).toHaveValue('Important text');
  });
});
