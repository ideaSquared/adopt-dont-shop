/**
 * Staff email a reference a request from an application, and see how many emails have gone (#1937).
 *
 * Requests go through the real apiService and MSW, which stands in for the gateway.
 */

import { useQueryClient } from '@tanstack/react-query';
import { apiService } from '@adopt-dont-shop/lib.api';
import { toast } from '@adopt-dont-shop/lib.components';
import { APPLICATIONS_PROCESS } from '@adopt-dont-shop/lib.permissions';
import { act } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReferenceCheckSummary } from '../../../services/applicationService';
import { fireEvent, renderWithProviders, screen, userEvent, waitFor } from '../../../test-utils';
import type { ReferenceCheck } from '../../../types/applications';
import { ReferenceChecksContainer } from './ReferenceChecksContainer';

const permission = vi.hoisted(() => ({ current: { granted: [''], isLoading: false } }));
vi.mock('@adopt-dont-shop/lib.auth', () => ({
  useHasPermission: (name: string) => ({
    allowed: permission.current.granted.includes(name),
    isLoading: permission.current.isLoading,
    error: null,
  }),
}));

const API = 'http://localhost:5000';
const REFERENCES_URL = `${API}/api/v1/applications/app-1/references`;
const MAX_SENDS = 3;

const sam: ReferenceCheck = {
  id: 'form-reference',
  applicationId: 'app-1',
  type: 'personal',
  contactName: 'Sam Referee',
  contactInfo: 'sam.referee@example.com - Neighbour',
  status: 'pending',
  notes: '',
};
const samSummary: ReferenceCheckSummary = {
  id: 'form-reference',
  name: 'Sam Referee',
  relationship: 'Neighbour',
  status: 'pending',
  sendCount: 0,
  canSendRequest: true,
};

let summaries: ReferenceCheckSummary[];
let listCalls: number;
let sentTo: string[];
// Resolved by default; a test replaces it to hold the gateway's answer back.
let answerSend: Promise<void>;

