import { act, render } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Modal } from './Modal';

const VAR = '--modal-pinned-footer-height';
const published = () => document.documentElement.style.getPropertyValue(VAR);

// jsdom has no ResizeObserver or layout: a controllable stand-in.
type Observed = { element: Element; callback: ResizeObserverCallback; disconnected: boolean };
let observers: Observed[] = [];

const installResizeObserver = () => {
  observers = [];
  class FakeResizeObserver {
    private readonly entry: Observed;
    constructor(callback: ResizeObserverCallback) {
      this.entry = { element: document.body, callback, disconnected: false };
      observers.push(this.entry);
    }
    observe(element: Element) {
      this.entry.element = element;
    }
    unobserve() {}
    disconnect() {
      this.entry.disconnected = true;
    }
  }
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
};

/** Reports a new size for the observed footer that sits inside `dialog`. */
const resizeFooterOf = (dialog: HTMLElement, height: number) => {
  const observed = observers.find(o => !o.disconnected && dialog.contains(o.element));
  if (!observed) {
    throw new Error('no live observer on that dialog footer');
  }
  act(() => {
    observed.callback(
      [
        { target: observed.element, borderBoxSize: [{ blockSize: height, inlineSize: 390 }] },
      ] as unknown as ResizeObserverEntry[],
      {} as ResizeObserver
    );
  });
};

const dialogByLabel = (label: string): HTMLElement => {
  const dialog = document.querySelector<HTMLElement>(`[data-testid="${label}"]`);
  if (!dialog) {
    throw new Error(`no dialog ${label}`);
  }
  return dialog;
};

const renderModal = (props: Partial<React.ComponentProps<typeof Modal>> = {}) =>
  render(
    <Modal
      isOpen
      onClose={vi.fn()}
      title='Reply'
      fullScreenOnPhones
      footer={<button>Send</button>}
      data-testid='modal'
      {...props}
    >
      body
    </Modal>
  );

describe('Modal publishes its pinned footer height', () => {
  beforeEach(installResizeObserver);
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.style.removeProperty(VAR);
  });

  it('sets the height on the document root as soon as the footer is measured', () => {
    renderModal();
    resizeFooterOf(dialogByLabel('modal'), 306);
    expect(published()).toBe('306px');
  });

  it('follows the footer as it grows and shrinks', () => {
    renderModal();
    const dialog = dialogByLabel('modal');
    resizeFooterOf(dialog, 306);
    resizeFooterOf(dialog, 85);
    expect(published()).toBe('85px');
  });

  it('clears the height when the modal closes', () => {
    const { rerender } = renderModal();
    resizeFooterOf(dialogByLabel('modal'), 306);

    rerender(
      <Modal
        isOpen={false}
        onClose={vi.fn()}
        title='Reply'
        fullScreenOnPhones
        footer={<button>Send</button>}
      >
        body
      </Modal>
    );

    expect(published()).toBe('');
  });

  it('clears the height and stops observing when the modal unmounts', () => {
    const { unmount } = renderModal();
    resizeFooterOf(dialogByLabel('modal'), 306);
    unmount();
    expect(published()).toBe('');
    expect(observers.every(o => o.disconnected)).toBe(true);
  });

  it('publishes nothing for a modal that is not full screen on phones', () => {
    renderModal({ fullScreenOnPhones: false });
    expect(observers).toHaveLength(0);
    expect(published()).toBe('');
  });

  it('publishes nothing for a modal without a footer', () => {
    renderModal({ footer: undefined });
    expect(observers).toHaveLength(0);
    expect(published()).toBe('');
  });

  it('does not break where ResizeObserver is unavailable', () => {
    vi.unstubAllGlobals();
    expect(() => renderModal()).not.toThrow();
    expect(published()).toBe('');
  });
});

describe('with several modals open, the top-most wins', () => {
  beforeEach(installResizeObserver);
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.style.removeProperty(VAR);
  });

  const Stack = ({ showInner, innerFooter }: { showInner: boolean; innerFooter: boolean }) => (
    <>
      <Modal
        isOpen
        onClose={vi.fn()}
        title='Outer'
        fullScreenOnPhones
        footer={<button>Outer</button>}
        data-testid='outer'
      >
        body
      </Modal>
      <Modal
        isOpen={showInner}
        onClose={vi.fn()}
        title='Inner'
        fullScreenOnPhones
        footer={innerFooter ? <button>Inner</button> : undefined}
        data-testid='inner'
      >
        body
      </Modal>
    </>
  );

  it('publishes the later modal, then falls back to the one beneath when it closes', () => {
    const { rerender } = render(<Stack showInner={false} innerFooter />);
    resizeFooterOf(dialogByLabel('outer'), 100);
    expect(published()).toBe('100px');

    rerender(<Stack showInner innerFooter />);
    resizeFooterOf(dialogByLabel('inner'), 200);
    expect(published()).toBe('200px');

    // The lower modal resizing does not override the top one.
    resizeFooterOf(dialogByLabel('outer'), 120);
    expect(published()).toBe('200px');

    rerender(<Stack showInner={false} innerFooter />);
    expect(published()).toBe('120px');
  });

  it('publishes nothing while the top-most modal has no pinned footer', () => {
    const { rerender } = render(<Stack showInner={false} innerFooter={false} />);
    resizeFooterOf(dialogByLabel('outer'), 100);
    expect(published()).toBe('100px');

    rerender(<Stack showInner innerFooter={false} />);
    expect(published()).toBe('');

    rerender(<Stack showInner={false} innerFooter={false} />);
    expect(published()).toBe('100px');
  });
});
