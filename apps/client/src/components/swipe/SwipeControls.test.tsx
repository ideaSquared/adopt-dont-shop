import { describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { render, screen } from '@/test-utils/render';
import { SwipeControls } from './SwipeControls';

describe('SwipeControls', () => {
  it('shows a visible text label under each action so no hover tooltip is needed', () => {
    render(<SwipeControls onAction={vi.fn()} onUndo={vi.fn()} canUndo />);

    ['Undo', 'Pass', 'Super like', 'Like', 'Details'].forEach(label => {
      expect(screen.getByText(label)).toBeVisible();
    });
  });

  it('still reports the chosen action', async () => {
    const onAction = vi.fn();
    render(<SwipeControls onAction={onAction} />);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Like this pet' }));

    expect(onAction).toHaveBeenCalledWith('like');
  });
});
