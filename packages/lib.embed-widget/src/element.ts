import { parseFeed } from './feed';
import { renderList } from './render';
import { toSafeUrl } from './safe-url';
import { STYLES } from './styles';
import { themeVariables } from './theme';

export const TAG_NAME = 'ads-pets';

type View =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'feed'; feed: NonNullable<ReturnType<typeof parseFeed>> };

const MESSAGES = {
  loading: 'Loading pets\u2026',
  empty: 'No pets are available for adoption right now. Please check back soon.',
  error: 'Sorry, we could not load the pets. Please try again later.',
} as const;

const feedUrl = (apiOrigin: string, rescueId: string): string =>
  `${apiOrigin}/api/v1/public/rescues/${encodeURIComponent(rescueId)}/widget-pets`;

// `<ads-pets data-rescue="…">`. `defaultOrigin` is where the script was loaded from: the platform
// host, which also serves `/api`. `data-api` overrides it (staging, local development).
export const createAdsPetsElement = (defaultOrigin: string) =>
  class AdsPetsElement extends HTMLElement {
    static observedAttributes = ['data-rescue', 'data-api'];

    readonly #root = this.attachShadow({ mode: 'open' });
    readonly #container = this.ownerDocument.createElement('div');
    // Both regions exist before they get text, which is what makes screen readers announce them.
    readonly #status = this.ownerDocument.createElement('p');
    readonly #alert = this.ownerDocument.createElement('p');
    #request: AbortController | null = null;
    #queued = false;

    constructor() {
      super();
      this.#container.className = 'ads';
      this.#status.className = 'msg';
      this.#status.setAttribute('role', 'status');
      this.#alert.className = 'msg';
      this.#alert.setAttribute('role', 'alert');
      this.#adoptStyles();
      this.#root.append(this.#container);
    }

    connectedCallback() {
      this.#schedule();
    }

    disconnectedCallback() {
      this.#request?.abort();
    }

    attributeChangedCallback(_name: string, before: string | null, after: string | null) {
      if (before !== after) {
        this.#schedule();
      }
    }

    // A parsed element is upgraded with one attributeChangedCallback per attribute and then
    // connectedCallback, all in one task: one microtask turns those into a single request.
    #schedule() {
      if (this.#queued) {
        return;
      }
      this.#queued = true;
      queueMicrotask(() => {
        this.#queued = false;
        if (this.isConnected) {
          void this.#load();
        }
      });
    }

    #adoptStyles() {
      const doc = this.ownerDocument;
      if ('adoptedStyleSheets' in this.#root && typeof CSSStyleSheet !== 'undefined') {
        try {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(STYLES);
          this.#root.adoptedStyleSheets = [sheet];
          return;
        } catch {
          // Fall through to a <style> element.
        }
      }
      const style = doc.createElement('style');
      style.textContent = STYLES;
      this.#root.prepend(style);
    }

    #show(view: View) {
      const doc = this.ownerDocument;
      this.#status.textContent = '';
      this.#alert.textContent = '';
      this.#container.replaceChildren();
      this.#container.removeAttribute('style');

      if (view.kind === 'hidden') {
        this.#container.hidden = true;
        return;
      }
      this.#container.hidden = false;
      this.#container.append(this.#status, this.#alert);

      if (view.kind === 'loading') {
        this.#status.textContent = MESSAGES.loading;
        return;
      }
      if (view.kind === 'error') {
        this.#alert.textContent = MESSAGES.error;
        return;
      }
      Object.entries(themeVariables(view.feed.theme)).forEach(([name, value]) =>
        this.#container.style.setProperty(name, value)
      );
      if (view.feed.pets.length === 0) {
        this.#status.textContent = MESSAGES.empty;
        return;
      }
      this.#container.append(renderList(doc, view.feed.pets));
    }

    async #load() {
      this.#request?.abort();
      const request = new AbortController();
      this.#request = request;

      const rescueId = this.getAttribute('data-rescue')?.trim();
      const origin = this.#origin();
      if (!rescueId || !origin) {
        this.#show({ kind: 'hidden' });
        return;
      }

      this.#show({ kind: 'loading' });
      try {
        const response = await fetch(feedUrl(origin, rescueId), {
          credentials: 'omit',
          headers: { accept: 'application/json' },
          signal: request.signal,
        });
        if (request.signal.aborted) {
          return;
        }
        // The feed answers one 404 for every rescue that is unknown or has embedding off: show nothing.
        if (response.status === 404) {
          this.#show({ kind: 'hidden' });
          return;
        }
        const feed = response.ok ? parseFeed(await response.json(), origin) : null;
        if (request.signal.aborted) {
          return;
        }
        this.#show(feed ? { kind: 'feed', feed } : { kind: 'error' });
      } catch {
        if (!request.signal.aborted) {
          this.#show({ kind: 'error' });
        }
      }
    }

    #origin(): string | null {
      const url = toSafeUrl(this.getAttribute('data-api') ?? defaultOrigin, defaultOrigin);
      return url ? new URL(url).origin : null;
    }
  };

export const defineAdsPets = (defaultOrigin: string): void => {
  if (!customElements.get(TAG_NAME)) {
    customElements.define(TAG_NAME, createAdsPetsElement(defaultOrigin));
  }
};
