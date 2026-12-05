import '@testing-library/jest-dom';
import { readFileSync } from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DataTable } from './DataTable';

const columns = [{ key: 'name', label: 'Name' }];
const rows = [
  { id: 'r1', name: 'Bea' },
  { id: 'r2', name: 'Ada' },
];

describe('DataTable selection checkbox tap target', () => {
  it('wraps the select-all and row checkboxes in a label that is the tap target', () => {
    render(
      <DataTable
        columns={columns}
        rows={rows}
        selectable
        selectedIds={[]}
        onSelectionChange={vi.fn()}
      />
    );
    for (const checkbox of screen.getAllByRole('checkbox')) {
      expect(checkbox.closest('label')).not.toBeNull();
    }
  });

  it('toggles a row when the tap target around the checkbox is clicked', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    render(
      <DataTable
        columns={columns}
        rows={rows}
        selectable
        selectedIds={[]}
        onSelectionChange={onSelectionChange}
      />
    );
    const checkbox = screen.getByRole('checkbox', { name: 'Select row r1' });
    const target = checkbox.closest('label');
    expect(target).not.toBeNull();
    await user.click(target as HTMLElement);
    expect(onSelectionChange).toHaveBeenCalledWith(['r1']);
  });

  it('does not trigger the row click when the tap target is used', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn();
    render(
      <DataTable
        columns={columns}
        rows={rows}
        selectable
        selectedIds={[]}
        onSelectionChange={vi.fn()}
        onRowClick={onRowClick}
      />
    );
    const target = screen.getByRole('checkbox', { name: 'Select row r1' }).closest('label');
    await user.click(target as HTMLElement);
    expect(onRowClick).not.toHaveBeenCalled();
  });
});

// Vanilla-extract styles are stubbed in jsdom, so the sizing rule is checked in the style source.
describe('DataTable checkbox tap target sizing', () => {
  it('makes the label at least the touch target size on narrow screens', () => {
    const css = readFileSync(path.resolve(__dirname, './DataTable.css.ts'), 'utf8');
    expect(css).toMatch(
      /export const checkboxTarget = style\(\{[\s\S]*media\.down\('md'\)[\s\S]*minWidth: vars\.size\.touchTarget[\s\S]*minHeight: vars\.size\.touchTarget/
    );
  });
});
