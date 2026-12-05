import { describe, expect, it } from 'vitest';
import userEvent from '@testing-library/user-event';
import { within } from '@testing-library/react';
import { renderWithProviders, screen } from '../test-utils';
import PricingPage from './PricingPage';

describe('PricingPage', () => {
  it('shows what each plan includes without marking any as current', () => {
    renderWithProviders(<PricingPage />);

    expect(
      screen.getByRole('heading', { level: 1, name: 'Plans for rescues' })
    ).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'What each plan includes' });
    expect(within(table).getByRole('columnheader', { name: 'Free' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Growth' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'Professional' })).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /Team members/ })).toHaveTextContent(
      'Up to 5Up to 15Unlimited'
    );
    expect(within(table).getByRole('row', { name: /Analytics/ })).toHaveTextContent(
      'Not includedIncludedIncluded'
    );
    expect(screen.queryByText('Your plan')).not.toBeInTheDocument();
  });

  it('sends a visitor on to register their rescue', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PricingPage />);

    await user.click(screen.getByRole('button', { name: 'Register your rescue' }));

    expect(window.location.pathname).toBe('/register-rescue');
  });
});
