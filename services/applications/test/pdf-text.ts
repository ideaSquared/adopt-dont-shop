// Recovers the readable text of a jsPDF document without a PDF parser. Content streams are
// uncompressed and hold one string per text operator, in one of two forms:
//   (escaped text) Tj   the built-in font, encoded as Windows-1252
//   <glyph ids> Tj      an embedded font, mapped back to text by its ToUnicode table
export const pdfText = (bytes: Uint8Array): string => {
  const raw = Buffer.from(bytes).toString('latin1');

  // Both weights of the embedded font number their glyphs alike, so one merged table serves both.
  const unicodeByGlyph = new Map(
    Array.from(raw.matchAll(/beginbfchar\n([\s\S]*?)\nendbfchar/g)).flatMap(([, table]) =>
      Array.from(table.matchAll(/<(\w{4})><(\w{4})>/g)).map(
        ([, glyph, unicode]) => [glyph, String.fromCharCode(parseInt(unicode, 16))] as const
      )
    )
  );
  const fromGlyphs = (hex: string): string =>
    (hex.match(/.{4}/g) ?? []).map(glyph => unicodeByGlyph.get(glyph) ?? '\ufffd').join('');

  const fromLiteral = (literal: string): string => {
    // jsPDF escapes non-ASCII bytes as octal (\222); undo that, then any other backslash escape.
    const unescaped = literal
      .replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)))
      .replace(/\\(.)/g, '$1');
    return new TextDecoder('windows-1252').decode(Buffer.from(unescaped, 'latin1'));
  };

  return Array.from(raw.matchAll(/(?:\(((?:\\.|[^\\)])*)\)|<([0-9a-f]+)>)\s*Tj/g))
    .map(([, literal, hex]) => (hex === undefined ? fromLiteral(literal) : fromGlyphs(hex)))
    .join('\n');
};
