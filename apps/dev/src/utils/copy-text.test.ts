import { afterEach, describe, expect, it, vi } from 'vitest';

import { copyText } from './copy-text';

const setClipboard = (clipboard: Pick<Clipboard, 'writeText'> | undefined) =>
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });

describe('copyText', () => {
  afterEach(() => {
    setClipboard(undefined);
    document.execCommand = undefined as never;
  });

  it('uses the clipboard API on a secure page', async () => {
    const writeText = vi.fn(async () => {});
    setClipboard({ writeText });

    await copyText('hello');

    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('falls back to selecting the text on a plain http page', async () => {
    const execCommand = vi.fn(() => true);
    document.execCommand = execCommand;
    setClipboard(undefined);

    await expect(copyText('hello')).resolves.toBeUndefined();

    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('rejects when neither way of copying works', async () => {
    document.execCommand = vi.fn(() => false);
    setClipboard(undefined);

    await expect(copyText('hello')).rejects.toThrow('Copying is not available');
  });
});
