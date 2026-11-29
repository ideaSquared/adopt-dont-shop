import { describe, expect, it } from 'vitest';
import { shouldShowDevPanel } from './shouldShowDevPanel';

describe('shouldShowDevPanel', () => {
  it('shows the dev login panel under the Vite dev server', () => {
    expect(shouldShowDevPanel({ DEV: true })).toBe(true);
  });

  it('hides it in the end-to-end stack, so it cannot cover the UI under test', () => {
    expect(shouldShowDevPanel({ DEV: true, VITE_E2E: 'true' })).toBe(false);
  });

  it('never shows it in a production build', () => {
    expect(shouldShowDevPanel({ DEV: false })).toBe(false);
    expect(shouldShowDevPanel({ DEV: false, VITE_E2E: 'false' })).toBe(false);
  });

  it('shows it when VITE_E2E is set to anything other than true', () => {
    expect(shouldShowDevPanel({ DEV: true, VITE_E2E: '' })).toBe(true);
    expect(shouldShowDevPanel({ DEV: true, VITE_E2E: 'false' })).toBe(true);
  });
});
