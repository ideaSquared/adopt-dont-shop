// Renders the signed adoption agreement record as a PDF (issue #1952).
//
// Pure: same input, same bytes (the creation date is the signing time, not the wall clock), so the
// handler can hash exactly what it stores. jsPDF runs headless in Node. The template is
// rescue-authored plain text and is drawn as text only, never interpreted as markup.
//
// Not a tagged/accessible PDF (a jsPDF limitation, out of scope for #1952): the in-app text is the
// accessible form and this PDF is the record.
//
// Western European text uses the PDF's built-in font. Text with any other Latin, Greek or Cyrillic
// letter ("Łukasz") uses Noto Sans, embedded in the file (about 180 KB). Anything else makes this
// function throw UnrenderableAgreementTextError rather than store a corrupted, immutable document.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Named import: under Node's ESM loader the default export is the CommonJS module object, not the class.
import { jsPDF } from 'jspdf';

export type AgreementPdfInput = {
  rescueName: string;
  petName: string;
  // Exactly what the adopter typed, trimmed.
  typedName: string;
  title: string;
  // Template body, `{{merge_fields}}` not yet filled.
  body: string;
  versionNumber: number;
  approvedAt: Date;
  approvedBy: string;
  signedAt: Date;
};

export const SIMPLE_SIGNATURE_STATEMENT =
  'Signed electronically by typing a name (simple electronic signature)';

const PAGE_MARGIN = 20;
const BODY_SIZE = 11;
const HEADING_SIZE = 14;
const TITLE_SIZE = 18;
const LINE_HEIGHT = 1.35;

// Read at startup, so a build that is missing the fonts fails to boot rather than failing to sign.
// The same relative path works from src/domain and from the compiled dist/domain.
const readFont = (file: string): string =>
  readFileSync(new URL(`../../assets/fonts/${file}`, import.meta.url), 'base64');

const EMBEDDED_FONT = 'NotoSans';
const EMBEDDED_FONT_FILES = [
  { style: 'normal', file: 'NotoSans-Regular.ttf', data: readFont('NotoSans-Regular.ttf') },
  { style: 'bold', file: 'NotoSans-Bold.ttf', data: readFont('NotoSans-Bold.ttf') },
];

// Characters the standard PDF font draws correctly: printable ASCII, Latin-1, and the Windows-1252
// extras (euro sign, curly quotes, dashes, ellipsis and a few more). Verified against jsPDF's
// output. Anything else would be drawn as the wrong glyph.
const STANDARD_FONT_TEXT =
  /^[\n\t\u0020-\u007e\u00a0-\u00ff\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178]*$/u;

// Characters Noto Sans adds: Latin Extended-A, -B and Additional (Polish, Welsh, Vietnamese...),
// Greek, Cyrillic, and the two apostrophe letters used in names. Combining marks are left out
// because jsPDF does not position them, as are scripts the font lacks. The stored PDF is immutable,
// so other text is refused instead of being altered.
const EMBEDDED_FONT_EXTRAS =
  /[\u0100-\u024f\u02bb\u02bc\u0370-\u0377\u037a-\u037f\u0384-\u038a\u038c\u038e-\u03a1\u03a3-\u03e1\u03f0-\u03ff\u0400-\u0482\u048a-\u052f\u1e00-\u1eff]/gu;

// Canonical (NFC) form, so a name typed with combining marks ("Zoe" + U+0308) is the same
// text as the precomposed one the font can draw.
export const normalizeAgreementText = (text: string): string => text.normalize('NFC');

const isStandardFontText = (text: string): boolean =>
  STANDARD_FONT_TEXT.test(normalizeAgreementText(text));

export const isRenderableAgreementText = (text: string): boolean =>
  isStandardFontText(normalizeAgreementText(text).replace(EMBEDDED_FONT_EXTRAS, ''));

export class UnrenderableAgreementTextError extends Error {
  constructor() {
    super('agreement text contains characters the PDF font cannot display');
  }
}

// Tabs are layout, not text: a fixed run of spaces keeps columns without changing the words.
const toPdfText = (text: string): string => normalizeAgreementText(text).replace(/\t/g, '    ');

