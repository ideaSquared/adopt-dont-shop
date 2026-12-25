import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_WIDGET_COLOURS, findContrastProblems, renderWidgetPreview } from './preview';

const WHITE = '#ffffff';
const BLACK = '#000000';

const mount = () => {
  const host = document.createElement('div');
  document.body.append(host);
  return host;
};

const container = (host: Element) => {
  const node = host.shadowRoot?.querySelector<HTMLElement>('.ads');
  if (!node) {
    throw new Error('no preview');
  }
  return node;
};

afterEach(() => document.body.replaceChildren());

describe('the settings page preview', () => {
  it('draws example pets as the widget does', () => {
    const host = mount();
    renderWidgetPreview(host, DEFAULT_WIDGET_COLOURS);

    const names = [...container(host).querySelectorAll('a.card .name')].map((n) => n.textContent);
    expect(names).toEqual(['Biscuit', 'Mittens']);
  });

  it('replaces the colours when drawn again, without a second copy of the pets', () => {
    const host = mount();
    renderWidgetPreview(host, DEFAULT_WIDGET_COLOURS);
    renderWidgetPreview(host, { primary: '#ffff00', background: BLACK, text: WHITE });

    expect(host.shadowRoot?.querySelectorAll('ul')).toHaveLength(1);
    expect(container(host).style.getPropertyValue('--ads-bg')).toBe(BLACK);
    expect(container(host).style.getPropertyValue('--ads-accent')).toBe('#ffff00');
  });

  it('shows the default colours in place of unreadable ones, as visitors would see', () => {
    const host = mount();
    renderWidgetPreview(host, { primary: '#e11d48', background: '#eeeeee', text: '#dddddd' });

    expect(container(host).style.getPropertyValue('--ads-bg')).toBe(
      DEFAULT_WIDGET_COLOURS.background
    );
  });
});

describe('contrast problems', () => {
  it('finds none in the default colours', () => {
    expect(findContrastProblems(DEFAULT_WIDGET_COLOURS)).toEqual({ text: false, primary: false });
  });

  it('flags text that is hard to read, even when the text is the default colour', () => {
    const colours = { ...DEFAULT_WIDGET_COLOURS, background: '#333333' };

    expect(findContrastProblems(colours).text).toBe(true);
  });

  it('flags a main colour that is too faint for links', () => {
    const colours = { primary: '#ffff00', background: WHITE, text: BLACK };

    expect(findContrastProblems(colours)).toEqual({ text: false, primary: true });
  });

  it('accepts upper-case colours', () => {
    expect(
      findContrastProblems({ primary: '#AA0000', background: '#FFFFFF', text: '#1F2937' })
    ).toEqual({ text: false, primary: false });
  });
});
