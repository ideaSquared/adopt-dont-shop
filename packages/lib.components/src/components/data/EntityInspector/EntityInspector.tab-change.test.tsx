import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { EntityInspector } from './EntityInspector';

const tabs = [
  { id: 'overview', label: 'Overview', content: <div>Overview body</div> },
  { id: 'edit', label: 'Edit', content: <div>Edit body</div> },
  { id: 'activity', label: 'Activity', content: <div>Activity body</div> },
];

describe('EntityInspector onTabChange', () => {
  it('reports the id of the tab the user clicks', async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();
    render(<EntityInspector header={<h3>X</h3>} tabs={tabs} onTabChange={onTabChange} />);

    await user.click(screen.getByRole('tab', { name: 'Edit' }));

    expect(onTabChange).toHaveBeenCalledTimes(1);
    expect(onTabChange).toHaveBeenCalledWith('edit');
  });

  it('reports tabs reached with the arrow keys', async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();
    render(<EntityInspector header={<h3>X</h3>} tabs={tabs} onTabChange={onTabChange} />);

    await user.click(screen.getByRole('tab', { name: 'Overview' }));
    onTabChange.mockClear();
    await user.keyboard('{ArrowRight}');

    expect(onTabChange).toHaveBeenCalledWith('edit');
  });

  it('is not called for the initial tab', () => {
    const onTabChange = vi.fn();
    render(
      <EntityInspector
        header={<h3>X</h3>}
        tabs={tabs}
        defaultTabId='edit'
        onTabChange={onTabChange}
      />
    );

    expect(onTabChange).not.toHaveBeenCalled();
  });

  it('is not called when the already-active tab is clicked again', async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();
    render(<EntityInspector header={<h3>X</h3>} tabs={tabs} onTabChange={onTabChange} />);

    await user.click(screen.getByRole('tab', { name: 'Overview' }));

    expect(onTabChange).not.toHaveBeenCalled();
  });

  it('is not called when resetTabsOnKeyChange resets the tab', async () => {
    const user = userEvent.setup();
    const onTabChange = vi.fn();
    const { rerender } = render(
      <EntityInspector
        header={<h3>X</h3>}
        tabs={tabs}
        resetTabsOnKeyChange='a'
        onTabChange={onTabChange}
      />
    );
    await user.click(screen.getByRole('tab', { name: 'Activity' }));
    onTabChange.mockClear();

    rerender(
      <EntityInspector
        header={<h3>X</h3>}
        tabs={tabs}
        resetTabsOnKeyChange='b'
        onTabChange={onTabChange}
      />
    );

    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    expect(onTabChange).not.toHaveBeenCalled();
  });

  it('leaves the tab uncontrolled: it still switches without the prop and with it', async () => {
    const user = userEvent.setup();
    render(<EntityInspector header={<h3>X</h3>} tabs={tabs} onTabChange={vi.fn()} />);

    await user.click(screen.getByRole('tab', { name: 'Activity' }));

    expect(screen.getByText('Activity body')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
  });
});
