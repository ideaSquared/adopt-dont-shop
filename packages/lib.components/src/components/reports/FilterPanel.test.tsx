import '@testing-library/jest-dom';
import { readFileSync } from 'fs';
import path from 'path';
import { fireEvent, render, screen } from '@testing-library/react';
import { FilterPanel } from './FilterPanel';

describe('reports FilterPanel', () => {
  it('reports a changed start date', () => {
    const onChange = vi.fn();
    render(<FilterPanel value={{}} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-05-01' } });
    expect(onChange).toHaveBeenCalledWith({ startDate: new Date('2026-05-01') });
  });

  it('reports a changed grouping and clears it with the blank option', () => {
    const onChange = vi.fn();
    render(<FilterPanel value={{ groupBy: 'week' }} onChange={onChange} />);
    fireEvent.change(screen.getByLabelText('Group by'), { target: { value: 'month' } });
    expect(onChange).toHaveBeenLastCalledWith({ groupBy: 'month' });
    fireEvent.change(screen.getByLabelText('Group by'), { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith({ groupBy: undefined });
  });

  it('renders the extra fields slot', () => {
    render(<FilterPanel value={{}} onChange={() => undefined} extraFields={<span>Rescue</span>} />);
    expect(screen.getByText('Rescue')).toBeInTheDocument();
  });
});

// Vanilla-extract styles are stubbed in jsdom, so the phone sizing rules are
// checked against the style source.
describe('reports FilterPanel phone sizing', () => {
  const css = readFileSync(path.resolve(__dirname, './FilterPanel.css.ts'), 'utf8');

  it('uses 16px text and a 44px height for the inputs on narrow screens', () => {
    expect(css).toMatch(
      /export const input = style\(\{[\s\S]*media\.down\('md'\)[\s\S]*fontSize: vars\.typography\.size\.base[\s\S]*minHeight: vars\.size\.touchTarget/
    );
  });

  it('is no longer styled with inline style objects', () => {
    const tsx = readFileSync(path.resolve(__dirname, './FilterPanel.tsx'), 'utf8');
    expect(tsx).not.toMatch(/React\.CSSProperties/);
    expect(tsx).not.toMatch(/style=\{/);
  });
});
