import '@testing-library/jest-dom';
import { readFileSync } from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react';
import { ReportRenderer, type ReportRendererWidget } from './ReportRenderer';

vi.mock('../charts/MetricCard', () => ({ MetricCard: () => <div data-testid='metric-card' /> }));

const widget = (id: string, w: number): ReportRendererWidget => ({
  id,
  title: id,
  chartType: 'metric-card',
  metric: 'm',
  position: { x: 0, y: 0, w, h: 1 },
  options: { valueKey: 'v', label: id },
});

describe('ReportRenderer layout', () => {
  it('exposes the column count and widget spans as CSS variables, not inline grid rules', () => {
    render(
      <ReportRenderer
        config={{ layout: { columns: 4 }, widgets: [widget('a', 2), widget('b', 9)] }}
        data={{}}
      />
    );
    const grid = screen.getByTestId('report-renderer');
    expect(grid.style.getPropertyValue('--report-columns')).toBe('4');
    expect(grid.style.gridTemplateColumns).toBe('');
    const [first, second] = Array.from(grid.children) as HTMLElement[];
    expect(first.style.getPropertyValue('--report-span')).toBe('2');
    // A span wider than the grid is clamped to the column count.
    expect(second.style.getPropertyValue('--report-span')).toBe('4');
    expect(first.style.gridColumn).toBe('');
  });

  it('collapses to a single column on narrow screens', () => {
    const css = readFileSync(path.resolve(__dirname, './ReportRenderer.css.ts'), 'utf8');
    expect(css).toMatch(/media\.down\('md'\)/);
    expect(css).toMatch(/gridTemplateColumns:\s*'1fr'/);
    expect(css).toMatch(/gridColumn:\s*'1 \/ -1'/);
  });
});
