import { afterEach, describe, expect, it, vi } from 'vitest';
import { within } from '@testing-library/react';
import { renderWithProviders, screen } from '../../test-utils';
import PlanComparison from './PlanComparison';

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

describe('PlanComparison on a phone', () => {
  it('shows one card per plan instead of a table', () => {
    pretendToBeAPhone();
    renderWithProviders(<PlanComparison />);

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const cards = within(
      screen.getByRole('list', { name: 'What each plan includes' })
    ).getAllByRole('listitem');
    expect(cards).toHaveLength(3);
    expect(within(cards[0]).getByRole('heading', { name: 'Free' })).toBeInTheDocument();
    expect(within(cards[1]).getByRole('heading', { name: 'Growth' })).toBeInTheDocument();
    expect(within(cards[2]).getByRole('heading', { name: 'Professional' })).toBeInTheDocument();
  });

  it("lists each plan's limits on its own card", () => {
    pretendToBeAPhone();
    renderWithProviders(<PlanComparison />);

    const cards = screen.getAllByRole('listitem');
    expect(cards[0]).toHaveTextContent(/Team members\s*Up to 5/);
    expect(cards[1]).toHaveTextContent(/Team members\s*Up to 15/);
    expect(cards[2]).toHaveTextContent(/Team members\s*Unlimited/);
    expect(cards[0]).toHaveTextContent(/Analytics\s*Not included/);
    expect(cards[1]).toHaveTextContent(/Analytics\s*Included/);
    expect(cards[0]).toHaveTextContent(/Pets you can list at once\s*Up to/);
  });

  it('marks only the current plan as "Your plan"', () => {
    pretendToBeAPhone();
    renderWithProviders(<PlanComparison currentPlan="growth" />);

    const cards = screen.getAllByRole('listitem');
    expect(within(cards[1]).getByText('Your plan')).toBeInTheDocument();
    expect(screen.getAllByText('Your plan')).toHaveLength(1);
  });

  it('marks no plan when none is current', () => {
    pretendToBeAPhone();
    renderWithProviders(<PlanComparison />);

    expect(screen.queryByText('Your plan')).not.toBeInTheDocument();
  });
});

describe('PlanComparison on a wide screen', () => {
  it('keeps the side-by-side table', () => {
    renderWithProviders(<PlanComparison currentPlan="free" />);

    expect(screen.getByRole('table', { name: 'What each plan includes' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'What each plan includes' })).not.toBeInTheDocument();
  });
});
