import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import ConversionFunnelChart from './ConversionFunnelChart';

// jsdom has no layout, so give the bars and labels the widths a 300px-wide card would produce:
// a bar is its percentage of 300px, and every count label is 24px wide.
const CARD_WIDTH = 300;
const LABEL_WIDTH = 24;

const STAGES = [
  { stage: 'Submitted', conversionRate: 100, applicationsCount: 120 },
  { stage: 'Reviewing', conversionRate: 60, applicationsCount: 72 },
  { stage: 'Approved', conversionRate: 3, applicationsCount: 4 },
];

describe('ConversionFunnelChart count labels', () => {
  const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');

  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.dataset.testid === 'funnel-bar-label') {
          return LABEL_WIDTH;
        }
        if (this.dataset.testid === 'funnel-bar-fill') {
          return (parseFloat(this.style.width) / 100) * CARD_WIDTH;
        }
        return 0;
      },
    });
  });

  afterEach(() => {
    if (originalOffsetWidth) {
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth);
    }
  });

  const placementOf = (count: string) =>
    screen
      .getAllByTestId('funnel-bar-label')
      .find(label => label.textContent === count)
      ?.getAttribute('data-placement');

  it('keeps the count inside a bar that is wide enough for it', () => {
    render(<ConversionFunnelChart data={STAGES} />);

    expect(placementOf('120')).toBe('inside');
    expect(placementOf('72')).toBe('inside');
  });

  it('puts the count to the right of a bar that is narrower than the count', () => {
    render(<ConversionFunnelChart data={STAGES} />);

    expect(placementOf('4')).toBe('outside');
  });
});
