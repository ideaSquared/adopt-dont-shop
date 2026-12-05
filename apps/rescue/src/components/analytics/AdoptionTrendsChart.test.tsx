import React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AdoptionTrendsChart from './AdoptionTrendsChart';

const stubContainerWidth = (width: number) => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.callback(
          [{ target, contentRect: { width } } as unknown as ResizeObserverEntry],
          this as unknown as ResizeObserver
        );
      }
      unobserve() {}
      disconnect() {}
    }
  );
};

const THIRTY_DAYS = Array.from({ length: 30 }, (_, i) => ({
  date: `2026-06-${String(i + 1).padStart(2, '0')}`,
  count: i % 7,
}));

describe('AdoptionTrendsChart', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('draws at the width of its card so labels keep their real size on a phone', () => {
    stubContainerWidth(320);
    const { container } = render(<AdoptionTrendsChart data={THIRTY_DAYS} height={300} />);

    expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 0 320 300');
  });

  it('shows fewer date labels when the card is narrow', () => {
    stubContainerWidth(320);
    const narrow = render(<AdoptionTrendsChart data={THIRTY_DAYS} />);
    const narrowCount = narrow.container.querySelectorAll('text').length;
    narrow.unmount();

    stubContainerWidth(800);
    const wide = render(<AdoptionTrendsChart data={THIRTY_DAYS} />);
    const wideCount = wide.container.querySelectorAll('text').length;

    expect(narrowCount).toBeLessThan(wideCount);
  });

  it('labels each point with a day-first date', () => {
    const { container } = render(
      <AdoptionTrendsChart
        data={[
          { date: '2026-06-01', count: 2 },
          { date: '2026-06-15', count: 5 },
        ]}
      />
    );

    const labels = Array.from(container.querySelectorAll('text')).map(node => node.textContent);
    expect(labels).toContain('1 Jun');
    expect(labels).toContain('15 Jun');
  });

  it('shows an empty state when there is no data', () => {
    render(<AdoptionTrendsChart data={[]} />);
    expect(screen.getByText('No trend data available')).toBeInTheDocument();
  });
});
