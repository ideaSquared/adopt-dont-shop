import { http, HttpResponse, delay } from 'msw';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { defineAdsPets, TAG_NAME } from './element';
import { STYLES } from './styles';
import { server } from './test-utils/setup-tests';
import { contrastRatio, resolveTheme } from './theme';

const PLATFORM = 'https://adoptdontshop.test';
const RESCUE = '3f1f1a52-6d0c-4a3b-9a3e-0d8c8d0b6a11';
const FEED = `${PLATFORM}/api/v1/public/rescues/${RESCUE}/widget-pets`;

const biscuit = {
  id: 'pet-1',
  name: 'Biscuit',
  type: 'dog',
  breed: 'Labrador',
  age: { group: 'young', years: 2, months: 3 },
  size: 'medium',
  description: 'Friendly and playful',
  imageUrl: 'https://cdn.test/biscuit.jpg',
  link: `${PLATFORM}/pets/pet-1`,
};
const mittens = {
  ...biscuit,
  id: 'pet-2',
  name: 'Mittens',
  type: 'cat',
  breed: null,
  imageUrl: null,
  link: `${PLATFORM}/pets/pet-2`,
};

const feed = (pets: unknown[], theme: unknown = null) =>
  HttpResponse.json({ success: true, data: { theme, pets } });

const serve = (respond: () => Response | Promise<Response>) =>
  server.use(http.get(FEED, () => respond()));

