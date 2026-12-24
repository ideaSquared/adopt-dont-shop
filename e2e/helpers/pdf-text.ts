/**
 * The text a signed agreement PDF shows. The PDF writes glyph ids as `<hex> Tj` when it embeds
 * Noto Sans, and each font carries a table that maps those ids back to characters (the same table a
 * PDF viewer uses to search and copy). Reads only PDFs that embed the font: text drawn with the
 * built-in font is written differently and is left out.
 */
export function embeddedFontText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const characterByGlyph = new Map(
    Array.from(raw.matchAll(/^<([0-9a-f]{4})><([0-9a-f]{4})>$/gim)).map(
      ([, glyph = '', code = '']) => [glyph.toLowerCase(), String.fromCharCode(parseInt(code, 16))]
    )
  );
  const lines = Array.from(raw.matchAll(/<([0-9a-f]+)>\s*Tj/gi)).map(([, glyphs = '']) =>
    (glyphs.match(/.{4}/g) ?? [])
      .map(glyph => characterByGlyph.get(glyph.toLowerCase()) ?? '\ufffd')
      .join('')
  );
  return lines.join('\n');
}
