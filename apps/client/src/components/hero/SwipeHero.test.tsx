import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

const logEventMock = vi.fn();

vi.mock('@/hooks/useStatsig', () => ({
  useStatsig: () => ({ logEvent: logEventMock }),
}));

import { SwipeHero } from './SwipeHero';

describe('SwipeHero', () => {
  beforeEach(() => {
    logEventMock.mockClear();
  });

  it('reports which hero button a visitor clicked to Statsig', async () => {
    render(
      <MemoryRouter>
        <SwipeHero />
      </MemoryRouter>
    );

    await userEvent.click(screen.getByRole('link', { name: /start swiping now/i }));
    await userEvent.click(screen.getByRole('link', { name: /browse all pets/i }));

    expect(logEventMock).toHaveBeenCalledWith('hero_cta_clicked', 1, {
      entry_path: 'discover',
      source: 'swipe_hero',
    });
    expect(logEventMock).toHaveBeenCalledWith('hero_cta_clicked', 1, {
      entry_path: 'search',
      source: 'swipe_hero',
    });
  });
});
