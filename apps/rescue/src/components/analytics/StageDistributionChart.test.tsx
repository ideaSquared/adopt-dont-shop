import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import StageDistributionChart from './StageDistributionChart';

const pending = { stage: 'Pending', count: 0, percentage: 0, color: '#ccc' };

describe('StageDistributionChart', () => {
  it('shows the empty state when every stage has zero applications', () => {
    const { container } = render(<StageDistributionChart data={[pending]} />);

    expect(screen.getByText('No data available')).toBeInTheDocument();
    expect(container.querySelector('[stroke-dasharray]')).toBeNull();
  });

  it('draws the distribution when only some stages are empty', () => {
    const approved = { stage: 'Approved', count: 2, percentage: 100, color: '#0c0' };
    const { container } = render(<StageDistributionChart data={[pending, approved]} />);

    expect(container.querySelectorAll('[stroke-dasharray]')).toHaveLength(2);
    expect(container.querySelector('svg')?.innerHTML).not.toMatch(/NaN|Infinity/);
  });
});