const server = setupServer(
  http.get(REFERENCES_URL, () => {
    listCalls += 1;
    return HttpResponse.json({ success: true, data: summaries, maxSends: MAX_SENDS });
  }),
  http.post(`${REFERENCES_URL}/:referenceId/request`, async ({ params }) => {
    const id = String(params.referenceId);
    sentTo = [...sentTo, id];
    await answerSend;
    summaries = summaries.map(summary =>
      summary.id === id
        ? {
            ...summary,
            status: 'contacted',
            sendCount: summary.sendCount + 1,
            canSendRequest: summary.sendCount + 1 < MAX_SENDS,
          }
        : summary
    );
    return HttpResponse.json({ success: true, data: { id, status: 'contacted' } });
  }),
  http.get(`${API}/api/v1/csrf-token`, () => HttpResponse.json({ csrfToken: 'test-csrf' }))
);

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledRequest: 'error' });
});
beforeEach(() => {
  vi.clearAllMocks();
  permission.current = { granted: [APPLICATIONS_PROCESS], isLoading: false };
  summaries = [samSummary];
  listCalls = 0;
  sentTo = [];
  answerSend = Promise.resolve();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

type PanelProps = { references?: ReferenceCheck[]; applicationStatus?: string };

// Saving a check refetches the application's details, as useApplicationDetails does.
const Panel = ({ references = [sam], applicationStatus = 'submitted' }: PanelProps) => {
  const queryClient = useQueryClient();
  return (
    <ReferenceChecksContainer
      references={references}
      applicationId="app-1"
      applicationStatus={applicationStatus}
      onReferenceUpdate={async (id, status) => {
        summaries = summaries.map(summary =>
          summary.id === id ? { ...summary, status, canSendRequest: false } : summary
        );
        await queryClient.invalidateQueries({
          queryKey: ['applications', 'rescue-details', 'app-1'],
        });
      }}
    />
  );
};

const renderPanel = (props: PanelProps = {}) => {
  const user = userEvent.setup();
  renderWithProviders(<Panel {...props} />);
  return user;
};
const sendButton = () => screen.findByRole('button', { name: 'Send request email to Sam Referee' });
const querySendButton = () => screen.queryByRole('button', { name: /request email/i });

describe('who can send a reference request', () => {
  it('shows staff without the review permission no button, and asks the API for nothing', async () => {
    permission.current = { granted: ['applications.read'], isLoading: false };
    renderPanel();

    expect(screen.getByText('Sam Referee')).toBeInTheDocument();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(querySendButton()).not.toBeInTheDocument();
    expect(screen.queryByText(/emails sent/i)).not.toBeInTheDocument();
    expect(listCalls).toBe(0);
  });

  it('shows no button while permissions are still loading', () => {
    permission.current = { granted: [APPLICATIONS_PROCESS], isLoading: true };
    renderPanel();

    expect(querySendButton()).not.toBeInTheDocument();
  });
});

describe('sending a reference request', () => {
  it('sends the email, then shows the new status and count', async () => {
    const user = renderPanel();

    const button = await sendButton();
    expect(screen.getByText('0 of 3')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
    await user.click(button);

    expect(await screen.findByText('1 of 3')).toBeInTheDocument();
    expect(screen.getByText('Contacted')).toBeInTheDocument();
    expect(sentTo).toEqual(['form-reference']);
    expect(toast.success).toHaveBeenCalledWith('Request email sent to Sam Referee');
  });

  it('offers a resend and says what it does to the earlier link', async () => {
    summaries = [{ ...samSummary, status: 'contacted', sendCount: 1 }];
    const user = renderPanel();

    expect(
      await screen.findByText('Sending again stops the link in the earlier email from working.')
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: 'Send request email again to Sam Referee' })
    );

    expect(await screen.findByText('2 of 3')).toBeInTheDocument();
  });

  it('sends one email when the button is clicked twice at once, and shows it is sending', async () => {
    const answer = Promise.withResolvers<void>();
    answerSend = answer.promise;
    renderPanel();

    const button = await sendButton();
    // One act, so the second click lands before React has rendered the first.
    act(() => {
      button.click();
      button.click();
    });

    const pending = await screen.findByRole('button', {
      name: 'Sending request email to Sam Referee',
    });
    expect(pending).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(pending);
    answer.resolve();
    expect(await screen.findByText('1 of 3')).toBeInTheDocument();
    expect(sentTo).toHaveLength(1);
  });

  it('removes the button once the last email is sent, and moves focus to the count', async () => {
    summaries = [{ ...samSummary, status: 'contacted', sendCount: 2 }];
    const user = renderPanel();

    await user.click(
      await screen.findByRole('button', { name: 'Send request email again to Sam Referee' })
    );

    expect(await screen.findByText('3 of 3')).toBeInTheDocument();
    expect(
      screen.getByText('The limit has been reached, so no more request emails can be sent.')
    ).toBeInTheDocument();
    expect(querySendButton()).not.toBeInTheDocument();
    expect(screen.getByText('3 of 3').parentElement).toHaveFocus();
  });
});

describe('when a request cannot be sent', () => {
  it.each([
    [
      'there is no usable email address',
      { canSendRequest: false },
      'submitted',
      'There is no email address we can use for this reference, so a request cannot be sent.',
    ],
    [
      'the adopter was erased after an email went',
      { canSendRequest: false, name: '', status: 'contacted', sendCount: 1 },
      'submitted',
      'There is no email address we can use for this reference, so a request cannot be sent.',
    ],
    [
      'the check is finished',
      { canSendRequest: false, status: 'completed', sendCount: 1 },
      'submitted',
      'This check is finished, so a request cannot be sent.',
    ],
    [
      'the application is closed',
      { canSendRequest: false },
      'withdrawn',
      'This application is closed, so a request cannot be sent.',
    ],
  ])('says why and shows no button when %s', async (_why, change, applicationStatus, reason) => {
    summaries = [{ ...samSummary, ...change }];
    renderPanel({ applicationStatus });

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(querySendButton()).not.toBeInTheDocument();
  });

  it('lists a tracked reference whose details were erased with the application', async () => {
    summaries = [{ ...samSummary, name: '', canSendRequest: false, status: 'contacted' }];
    renderPanel({ references: [] });

    expect(await screen.findByText('Name not available')).toBeInTheDocument();
    expect(screen.queryByText(/no references found/i)).not.toBeInTheDocument();
  });

  it('names the person the email would go to when the application now names someone else', async () => {
    summaries = [{ ...samSummary, name: 'Kim Other', relationship: 'Colleague' }];
    renderPanel();

    expect(
      await screen.findByRole('button', { name: 'Send request email to Kim Other' })
    ).toBeInTheDocument();
    expect(screen.queryByText(/sam\.referee@example\.com/)).not.toBeInTheDocument();
  });
});

describe('when a request fails', () => {
  const failSendWith = (status: number) =>
    server.use(
      http.post(`${REFERENCES_URL}/:referenceId/request`, () =>
        HttpResponse.json({ error: 'refused' }, { status })
      )
    );

  it.each([
    [409, "This request can't be sent any more. The details shown are now up to date."],
    [403, 'The email was not sent. Reload the page, then try again.'],
    [429, 'Too many requests were sent. Wait a minute, then try again.'],
    [
      503,
      "We couldn't confirm that the email was sent. Check the number of emails sent before you try again.",
    ],
  ])('explains a %i and reads the references again', async (status, message) => {
    failSendWith(status);
    const user = renderPanel();

    await user.click(await sendButton());

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(message));
    expect(toast.success).not.toHaveBeenCalled();
    expect(listCalls).toBe(2);
    await waitFor(async () => expect(await sendButton()).toHaveAttribute('aria-disabled', 'false'));
  });

  it('says so when the email counts cannot be loaded, and loads them on a retry', async () => {
    server.use(
      http.get(REFERENCES_URL, () => HttpResponse.json({ error: 'down' }, { status: 503 }), {
        once: true,
      })
    );
    const user = renderPanel();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't load the request emails for these references."
    );
    expect(querySendButton()).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await sendButton()).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('updating a check by hand', () => {
  it('starts from the saved status and stops further sends once it is completed', async () => {
    summaries = [{ ...samSummary, status: 'contacted', sendCount: 1 }];
    const user = renderPanel();
    await screen.findByText('1 of 3');

    await user.click(screen.getByRole('button', { name: 'Update this check' }));
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('contacted');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'Completed');
    await user.click(screen.getByRole('button', { name: 'Update Reference' }));

    expect(
      await screen.findByText('This check is finished, so a request cannot be sent.')
    ).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
    expect(querySendButton()).not.toBeInTheDocument();
  });
});
