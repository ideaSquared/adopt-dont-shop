/**
 * Visits on the application timeline (#1934, step 7 of #1753): what happened, who recorded it and
 * when, without suggesting that the application's status changed.
 *
 * The timeline goes through the real apiService and MSW, which stands in for the gateway.
 */

import { apiService } from '@adopt-dont-shop/lib.api';
import { within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useApplicationDetails } from '../../../hooks/useApplications';
import { renderWithProviders, screen } from '../../../test-utils';
import { ApplicationTimelineContainer } from './ApplicationTimelineContainer';

const API = 'http://localhost:5000';
const APPLICATION_URL = `${API}/api/v1/applications/app-1`;

const entry = (id: string, fields: Record<string, unknown>) => ({
  id,
  application_id: 'app-1',
  created_at: `2026-01-0${id}T09:00:00.000Z`,
  description: '',
  ...fields,
});

const timeline = [
  entry('1', {
    event_type: 'visit_booked',
    title: 'Meet and greet: booked',
    created_by: 'user-avery',
    visit_type: 'meet_and_greet',
    visit_scheduled_at: '2026-06-14T10:00:00.000Z',
  }),
  entry('2', {
    event_type: 'visit_outcome',
    title: 'Home check: outcome recorded',
    created_by: 'user-vera',
    visit_type: 'home_check',
    visit_scheduled_at: '2026-06-15T10:00:00.000Z',
    visit_outcome: 'conditional',
  }),
  entry('3', {
    event_type: 'visit_cancelled',
    title: 'Home check: cancelled',
    description: 'Visit cancelled',
    created_by: 'user-gone',
    visit_type: 'home_check',
  }),
];

const server = setupServer(
  http.get(APPLICATION_URL, () => HttpResponse.json({ id: 'app-1', status: 'under_review' })),
  http.get(`${APPLICATION_URL}/references`, () => HttpResponse.json({ data: [] })),
  http.get(`${APPLICATION_URL}/home-visits`, () => HttpResponse.json({ visits: [] })),
  http.get(`${APPLICATION_URL}/timeline`, () => HttpResponse.json({ timeline }))
);

beforeAll(() => {
  apiService.updateConfig({ apiUrl: API });
  server.listen({ onUnhandledRequest: 'error' });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const people = new Map([
  ['user-avery', 'Avery Adopter'],
  ['user-vera', 'Vera Volunteer'],
]);

const Harness = () => {
  const details = useApplicationDetails('app-1');
  return (
    <ApplicationTimelineContainer
      timeline={details.timeline}
      people={people}
      onAddTimelineEvent={vi.fn()}
    />
  );
};

const entryFor = async (title: string) => {
  const heading = await screen.findByRole('heading', { level: 4, name: title });
  // The heading sits in the entry's header row; the entry is the element around that row.
  return within(heading.parentElement?.parentElement as HTMLElement);
};

describe('visits on the application timeline', () => {
  it('shows an outcome with who recorded it and when', async () => {
    renderWithProviders(<Harness />);

    const outcome = await entryFor('Home check: outcome recorded');
    expect(outcome.getByText('Outcome: Conditional - Some concerns need addressing')).toBeVisible();
    expect(outcome.getByText('by Vera Volunteer')).toBeInTheDocument();
    expect(outcome.getByText(/2 Jan/)).toBeInTheDocument();
  });

  it('shows a booked meet-and-greet without suggesting a status change', async () => {
    renderWithProviders(<Harness />);

    const booked = await entryFor('Meet and greet: booked');
    expect(booked.getByText(/^Visit time: 14\/06\/2026/)).toBeInTheDocument();
    expect(booked.getByText('by Avery Adopter')).toBeInTheDocument();
    expect(screen.queryByText(/status/i)).not.toBeInTheDocument();
  });

  it('still shows an entry whose author is no longer known', async () => {
    renderWithProviders(<Harness />);

    const cancelled = await entryFor('Home check: cancelled');
    expect(cancelled.getByText('Visit cancelled')).toBeInTheDocument();
    expect(cancelled.getByText('by Unknown')).toBeInTheDocument();
  });
});