// One pass over the template only, so a merge field typed into a name is never expanded.
const fillMergeFields = (text: string, fields: Record<string, string>): string =>
  text.replace(/\{\{(adopter_name|pet_name|rescue_name)\}\}/g, (_, key: string) => fields[key]);

export function renderAgreementPdf(input: AgreementPdfInput): Uint8Array {
  const fields = {
    adopter_name: input.typedName,
    pet_name: input.petName,
    rescue_name: input.rescueName,
  };
  // Template text gets its merge fields filled; the typed name and the pet and rescue names are
  // printed literally.
  const renderTemplate = (text: string): string => toPdfText(fillMergeFields(text, fields));
  const literal = (text: string): string => toPdfText(text);

  const everyText = [
    renderTemplate(input.title),
    renderTemplate(input.body),
    input.typedName,
    input.petName,
    input.rescueName,
  ];
  if (!everyText.every(isRenderableAgreementText)) {
    throw new UnrenderableAgreementTextError();
  }

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const needsEmbeddedFont = !everyText.every(isStandardFontText);
  const fontName = needsEmbeddedFont ? EMBEDDED_FONT : 'helvetica';
  if (needsEmbeddedFont) {
    EMBEDDED_FONT_FILES.forEach(({ style, file, data }) => {
      doc.addFileToVFS(file, data);
      doc.addFont(file, EMBEDDED_FONT, style);
    });
  }
  doc.setCreationDate(input.signedAt);
  // jsPDF stamps a random trailer file id; derive it from the input so the output is reproducible.
  doc.setFileId(
    createHash('sha256')
      .update(`${input.typedName}|${input.signedAt.toISOString()}|${input.versionNumber}`)
      .digest('hex')
      .slice(0, 32)
      .toUpperCase()
  );
  doc.setProperties({ title: renderTemplate(input.title) });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const maxWidth = pageWidth - PAGE_MARGIN * 2;
  let y = PAGE_MARGIN;

  const writeLines = (text: string, size: number, bold: boolean): void => {
    doc.setFont(fontName, bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    const step = size * 0.3528 * LINE_HEIGHT; // pt -> mm
    const lines: string[] = doc.splitTextToSize(text, maxWidth);
    lines.forEach(line => {
      if (y + step > pageHeight - PAGE_MARGIN) {
        doc.addPage();
        y = PAGE_MARGIN;
      }
      doc.text(line, PAGE_MARGIN, y);
      y += step;
    });
  };
  const gap = (mm: number): void => {
    y += mm;
  };

  writeLines(renderTemplate(input.title), TITLE_SIZE, true);
  gap(4);
  writeLines(`Rescue: ${literal(input.rescueName)}`, BODY_SIZE, false);
  writeLines(`Pet: ${literal(input.petName)}`, BODY_SIZE, false);
  writeLines(`Template version ${input.versionNumber}`, BODY_SIZE, false);
  gap(6);

  // Blank-line separated paragraphs; a paragraph that starts with `#` is a heading.
  renderTemplate(input.body)
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(p => p !== '')
    .forEach(paragraph => {
      const heading = /^#+\s*/.exec(paragraph);
      if (heading !== null) {
        writeLines(paragraph.slice(heading[0].length), HEADING_SIZE, true);
      } else {
        writeLines(paragraph, BODY_SIZE, false);
      }
      gap(3);
    });

  gap(6);
  writeLines('Signature record', HEADING_SIZE, true);
  writeLines(`Signed by: ${literal(input.typedName)}`, BODY_SIZE, false);
  writeLines(`Signed at: ${input.signedAt.toISOString()}`, BODY_SIZE, false);
  writeLines(`Application approved at: ${input.approvedAt.toISOString()}`, BODY_SIZE, false);
  writeLines(`Approved by (user id): ${input.approvedBy}`, BODY_SIZE, false);
  gap(2);
  writeLines(SIMPLE_SIGNATURE_STATEMENT, BODY_SIZE, true);

  return new Uint8Array(doc.output('arraybuffer'));
}
