import { describe, expect, it } from 'vitest';

import { renderEmailLayout, wrapAuthoredEmailHtml } from './layout.js';

describe('renderEmailLayout', () => {
  it('wraps the message in a branded document with a heading and the paragraphs', () => {
    const html = renderEmailLayout({
      siteUrl: 'https://example.com/',
      heading: 'Verify your email address',
      paragraphs: ['Hello Ada,', 'Please confirm your address.'],
    });

    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('Adopt');
    expect(html).toMatch(/<h1[^>]*>Verify your email address<\/h1>/);
    expect(html).toMatch(/<p[^>]*>Hello Ada,<\/p>/);
    expect(html).toMatch(/<p[^>]*>Please confirm your address.<\/p>/);
  });

  it('renders the action as a button in the brand colour, with the address as a fallback', () => {
    const html = renderEmailLayout({
      siteUrl: 'https://example.com/',
      heading: 'H',
      paragraphs: ['P'],
      action: { label: 'Verify my email address', url: 'https://example.com/verify?token=a&b=c' },
    });

    expect(html).toMatch(
      /<a href="https:\/\/example.com\/verify\?token=a&amp;b=c"[^>]*>Verify my email address<\/a>/
    );
    expect(html).toContain('#E11D48');
    // The fallback address is text, not a link: the button, then the two footer links.
    expect(html.match(/<a /g)).toHaveLength(3);
    expect(html.indexOf('Verify my email address')).toBeLessThan(html.indexOf('Privacy policy'));
    expect(html).toContain('copy and paste this address');
  });

  it('links to the privacy policy and the terms, and shows the company details', () => {
    const html = renderEmailLayout({
      siteUrl: 'https://example.com/',
      heading: 'H',
      paragraphs: ['P'],
    });

    expect(html).toMatch(/<a href="https:\/\/example.com\/privacy"[^>]*>Privacy policy<\/a>/);
    expect(html).toMatch(/<a href="https:\/\/example.com\/terms"[^>]*>Terms and conditions<\/a>/);
    expect(html).toMatch(/registered in England and Wales/);
  });

  it('carries only the footer links when there is no action', () => {
    const html = renderEmailLayout({
      siteUrl: 'https://example.com/',
      heading: 'H',
      paragraphs: ['P'],
    });

    expect(html.match(/<a /g)).toHaveLength(2);
    expect(html).not.toContain('copy and paste');
  });

  it('shows footnotes after the action', () => {
    const html = renderEmailLayout({
      siteUrl: 'https://example.com/',
      heading: 'H',
      paragraphs: ['P'],
      footnotes: ['This link can only be used once.'],
    });

    expect(html).toMatch(/<p[^>]*>This link can only be used once.<\/p>/);
  });

  it('escapes every value it is given', () => {
    const html = renderEmailLayout({
      siteUrl: 'https://example.com/',
      heading: '<b>H</b>',
      paragraphs: ['<script>x</script>'],
      action: { label: '<i>go</i>', url: 'https://example.com/"><script>' },
      footnotes: ['<img>'],
    });

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<i>');
    expect(html).not.toContain('<img>');
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('wrapAuthoredEmailHtml', () => {
  it('puts authored markup, unescaped, inside the branded document with the footer', () => {
    const html = wrapAuthoredEmailHtml({
      siteUrl: 'https://example.com',
      subject: 'News',
      html: '<p>Hi <strong>Jane</strong></p>',
    });

    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<p>Hi <strong>Jane</strong></p>');
    expect(html).toContain('#E11D48');
    expect(html).toContain('href="https://example.com/privacy"');
    expect(html).toContain('<title>News</title>');
  });

  it('escapes the plain-text subject where it is reused as the <title>', () => {
    const html = wrapAuthoredEmailHtml({
      siteUrl: 'https://example.com',
      subject: `Paws & Claws </title><script>x</script> "q"`,
      html: '<p>Hi</p>',
    });

    expect(html).toContain(
      '<title>Paws &amp; Claws &lt;/title&gt;&lt;script&gt;x&lt;/script&gt; &quot;q&quot;</title>'
    );
    expect(html).not.toContain('<script>');
  });

  it('takes only the body of a whole authored document, so documents are not nested', () => {
    const html = wrapAuthoredEmailHtml({
      siteUrl: 'https://example.com',
      subject: 'News',
      html: '<!DOCTYPE html><html><head><title>Old</title></head><body class="x"><p>Hi</p></body></html>',
    });

    expect(html).toContain('<p>Hi</p>');
    expect(html.match(/<html/g)).toHaveLength(1);
    expect(html.match(/<body/g)).toHaveLength(1);
    expect(html).not.toContain('Old');
  });
});
