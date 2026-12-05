import '@testing-library/jest-dom';
import { readFileSync } from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react';
import { ReportBuilder } from './ReportBuilder';
import type { ReportRendererWidget } from './ReportRenderer';

vi.mock('../charts/MetricCard', () => ({ MetricCard: () => <div /> }));

const source = readFileSync(path.resolve(__dirname, './ReportBuilder.css.ts'), 'utf8');
const block = (name: string): string =>
  source.match(new RegExp(`export const ${name} = style\\(\\{[\\s\\S]*?\\n\\}\\);`))?.[0] ?? '';

const widget: ReportRendererWidget = {
  id: 'w1',
  title: 'Active users',
  chartType: 'metric-card',
  metric: 'user',
  position: { x: 0, y: 0, w: 1, h: 1 },
  options: { valueKey: 'v', label: 'Active users' },
};

describe('ReportBuilder phone layout', () => {
  it('stacks the controls above the preview on narrow screens', () => {
    expect(block('layout')).toMatch(/media\.down\('md'\)[\s\S]*gridTemplateColumns:\s*'1fr'/);
  });

  it('gives the widget row and column buttons a 44px tap target on narrow screens', () => {
    for (const name of ['widgetActionButton', 'columnsButton']) {
      expect(block(name)).toMatch(/media\.down\('md'\)/);
      expect(block(name)).toMatch(/minHeight:\s*vars\.size\.touchTarget/);
    }
  });

  it('keeps widget meta text at the theme small size rather than 11px', () => {
    expect(block('widgetMeta')).not.toMatch(/11px/);
  });

  it('applies the tap target class to move up, move down and remove', () => {
    const tsx = readFileSync(path.resolve(__dirname, './ReportBuilder.tsx'), 'utf8');
    expect(tsx.match(/styles\.widgetActionButton/g)).toHaveLength(3);
  });

  it('still renders the widget controls', () => {
    render(
      <ReportBuilder
        config={{ layout: { columns: 2 }, widgets: [widget], filters: {} }}
        onChange={() => undefined}
      />
    );
    for (const name of ['Move up', 'Move down', 'Remove widget']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
  });
});
