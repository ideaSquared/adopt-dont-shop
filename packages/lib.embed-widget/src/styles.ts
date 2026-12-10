// Constructed stylesheet, so a host page's `style-src` CSP (no 'unsafe-inline') does not block it.
export const STYLES = `
:host{display:block;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
*{box-sizing:border-box}
.ads{background:var(--ads-bg);color:var(--ads-text);padding:16px}
.ads ul{list-style:none;margin:0;padding:0;display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr))}
.card{display:flex;flex-direction:column;height:100%;color:inherit;text-decoration:none;border:1px solid var(--ads-text);border-top:4px solid var(--ads-ring);border-radius:8px;overflow:hidden;background:var(--ads-bg)}
.card:hover .name{text-decoration:underline}
.card:focus-visible{outline:3px solid var(--ads-ring);outline-offset:3px}
.media{display:block;aspect-ratio:4/3;background:var(--ads-ring);opacity:1;overflow:hidden}
.media.empty{background:transparent;border-bottom:1px solid var(--ads-text)}
.media img{display:block;width:100%;height:100%;object-fit:cover}
.body{display:flex;flex-direction:column;gap:4px;padding:12px;flex:1}
.name{font-size:1.125rem;font-weight:700;overflow-wrap:anywhere}
.details{font-size:.875rem;text-transform:capitalize}
.desc{font-size:.875rem;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.cta{margin-top:auto;padding-top:8px;font-weight:700;color:var(--ads-accent)}
.sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.msg{margin:0;padding:16px;text-align:center}
.msg:empty{display:none}
@media (forced-colors:active){.card{border-color:CanvasText}}
`;
