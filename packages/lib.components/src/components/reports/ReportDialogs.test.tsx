import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DrillDownModal } from './DrillDownModal';
import { DEFAULT_PRESETS, WidgetPicker } from './WidgetPicker';

describe('DrillDownModal', () => {
  it('shows its title and content in a modal dialog', () => {
    render(
      <DrillDownModal title='Adoptions in May' onClose={() => undefined}>
        <p>Row detail</p>
      </DrillDownModal>
    );
    expect(screen.getByRole('dialog', { name: 'Adoptions in May' })).toBeInTheDocument();
    expect(screen.getByText('Row detail')).toBeInTheDocument();
  });

  it('closes with the close button and with Escape', async () => {
    const onClose = vi.fn();
    render(
      <DrillDownModal title='Detail' onClose={onClose}>
        <p>Body</p>
      </DrillDownModal>
    );
    await userEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('WidgetPicker', () => {
  it('lists the presets in a modal dialog named "Add a widget"', () => {
    render(<WidgetPicker onAdd={() => undefined} onClose={() => undefined} />);
    expect(screen.getByRole('dialog', { name: 'Add a widget' })).toBeInTheDocument();
    expect(screen.getAllByTestId(/^widget-preset-/)).toHaveLength(DEFAULT_PRESETS.length);
  });

  it('adds the chosen preset', async () => {
    const onAdd = vi.fn();
    render(<WidgetPicker onAdd={onAdd} onClose={() => undefined} />);
    await userEvent.click(screen.getByTestId(`widget-preset-${DEFAULT_PRESETS[0].id}`));
    expect(onAdd).toHaveBeenCalledWith(DEFAULT_PRESETS[0]);
  });

  it('closes with the Close button and with Escape', async () => {
    const onClose = vi.fn();
    render(<WidgetPicker onAdd={() => undefined} onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
