import { describe, it, expect } from 'vitest';
import { render, screen } from '../../test-utils';
import { LargerScreenNotice } from './LargerScreenNotice';

describe('LargerScreenNotice', () => {
  it('tells the admin the page works best on a larger screen, without blocking it', () => {
    render(
      <div>
        <LargerScreenNotice />
        <button type='button'>Page content</button>
      </div>
    );

    expect(screen.getByRole('note')).toHaveTextContent(/works best on a larger screen/i);
    expect(screen.getByRole('button', { name: 'Page content' })).toBeInTheDocument();
  });
});