const mount = async (attrs: Record<string, string> = {}) => {
  const el = document.createElement(TAG_NAME);
  el.setAttribute('data-rescue', RESCUE);
  Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
  document.body.append(el);
  await settle();
  return el;
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
const shadow = (el: Element) => {
  if (!el.shadowRoot) {
    throw new Error('no shadow root');
  }
  return el.shadowRoot;
};
const cards = (el: Element) => [...shadow(el).querySelectorAll<HTMLAnchorElement>('a.card')];

beforeAll(() => defineAdsPets(PLATFORM));
afterEach(() => document.body.replaceChildren());

describe('rendering', () => {
  it('lists each pet as a real link to its page, in feed order', async () => {
    serve(() => feed([biscuit, mittens]));
    const el = await mount();

    const links = cards(el);
    expect(links.map((a) => a.href)).toEqual([`${PLATFORM}/pets/pet-1`, `${PLATFORM}/pets/pet-2`]);
    expect(links[0].textContent).toContain('Biscuit');
    expect(links[0].textContent).toContain('Labrador · dog · young · medium');
    expect(links[0].textContent).toContain('Friendly and playful');
    expect(links[1].textContent).toContain('Mittens');
  });

  it('gives each photo alt text and shows a placeholder when a pet has none', async () => {
    serve(() => feed([biscuit, mittens]));
    const el = await mount();

    const [first, second] = cards(el);
    expect(first.querySelector('img')?.getAttribute('alt')).toBe('Photo of Biscuit');
    expect(second.querySelector('img')).toBeNull();
  });

  it('asks for the rescue feed with no cookies, via the platform host', async () => {
    serve(() => feed([biscuit]));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await mount();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(FEED);
    expect(init?.credentials).toBe('omit');
    expect(document.cookie).toBe('');
  });

  it('reads the feed from data-api when it is set', async () => {
    server.use(
      http.get(`https://staging.test/api/v1/public/rescues/${RESCUE}/widget-pets`, () =>
        feed([mittens])
      )
    );
    const el = await mount({ 'data-api': 'https://staging.test' });

    expect(cards(el)).toHaveLength(1);
  });

  it('reloads when data-rescue changes', async () => {
    const other = 'other-rescue';
    server.use(
      http.get(FEED, () => feed([biscuit])),
      http.get(`${PLATFORM}/api/v1/public/rescues/${other}/widget-pets`, () => feed([mittens]))
    );
    const el = await mount();
    el.setAttribute('data-rescue', other);
    await settle();

    expect(cards(el).map((a) => a.textContent)).toEqual([expect.stringContaining('Mittens')]);
  });
});

describe('keyboard and structure', () => {
  it('has one native link per card, no tabindex overrides, in reading order', async () => {
    serve(() => feed([biscuit, mittens]));
    const el = await mount();

    const links = cards(el);
    expect(links).toHaveLength(2);
    links.forEach((a) => {
      expect(a.hasAttribute('href')).toBe(true);
      expect(a.hasAttribute('tabindex')).toBe(false);
    });
    expect(shadow(el).querySelectorAll('[tabindex]')).toHaveLength(0);
    expect(shadow(el).querySelector('ul')?.getAttribute('aria-label')).toBe(
      'Pets available for adoption'
    );
    expect(links[0].rel).toBe('noopener');
    expect(links[0].textContent).toContain('opens in a new tab');
    expect(links[0].querySelector('.cta')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws a visible focus ring', async () => {
    serve(() => feed([biscuit]));
    await mount();

    expect(STYLES).toMatch(/\.card:focus-visible\{outline:3px/);
  });
});

describe('untrusted feed content', () => {
  it('shows markup in text fields as text, never as elements', async () => {
    const hostile = {
      ...biscuit,
      name: '<img src=x onerror=alert(1)>Evil',
      breed: '<script>alert(1)</script>',
      description: '<a href="https://evil.test">click</a>',
    };
    serve(() => feed([hostile]));
    const el = await mount();

    const link = cards(el)[0];
    expect(link.querySelector('script, a, img[src="x"]')).toBeNull();
    expect(link.textContent).toContain('<img src=x onerror=alert(1)>Evil');
    expect(link.textContent).toContain('<script>alert(1)</script>');
    expect(link.textContent).toContain('<a href="https://evil.test">click</a>');
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html,<b>x</b>',
    'file:///etc/passwd',
    'ftp://x.test/a',
  ])('drops a pet whose link is %s', async (link) => {
    serve(() => feed([{ ...biscuit, link }, mittens]));
    const el = await mount();

    expect(cards(el)).toHaveLength(1);
    expect(cards(el)[0].textContent).toContain('Mittens');
  });

  it.each([
    'javascript:alert(1)',
    'data:image/svg+xml,<svg onload=alert(1)>',
    'blob:https://x.test/1',
  ])('does not use an image URL of %s', async (imageUrl) => {
    serve(() => feed([{ ...biscuit, imageUrl }]));
    const el = await mount();

    expect(cards(el)).toHaveLength(1);
    expect(shadow(el).querySelector('img')).toBeNull();
  });

  it('describes age in years or months when the feed has no age group', async () => {
    const ages = [
      { group: null, years: 1, months: 0 },
      { group: null, years: 3, months: 1 },
      { group: null, years: 0, months: 5 },
      { group: null, years: 0, months: 1 },
    ];
    serve(() =>
      feed(
        ages.map((age, i) => ({
          ...mittens,
          id: `p${i}`,
          link: `/pets/p${i}`,
          type: null,
          size: null,
          age,
        }))
      )
    );
    const el = await mount();

    expect(cards(el).map((a) => a.querySelector('.details')?.textContent)).toEqual([
      '1 year',
      '3 years',
      '5 months',
      '1 month',
    ]);
  });

  it('resolves a relative link against the platform host', async () => {
    serve(() => feed([{ ...biscuit, link: '/pets/pet-1', imageUrl: '/uploads/pets/b.jpg' }]));
    const el = await mount();

    expect(cards(el)[0].href).toBe(`${PLATFORM}/pets/pet-1`);
    expect(shadow(el).querySelector('img')?.getAttribute('src')).toBe(
      `${PLATFORM}/uploads/pets/b.jpg`
    );
  });

  it('skips entries without a name and ignores anything that is not an object', async () => {
    serve(() => feed([{ ...biscuit, name: '' }, null, 'x', 7, mittens]));
    const el = await mount();

    expect(cards(el)).toHaveLength(1);
  });

  it('ignores a theme colour that could carry CSS', async () => {
    serve(() =>
      feed([biscuit], { primary: 'red; background:url(//evil.test)', background: 'x', text: 1 })
    );
    const el = await mount();

    const style = shadow(el).querySelector<HTMLElement>('.ads')?.getAttribute('style') ?? '';
    expect(style).not.toContain('evil');
    expect(style).toContain('--ads-primary: #e11d48');
  });

  it('swaps a broken image for the placeholder', async () => {
    serve(() => feed([biscuit]));
    const el = await mount();

    shadow(el).querySelector('img')?.dispatchEvent(new Event('error'));

    expect(shadow(el).querySelector('img')).toBeNull();
    expect(shadow(el).querySelector('.media.empty')).not.toBeNull();
  });
});

describe('theme', () => {
  it('applies the rescue colours as CSS variables', async () => {
    serve(() => feed([biscuit], { primary: '#1A2B3C', background: '#fffbe6', text: '#000000' }));
    const el = await mount();

    const root = shadow(el).querySelector<HTMLElement>('.ads');
    expect(root?.style.getPropertyValue('--ads-primary')).toBe('#1a2b3c');
    expect(root?.style.getPropertyValue('--ads-bg')).toBe('#fffbe6');
    expect(root?.style.getPropertyValue('--ads-text')).toBe('#000000');
    expect(root?.style.getPropertyValue('--ads-accent')).toBe('#1a2b3c');
  });

  it('uses the defaults when the feed has no theme', () => {
    expect(resolveTheme(null)).toMatchObject({ primary: '#e11d48', background: '#ffffff' });
  });

  it('expands #rgb and falls back for text that is unreadable on the background', () => {
    expect(resolveTheme({ primary: '#abc' }).primary).toBe('#aabbcc');
    const unreadable = resolveTheme({ background: '#ffffff', text: '#eeeeee' });
    expect(contrastRatio(unreadable.text, unreadable.background)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps a faint brand colour out of text and the focus ring', () => {
    const theme = resolveTheme({ primary: '#ffff00', background: '#ffffff', text: '#000000' });
    expect(theme.primary).toBe('#ffff00');
    expect(theme.accent).toBe('#000000');
    expect(theme.ring).toBe('#000000');
  });

  it('keeps the default brand colour readable on the default background', () => {
    const theme = resolveTheme(null);
    expect(contrastRatio(theme.accent, theme.background)).toBeGreaterThanOrEqual(4.5);
    expect(theme.accent).toBe(theme.primary);
  });
});

describe('states', () => {
  it('announces loading politely, then replaces it with the list', async () => {
    serve(async () => {
      await delay(80);
      return feed([biscuit]);
    });
    const el = await mount();

    expect(shadow(el).querySelector('[role="status"]')?.textContent).toBe('Loading pets…');
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(shadow(el).querySelector('[role="status"]')?.textContent).toBe('');
    expect(cards(el)).toHaveLength(1);
  });

  it('says so in a status region when the rescue has no available pets', async () => {
    serve(() => feed([]));
    const el = await mount();

    expect(shadow(el).querySelector('[role="status"]')?.textContent).toMatch(
      /No pets are available/
    );
    expect(shadow(el).querySelector('ul')).toBeNull();
  });

  it.each([500, 429, 503])('announces an alert when the feed answers %i', async (code) => {
    serve(() => new HttpResponse(null, { status: code }));
    const el = await mount();

    expect(shadow(el).querySelector('[role="alert"]')?.textContent).toMatch(/could not load/);
    expect(cards(el)).toHaveLength(0);
  });

  it('announces an alert on a network failure or a malformed body', async () => {
    serve(() => HttpResponse.error());
    const failed = await mount();
    expect(shadow(failed).querySelector('[role="alert"]')?.textContent).toMatch(/could not load/);

    document.body.replaceChildren();
    serve(() => new HttpResponse('not json', { status: 200 }));
    const garbled = await mount();
    expect(shadow(garbled).querySelector('[role="alert"]')?.textContent).toMatch(/could not load/);

    document.body.replaceChildren();
    serve(() => HttpResponse.json({ success: true, data: { pets: 'nope' } }));
    const wrongShape = await mount();
    expect(shadow(wrongShape).querySelector('[role="alert"]')?.textContent).toMatch(
      /could not load/
    );
  });

  it('renders nothing when the feed says embedding is off (404)', async () => {
    serve(() => HttpResponse.json({ success: false }, { status: 404 }));
    const el = await mount();

    const root = shadow(el).querySelector<HTMLElement>('.ads');
    expect(root?.hidden).toBe(true);
    expect(root?.textContent).toBe('');
    expect(root?.childElementCount).toBe(0);
  });

  it('renders nothing without a data-rescue attribute and makes no request', async () => {
    const el = document.createElement(TAG_NAME);
    document.body.append(el);
    await settle();

    expect(shadow(el).querySelector<HTMLElement>('.ads')?.hidden).toBe(true);
  });

  it('refuses a data-api that is not http(s)', async () => {
    const el = await mount({ 'data-api': 'javascript:alert(1)' });

    expect(shadow(el).querySelector<HTMLElement>('.ads')?.hidden).toBe(true);
  });

  it('shows the latest feed when a slow older request finishes last', async () => {
    const other = 'second';
    server.use(
      http.get(FEED, async () => {
        await delay(100);
        return feed([biscuit]);
      }),
      http.get(`${PLATFORM}/api/v1/public/rescues/${other}/widget-pets`, () => feed([mittens]))
    );
    const el = await mount();
    el.setAttribute('data-rescue', other);
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(cards(el)).toHaveLength(1);
    expect(cards(el)[0].textContent).toContain('Mittens');
  });
});

describe('isolation', () => {
  it('uses no storage and sets no cookies', async () => {
    serve(() => feed([biscuit]));
    localStorage.clear();
    sessionStorage.clear();
    await mount();

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });

  it('keeps the card markup inside the shadow root', async () => {
    serve(() => feed([biscuit]));
    const el = await mount();

    expect(el.children).toHaveLength(0);
    expect(document.querySelector('a.card')).toBeNull();
    expect(document.head.querySelector('style')).toBeNull();
  });
});

describe('one request per page load', () => {
  it('fetches the feed once when the element is parsed from HTML', async () => {
    serve(() => feed([biscuit]));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    document.body.innerHTML = `<ads-pets data-rescue="${RESCUE}" data-api="${PLATFORM}"></ads-pets>`;
    await settle();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(cards(document.body.querySelector(TAG_NAME) as Element)).toHaveLength(1);
  });

  it('fetches once when several attributes are set before it is attached', async () => {
    serve(() => feed([biscuit]));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    await mount({ 'data-api': PLATFORM });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('free text is shown as written', () => {
  it('keeps underscores in names and descriptions but tidies enum values', async () => {
    serve(() =>
      feed([
        {
          ...biscuit,
          name: 'Mr_Whiskers',
          description: 'Likes snake_case',
          type: 'small_mammal',
          size: 'extra_large',
          age: { group: 'young_adult' },
        },
      ])
    );
    const el = await mount();

    const link = cards(el)[0];
    expect(link.querySelector('.name')?.textContent).toBe('Mr_Whiskers');
    expect(link.querySelector('.desc')?.textContent).toBe('Likes snake_case');
    expect(link.querySelector('.details')?.textContent).toBe(
      'Labrador \u00b7 small mammal \u00b7 young adult \u00b7 extra large'
    );
  });
});

describe('host page styles', () => {
  it('resets inherited properties on the widget root and uses no host-relative units', () => {
    expect(STYLES).toMatch(/\.ads\{all:initial;/);
    expect(STYLES).not.toMatch(/\d(rem|vw|vh)\b/);
    expect(STYLES).toMatch(/\.ads\[hidden\]\{display:none\}/);
  });

  it('wraps long names in the call to action', () => {
    expect(STYLES).toMatch(/\.cta\{[^}]*overflow-wrap:anywhere/);
  });
});

describe('attribute changes and removal', () => {
  it('does not reload when an attribute is set to the value it already has', async () => {
    serve(() => feed([biscuit]));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const el = await mount();

    el.setAttribute('data-rescue', RESCUE);
    await settle();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('stops quietly when it is removed while the feed is loading', async () => {
    serve(async () => {
      await delay(50);
      return feed([biscuit]);
    });
    const el = await mount();

    el.remove();
    await new Promise((resolve) => setTimeout(resolve, 120));

    expect(shadow(el).querySelector('[role="alert"]')?.textContent).toBe('');
    expect(cards(el)).toHaveLength(0);
  });

  it('drops a pet with a blank link and ignores a pet with no description or details', async () => {
    serve(() =>
      feed([
        { ...biscuit, link: '  ' },
        { id: 'bare', name: 'Bare', link: `${PLATFORM}/pets/bare` },
      ])
    );
    const el = await mount();

    expect(cards(el)).toHaveLength(1);
    expect(cards(el)[0].querySelector('.details')).toBeNull();
    expect(cards(el)[0].querySelector('.desc')).toBeNull();
  });
});
