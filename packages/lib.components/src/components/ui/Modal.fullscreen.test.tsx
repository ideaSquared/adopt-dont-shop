import '@testing-library/jest-dom';
import { act, render, screen } from '@testing-library/react';
import { readFileSync } from 'fs';
import path from 'path';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Modal } from './Modal';

type FakeViewport = EventTarget & { height: number };

const installVisualViewport = (height: number): FakeViewport => {
  const viewport = Object.assign(new EventTarget(), { height });
  Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
  return viewport;
};

const renderModal = (props: Partial<React.ComponentProps<typeof Modal>> = {}) =>
  render(
    <Modal isOpen onClose={vi.fn()} title='Edit pet' footer={<button>Save</button>} {...props}>
      <input aria-label='Name' />
    </Modal>
  );

describe('Modal fullScreenOnPhones', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, 'visualViewport');
  });

  it('tracks the visible viewport height so the footer clears the on-screen keyboard', () => {
    const viewport = installVisualViewport(700);
    renderModal({ fullScreenOnPhones: true });
    const dialog = screen.getByRole('dialog');
    expect(dialog.style.getPropertyValue('--modal-viewport-height')).toBe('700px');

    viewport.height = 380;
    act(() => {
      viewport.dispatchEvent(new Event('resize'));
    });
    expect(dialog.style.getPropertyValue('--modal-viewport-height')).toBe('380px');
  });

  it('stops listening once the modal closes', () => {
    const viewport = installVisualViewport(700);
    const remove = vi.spyOn(viewport, 'removeEventListener');
    const { unmount } = renderModal({ fullScreenOnPhones: true });
    unmount();
    expect(remove).toHaveBeenCalledWith('resize', expect.any(Function));
  });

  it('is off by default and leaves the dialog untouched', () => {
    installVisualViewport(700);
    renderModal();
    expect(screen.getByRole('dialog').style.getPropertyValue('--modal-viewport-height')).toBe('');
  });

  it('works where visualViewport is unavailable', () => {
    renderModal({ fullScreenOnPhones: true });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it('keeps the footer outside the scrolling body', () => {
    renderModal({ fullScreenOnPhones: true });
    const footerButton = screen.getByRole('button', { name: 'Save' });
    const body = screen.getByLabelText('Name').parentElement;
    expect(body?.contains(footerButton)).toBe(false);
  });
});

// Vanilla-extract styles are stubbed in jsdom, so the phone layout rules are
// checked against the style source.
const source = readFileSync(path.resolve(__dirname, './Modal.css.ts'), 'utf8');
const variant =
  source.match(/fullScreenOnPhones: \{[\s\S]*?\n {4}\},\n {2}\},\n {2}defaultVariants/)?.[0] ?? '';

describe('Modal fullScreenOnPhones styles', () => {
  it('fills the visible viewport below md, ignoring the centred offsets', () => {
    expect(variant).toMatch(/media\.down\('md'\)/);
    expect(variant).toMatch(/width: '100%'/);
    expect(variant).toMatch(/--modal-viewport-height/);
    expect(variant).toMatch(/100dvh/);
    expect(variant).toMatch(/top: 0/);
    expect(variant).toMatch(/bottom: 0/);
    expect(variant).not.toMatch(/100vh/);
    expect(variant).toMatch(/transform: 'none'/);
    expect(variant).toMatch(/animation: 'none'/);
    expect(variant).toMatch(/borderRadius: 0/);
  });

  it('is applied after the centred variant so it wins', () => {
    expect(source.indexOf('fullScreenOnPhones: {')).toBeGreaterThan(source.indexOf('centered: {'));
  });

  it('keeps the header, close button and footer inside the safe areas', () => {
    expect(source).toMatch(/safe-area-inset-top/);
    expect(source).toMatch(/safe-area-inset-bottom/);
    expect(source).toMatch(/export const modalFooterFullScreen/);
    expect(source).toMatch(/export const modalHeaderFullScreen/);
    expect(source).toMatch(/export const closeButtonFullScreen/);
  });
});
