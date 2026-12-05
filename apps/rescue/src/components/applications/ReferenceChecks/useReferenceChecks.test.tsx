import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@adopt-dont-shop/lib.components';
import { QueryWrapper } from '../../../hooks/query-test-wrapper';
import { useReferenceChecks } from './useReferenceChecks';

const setup = (onReferenceUpdate = vi.fn().mockResolvedValue(undefined)) => {
  const hook = renderHook(() => useReferenceChecks({ onReferenceUpdate }), {
    wrapper: QueryWrapper,
  });
  return { ...hook, onReferenceUpdate };
};

describe('useReferenceChecks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('confirms with a toast and closes the form when a reference is updated', async () => {
    const { result, onReferenceUpdate } = setup();
    act(() => result.current.toggleReferenceForm('ref-1'));

    act(() => result.current.handleReferenceUpdate('ref-1', 'verified', 'Spoke to them'));

    await waitFor(() => expect(result.current.referenceUpdates['ref-1'].showForm).toBe(false));
    expect(onReferenceUpdate).toHaveBeenCalledWith('ref-1', 'verified', 'Spoke to them');
    expect(toast.success).toHaveBeenCalledWith('Reference updated');
  });

  it('shows a plain message with a Retry action when the update fails', async () => {
    const { result } = setup(vi.fn().mockRejectedValue(new Error('Request failed with 500')));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    act(() => result.current.handleReferenceUpdate('ref-1', 'verified', ''));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "We couldn't update this reference. Check your connection and try again.",
        expect.objectContaining({ action: expect.objectContaining({ label: 'Retry' }) })
      )
    );
    expect(toast.success).not.toHaveBeenCalled();
  });
});
