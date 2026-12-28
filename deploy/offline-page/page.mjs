// Self-contained: while this shows, nothing else on the site can be loaded.
// Colours and type mirror deploy/gateway/landing/styles.css.
export const OFFLINE_PAGE = `<!doctype html>
<html lang="en-GB">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="refresh" content="30" />
    <title>Back in a few minutes — Adopt Don't Shop</title>
    <style>
      :root {
        --primary: #e11d48;
        --text: #1f2937;
        --muted: #4b5563;
        --bg: #fffaf5;
        --serif: 'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif;
        color-scheme: light dark;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --primary: #fb7185;
          --text: #f3f4f6;
          --muted: #d1d5db;
          --bg: #111827;
        }
      }
      body {
        box-sizing: border-box;
        min-height: 100vh;
        margin: 0;
        padding: 1.5rem;
        display: flex;
        flex-direction: column;
        background: var(--bg);
        color: var(--text);
        font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
        line-height: 1.6;
      }
      .brand {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        width: 100%;
        max-width: 38rem;
        margin: 0 auto;
        font-family: var(--serif);
        font-size: 1.25rem;
        font-weight: 700;
      }
      .brand svg {
        width: 1.75rem;
        height: 1.75rem;
        fill: var(--primary);
        transform: rotate(-12deg);
      }
      main {
        flex: 1;
        display: flex;
        flex-direction: column;
        justify-content: center;
        width: 100%;
        max-width: 38rem;
        margin: 0 auto;
      }
      h1 {
        margin: 0 0 1.5rem;
        font-family: var(--serif);
        font-size: clamp(2.25rem, 7vw, 3.5rem);
        line-height: 1.1;
        letter-spacing: -0.02em;
        text-wrap: balance;
      }
      main p {
        margin: 0;
        color: var(--muted);
        font-size: 1.1875rem;
      }
    </style>
  </head>
  <body>
    <p class="brand">
      <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">
        <ellipse cx="16" cy="21" rx="7.5" ry="6" />
        <ellipse cx="6.5" cy="13.5" rx="3" ry="4" />
        <ellipse cx="12.5" cy="7.5" rx="3" ry="4" />
        <ellipse cx="19.5" cy="7.5" rx="3" ry="4" />
        <ellipse cx="25.5" cy="13.5" rx="3" ry="4" />
      </svg>
      Adopt Don't Shop
    </p>
    <main>
      <h1>We'll be back in a few minutes</h1>
      <p>The site is offline for a moment. This page checks again every 30 seconds, so you can leave it open.</p>
    </main>
  </body>
</html>
`;
