import { describe, expect, it } from 'vitest';

import { renderEmailLayout } from './layout.js';

describe('renderEmailLayout', () => {
  it('wraps the message in a branded document with a heading and the paragraphs', () => {
    const html = renderEmailLayout({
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
      heading: 'H',
      paragraphs: ['P'],
      action: { label: 'Verify my email address', url: 'https://example.com/verify?token=a&b=c' },
    });

    expect(html).toMatch(
      /<a href="https:\/\/example.com\/verify\?token=a&amp;b=c"[^>]*>Verify my email address<\/a>/
    );
    expect(html).toContain('#E11D48');
    // The one link is the button: the fallback address is text, not a second link.
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('copy and paste this address');
  });

  it('carries no link at all when there is no action', () => {
    const html = renderEmailLayout({ heading: 'H', paragraphs: ['P'] });

    expect(html).not.toContain('<a ');
    expect(html).not.toContain('copy and paste');
  });

  it('shows footnotes after the action', () => {
    const html = renderEmailLayout({
      heading: 'H',
      paragraphs: ['P'],
      footnotes: ['This link can only be used once.'],
    });

    expect(html).toMatch(/<p[^>]*>This link can only be used once.<\/p>/);
  });

  it('escapes every value it is given', () => {
    const html = renderEmailLayout({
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
