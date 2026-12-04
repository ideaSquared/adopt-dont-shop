// The one HTML shell every code-built email uses: a cream page, a white card
// with a rose brand band, a heading, the message, an optional button and a
// footer.
//
// Mail clients ignore stylesheets and CSS variables, so the design tokens are
// written out as literal values and inlined on each element, and the structure
// is tables. The values mirror packages/lib.components/src/styles/colors.ts
// (the `normal` theme): change them there first, then here.
//
// Everything passed in is escaped here. The action button is the first link
// in the document; the only others are the privacy policy and terms links in
// the footer, so a notice email with no action carries no link into the app.

import { escapeHtml } from './escape-html.js';

const APP_NAME = "Adopt Don't Shop";

// TODO: placeholder. UK business emails must show the company's registered
// name, number, place of registration and registered office. Replace this with
// the real details before these emails go to real people.
const COMPANY_DETAILS =
  '[Company name] is registered in England and Wales, company number [number]. Registered office: [address].';

const COLOR = {
  primary: '#E11D48',
  primaryHover: '#BE123C',
  body: '#FAF7F2',
  surface: '#FFFFFF',
  border: '#E2E8F0',
  textPrimary: '#1E293B',
  textSecondary: '#475569',
  onPrimary: '#FFFFFF',
};

const FONT_SANS =
  "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const FONT_DISPLAY = `Fredoka, ${FONT_SANS}`;

export type EmailLayoutInput = {
  // Client app origin: the privacy policy and terms links in the footer point here.
  siteUrl: string;
  heading: string;
  paragraphs: string[];
  // Rendered as the button. The address is repeated below it as plain text for
  // clients that do not show the button.
  action?: { label: string; url: string };
  // Smaller, quieter lines after the action: expiry, "you can ignore this".
  footnotes?: string[];
};

const paragraph = (line: string): string =>
  `<p style="margin:0 0 16px;font-size:16px;line-height:1.625;color:${COLOR.textSecondary};">${escapeHtml(line)}</p>`;

const footnote = (line: string): string =>
  `<p style="margin:0 0 8px;font-size:14px;line-height:1.5;color:${COLOR.textSecondary};">${escapeHtml(line)}</p>`;

const button = (action: { label: string; url: string }): string =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;"><tr>` +
  `<td bgcolor="${COLOR.primary}" style="border-radius:8px;background:${COLOR.primary};background-image:linear-gradient(135deg,${COLOR.primary} 0%,${COLOR.primaryHover} 100%);">` +
  `<a href="${escapeHtml(action.url)}" style="display:inline-block;padding:14px 28px;font-family:${FONT_SANS};font-size:16px;font-weight:600;line-height:1.25;color:${COLOR.onPrimary};text-decoration:none;border-radius:8px;">${escapeHtml(action.label)}</a>` +
  `</td></tr></table>`;

const linkFallback = (url: string): string =>
  `<div style="margin:0 0 24px;padding:12px 16px;background:${COLOR.body};border:1px solid ${COLOR.border};border-radius:8px;font-size:14px;line-height:1.5;color:${COLOR.textSecondary};">` +
  `If the button does not work, copy and paste this address into your browser:<br>` +
  `<span style="color:${COLOR.textPrimary};word-break:break-all;">${escapeHtml(url)}</span>` +
  `</div>`;

const FOOTER_STYLE = `margin:8px 0 0;font-family:${FONT_SANS};font-size:12px;line-height:1.5;color:${COLOR.textSecondary};`;

const footerLink = (siteUrl: string, path: string, label: string): string =>
  `<a href="${escapeHtml(`${siteUrl.replace(/\/+$/, '')}${path}`)}" style="color:${COLOR.textSecondary};text-decoration:underline;">${label}</a>`;

// The document around the card's content: page, card, brand band and footer.
// `contentHtml` is trusted markup: callers escape or own what they pass.
const renderShell = (parts: { siteUrl: string; title: string; contentHtml: string }): string =>
  [
    '<!DOCTYPE html>',
    '<html lang="en-GB">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light">',
    `<title>${escapeHtml(parts.title)}</title>`,
    '</head>',
    `<body style="margin:0;padding:0;background:${COLOR.body};font-family:${FONT_SANS};">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.body}" style="background:${COLOR.body};">`,
    '<tr><td align="center" style="padding:32px 16px;">',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:${COLOR.surface};border:1px solid ${COLOR.border};border-radius:16px;overflow:hidden;">`,
    // Brand band: the wordmark in white on the primary rose.
    `<tr><td bgcolor="${COLOR.primary}" style="padding:24px 32px;background:${COLOR.primary};background-image:linear-gradient(135deg,${COLOR.primary} 0%,${COLOR.primaryHover} 100%);font-family:${FONT_DISPLAY};font-size:22px;line-height:1;letter-spacing:-0.005em;color:${COLOR.onPrimary};">`,
    '<span style="font-weight:700;">Adopt</span><span style="font-weight:600;">DontShop</span>',
    '</td></tr>',
    `<tr><td style="padding:32px;font-family:${FONT_SANS};font-size:16px;line-height:1.625;color:${COLOR.textSecondary};">`,
    parts.contentHtml,
    '</td></tr>',
    '</table>',
    `<p style="${FOOTER_STYLE}margin-top:24px;">Sent by ${escapeHtml(APP_NAME)}</p>`,
    `<p style="${FOOTER_STYLE}">${footerLink(parts.siteUrl, '/privacy', 'Privacy policy')} &middot; ${footerLink(parts.siteUrl, '/terms', 'Terms and conditions')}</p>`,
    `<p style="${FOOTER_STYLE}">${escapeHtml(COMPANY_DETAILS)}</p>`,
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('');

export const renderEmailLayout = (input: EmailLayoutInput): string =>
  renderShell({
    siteUrl: input.siteUrl,
    title: input.heading,
    contentHtml: [
      `<h1 style="margin:0 0 24px;font-family:${FONT_DISPLAY};font-size:24px;font-weight:600;line-height:1.25;color:${COLOR.textPrimary};">${escapeHtml(input.heading)}</h1>`,
      ...input.paragraphs.map(paragraph),
      ...(input.action ? [button(input.action), linkFallback(input.action.url)] : []),
      ...(input.footnotes ?? []).map(footnote),
      `<p style="margin:24px 0 0;padding-top:24px;border-top:1px solid ${COLOR.border};font-size:16px;line-height:1.5;color:${COLOR.textPrimary};">The ${escapeHtml(APP_NAME)} team</p>`,
    ].join(''),
  });

// An email whose HTML somebody wrote: a stored template or a message an admin
// composed. The markup goes into the card as it is, so it gets the same brand
// band and footer as every other email. A whole document is reduced to the
// inside of its <body> first, so it is not nested inside ours.
const BODY_RE = /<body[^>]*>([\s\S]*)<\/body>/i;

export const wrapAuthoredEmailHtml = (input: {
  siteUrl: string;
  subject: string;
  html: string;
}): string =>
  renderShell({
    siteUrl: input.siteUrl,
    title: input.subject,
    contentHtml: BODY_RE.exec(input.html)?.[1] ?? input.html,
  });
