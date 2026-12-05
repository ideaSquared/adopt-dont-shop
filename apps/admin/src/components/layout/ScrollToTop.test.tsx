import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router';
import { act } from 'react';
import { ScrollToTop } from './ScrollToTop';

let navigateTo: (to: string) => void = () => undefined;

const Navigator: React.FC = () => {
  const navigate = useNavigate();
  navigateTo = to => navigate(to);
  return null;
};

const setup = (initial: string) => {
  render(
    <MemoryRouter initialEntries={[initial]}>
      <ScrollToTop />
      <Navigator />
    </MemoryRouter>
  );
};

const go = (to: string) => act(() => navigateTo(to));

describe('ScrollToTop', () => {
  const scrollTo = vi.fn();

  beforeEach(() => {
    scrollTo.mockClear();
    window.scrollTo = scrollTo;
  });

  it('scrolls to the top when moving to a different page', () => {
    setup('/');
    go('/moderation');
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('scrolls to the top when going back from a detail to its list', () => {
    setup('/users/u1');
    go('/users');
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('keeps the position when opening an item from a list', () => {
    setup('/moderation');
    go('/moderation/r1');
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('keeps the position when stepping between items', () => {
    setup('/support/t1');
    go('/support/t2');
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('keeps the position when only the filters change', () => {
    setup('/moderation');
    go('/moderation?status=pending');
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
