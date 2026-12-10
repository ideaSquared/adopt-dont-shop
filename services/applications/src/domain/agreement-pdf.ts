// Renders the signed adoption agreement record as a PDF (issue #1952).
//
// Pure: same input, same bytes (the creation date is the signing time, not the wall clock), so the
// handler can hash exactly what it stores. jsPDF runs headless in Node. The template is
// rescue-authored plain text and is drawn as text only, never interpreted as markup.
//
// Not a tagged/accessible PDF (a jsPDF limitation, out of scope for #1952): the in-app text is the
// accessible form and this PDF is the record. The built-in PDF fonts cover Latin-1 only, so other
// characters are replaced with `?` rather than emitted as garbage; the typed name is stored
// verbatim in the database regardless.

import { createHash } from 'node:crypto';

import jsPDF from 'jspdf';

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

const TYPOGRAPHIC_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[‘’‚]/g, "'"],
  [/[“”„]/g, '"'],
  [/[–—]/g, '-'],
  [/…/g, '...'],
];

// Keeps printable Latin-1 plus newline; everything else (including tabs) becomes `?` or a space.
const toPdfSafe = (text: string): string =>
  TYPOGRAPHIC_REPLACEMENTS.reduce((acc, [pattern, to]) => acc.replace(pattern, to), text)
    .replace(/\t/g, '    ')
    .replace(/[^\n -~ -ÿ]/gu, '?');

const fillMergeFields = (text: string, fields: Record<string, string>): string =>
  text.replace(/\{\{(adopter_name|pet_name|rescue_name)\}\}/g, (_, key: string) => fields[key]);

export function renderAgreementPdf(input: AgreementPdfInput): Uint8Array {
  const fields = {
    adopter_name: input.typedName,
    pet_name: input.petName,
    rescue_name: input.rescueName,
  };
  const render = (text: string): string => toPdfSafe(fillMergeFields(text, fields));

  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.setCreationDate(input.signedAt);
  // jsPDF stamps a random trailer file id; derive it from the input so the output is reproducible.
  doc.setFileId(
    createHash('sha256')
      .update(`${input.typedName}|${input.signedAt.toISOString()}|${input.versionNumber}`)
      .digest('hex')
      .slice(0, 32)
      .toUpperCase()
  );
  doc.setProperties({ title: render(input.title) });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const maxWidth = pageWidth - PAGE_MARGIN * 2;
  let y = PAGE_MARGIN;

  const writeLines = (text: string, size: number, bold: boolean): void => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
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

  writeLines(render(input.title), TITLE_SIZE, true);
  gap(4);
  writeLines(`Rescue: ${render(input.rescueName)}`, BODY_SIZE, false);
  writeLines(`Pet: ${render(input.petName)}`, BODY_SIZE, false);
  writeLines(`Template version ${input.versionNumber}`, BODY_SIZE, false);
  gap(6);

  // Blank-line separated paragraphs; a paragraph that starts with `#` is a heading.
  render(input.body)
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
  writeLines(`Signed by: ${render(input.typedName)}`, BODY_SIZE, false);
  writeLines(`Signed at: ${input.signedAt.toISOString()}`, BODY_SIZE, false);
  writeLines(`Application approved at: ${input.approvedAt.toISOString()}`, BODY_SIZE, false);
  writeLines(`Approved by (user id): ${input.approvedBy}`, BODY_SIZE, false);
  gap(2);
  writeLines(SIMPLE_SIGNATURE_STATEMENT, BODY_SIZE, true);

  return new Uint8Array(doc.output('arraybuffer'));
}
