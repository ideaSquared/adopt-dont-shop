import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const toasterProps = vi.hoisted(() => vi.fn());

vi.mock('@adopt-dont-shop/lib.components', () => ({
  Toaster: (props: { mobileBottomOffset?: string }) => {
    toasterProps(props);
    return null;
  },
}));

import { AppToaster, PINNED_BAR_CLEARANCE } from './AppToaster';

describe('AppToaster', () => {
  // On a phone the Toaster stacks toasts full width at the bottom, which is exactly where the
  // review dialog, the pet form and the settings Save bar pin their buttons. The stack has to
  // start above the tallest of those bars (the dialog footer is 85px) or a toast covers the
  // buttons for its whole life.
  it('lifts phone toasts above the pinned action bars', () => {
    render(<AppToaster />);

    expect(toasterProps).toHaveBeenCalledWith({ mobileBottomOffset: PINNED_BAR_CLEARANCE });
  });

  it('clears the tallest pinned bar (85px)', () => {
    const rem = Number.parseFloat(PINNED_BAR_CLEARANCE);

    expect(PINNED_BAR_CLEARANCE.endsWith('rem')).toBe(true);
    expect(rem * 16).toBeGreaterThanOrEqual(85);
  });
});
