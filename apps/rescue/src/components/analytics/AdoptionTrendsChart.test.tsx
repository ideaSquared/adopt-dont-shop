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

  it('centres a single day in the plot area', () => {
    stubContainerWidth(320);
    const { container } = render(<AdoptionTrendsChart data={[THIRTY_DAYS[0]]} />);

    // The plot runs from x=50 to x=300 after axis padding.
    expect(container.querySelector('circle')).toHaveAttribute('cx', '175');
    expect(container.querySelector('svg')?.innerHTML).not.toMatch(/NaN|Infinity/);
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

  describe('y axis', () => {
    // padding.top is 20 and the plot is 240 tall at the default 300px height
    const PLOT_TOP = 20;
    const PLOT_BOTTOM = 260;
    const COUNTS = [1, 3, 0, 2, 5, 4, 2, 6];
    const week = (counts: number[]) =>
      counts.map((count, i) => ({ date: `2026-06-${String(i + 1).padStart(2, '0')}`, count }));

    const gridLineYs = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('line')).map(line => Number(line.getAttribute('y1')));

    it('draws every grid line inside the plot, so no label spills over the card heading', () => {
      const { container } = render(<AdoptionTrendsChart data={week(COUNTS)} />);

      gridLineYs(container).forEach(y => {
        expect(y).toBeGreaterThanOrEqual(PLOT_TOP);
        expect(y).toBeLessThanOrEqual(PLOT_BOTTOM);
      });
    });

    it('puts the highest axis label at the top of the plot and no label above the data', () => {
      const { container } = render(<AdoptionTrendsChart data={week(COUNTS)} />);

      const values = Array.from(container.querySelectorAll('text'))
        .map(node => node.textContent ?? '')
        .filter(text => /^\d+$/.test(text))
        .map(Number);
      expect(values).toEqual([0, 2, 4, 6]);
      expect(Math.min(...gridLineYs(container))).toBe(PLOT_TOP);
    });

    it('still draws a finite chart when every day has no adoptions', () => {
      const { container } = render(<AdoptionTrendsChart data={week([0, 0, 0, 0])} />);

      container.querySelectorAll('path').forEach(path => {
        expect(path.getAttribute('d')).not.toContain('NaN');
      });
      gridLineYs(container).forEach(y => expect(Number.isFinite(y)).toBe(true));
    });
  });
});
