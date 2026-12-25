export const STYLES = `
:host{display:block}
*{box-sizing:border-box}
/* all:initial stops the host page's inherited text-align, letter-spacing, text-transform, etc. */
.ads{all:initial;display:block;box-sizing:border-box;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--ads-bg);color:var(--ads-text);padding:16px}
.ads[hidden]{display:none}
.ads ul{list-style:none;margin:0;padding:0;display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr))}
.card{display:flex;flex-direction:column;height:100%;color:inherit;text-decoration:none;border:1px solid var(--ads-text);border-top:4px solid var(--ads-ring);border-radius:8px;overflow:hidden;background:var(--ads-bg)}
.card:hover .name{text-decoration:underline}
.card:focus-visible{outline:3px solid var(--ads-ring);outline-offset:3px}
.media{display:block;aspect-ratio:4/3;background:var(--ads-ring);opacity:1;overflow:hidden}
.media.empty{background:transparent;border-bottom:1px solid var(--ads-text)}
.media img{display:block;width:100%;height:100%;object-fit:cover}
.body{display:flex;flex-direction:column;gap:4px;padding:12px;flex:1}
.name{font-size:18px;font-weight:700;overflow-wrap:anywhere}
.details{font-size:14px;text-transform:capitalize}
.desc{font-size:14px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.cta{margin-top:auto;overflow-wrap:anywhere;padding-top:8px;font-weight:700;color:var(--ads-accent)}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.msg{margin:0;padding:16px;text-align:center}
.msg:empty{display:none}
@media (forced-colors:active){.card{border-color:CanvasText}}
`;

// Constructed stylesheet, so a host page's `style-src` CSP (no 'unsafe-inline') does not block it.
export const adoptStyles = (root: ShadowRoot): void => {
  if ('adoptedStyleSheets' in root && typeof CSSStyleSheet !== 'undefined') {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(STYLES);
      root.adoptedStyleSheets = [sheet];
      return;
    } catch {
      // Fall through to a <style> element.
    }
  }
  const style = root.ownerDocument.createElement('style');
  style.textContent = STYLES;
  root.prepend(style);
};
