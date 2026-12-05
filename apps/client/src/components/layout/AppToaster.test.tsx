import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const toasterProps = vi.hoisted(() => vi.fn());

vi.mock('@adopt-dont-shop/lib.components/theme', () => ({
  vars: { size: { bottomNav: 'var(--size-bottom-nav)' } },
}));

vi.mock('@adopt-dont-shop/lib.components', () => ({
  Toaster: (props: { mobileBottomOffset?: string }) => {
    toasterProps(props);
    return null;
  },
}));

import { AppToaster } from './AppToaster';

describe('AppToaster', () => {
  // The client has a fixed bottom tab bar on phones, and the Toaster stacks toasts at the bottom
  // there, so it must be lifted by the tab bar's height or toasts sit behind it.
  it('lifts phone toasts by the bottom tab bar height', () => {
    render(<AppToaster />);
    expect(toasterProps).toHaveBeenCalledWith({ mobileBottomOffset: 'var(--size-bottom-nav)' });
  });
});
