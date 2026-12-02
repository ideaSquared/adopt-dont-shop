import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import PageSection from './PageSection';

describe('PageSection', () => {
  it('exposes a named region with its title as a level-2 heading and its content inside', () => {
    render(
      <PageSection title="Your team" description="Everyone with access to your rescue.">
        <p>Alex</p>
      </PageSection>
    );

    const region = screen.getByRole('region', { name: 'Your team' });
    expect(
      within(region).getByRole('heading', { level: 2, name: 'Your team' })
    ).toBeInTheDocument();
    expect(within(region).getByText('Everyone with access to your rescue.')).toBeInTheDocument();
    expect(within(region).getByText('Alex')).toBeInTheDocument();
  });

  it('omits the subtitle when no description is given', () => {
    render(
      <PageSection title="Common jobs">
        <p>content</p>
      </PageSection>
    );

    expect(screen.getByRole('region', { name: 'Common jobs' }).querySelectorAll('p')).toHaveLength(
      1
    );
  });
});
