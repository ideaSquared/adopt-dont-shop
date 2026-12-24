import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { pdfText } from '../../test/pdf-text.js';

import {
  isRenderableAgreementText,
  renderAgreementPdf,
  UnrenderableAgreementTextError,
  type AgreementPdfInput,
} from './agreement-pdf.js';

const base: AgreementPdfInput = {
  rescueName: 'Happy Tails Rescue',
  petName: 'Biscuit',
  typedName: 'Jamie Rivers',
  title: 'Adoption Agreement',
  body: '# Care\n\nI will keep Biscuit indoors at night.\n\nI will not rehome without telling the rescue.',
  versionNumber: 3,
  approvedAt: new Date('2026-03-01T10:00:00Z'),
  approvedBy: '11111111-1111-4111-8111-111111111111',
  signedAt: new Date('2026-03-02T15:30:00Z'),
};

describe('renderAgreementPdf', () => {
  it('produces a PDF', () => {
    const bytes = renderAgreementPdf(base);
    expect(Buffer.from(bytes).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('includes the exact template text, version, names, timestamps and signature statement', () => {
    const text = pdfText(renderAgreementPdf(base));

    expect(text).toContain('Adoption Agreement');
    expect(text).toContain('I will keep Biscuit indoors at night.');
    expect(text).toContain('I will not rehome without telling the rescue.');
    expect(text).toContain('Happy Tails Rescue');
    expect(text).toContain('Biscuit');
    expect(text).toContain('Jamie Rivers');
    expect(text).toContain('Template version 3');
    expect(text).toContain('2026-03-01T10:00:00.000Z');
    expect(text).toContain('11111111-1111-4111-8111-111111111111');
    expect(text).toContain('2026-03-02T15:30:00.000Z');
    expect(text).toContain('Signed electronically by typing a name (simple electronic signature)');
  });

  it('fills the merge fields', () => {
    const text = pdfText(
      renderAgreementPdf({
        ...base,
        body: '{{adopter_name}} adopts {{pet_name}} from {{rescue_name}}.',
      })
    );
    expect(text).toContain('Jamie Rivers adopts Biscuit from Happy Tails Rescue.');
  });

  it('wraps long paragraphs and continues onto further pages without losing text', () => {
    const paragraphs = Array.from({ length: 80 }, (_, i) => `Clause ${i}: ${'word '.repeat(40)}`);
    const text = pdfText(renderAgreementPdf({ ...base, body: paragraphs.join('\n\n') }));

    expect(text).toContain('Clause 0:');
    expect(text).toContain('Clause 79:');
    expect(text).toContain('Signed electronically by typing a name');
  });

  it('treats the template as text, never markup', () => {
    const text = pdfText(renderAgreementPdf({ ...base, body: '<script>alert(1)</script>' }));
    expect(text).toContain('<script>alert(1)</script>');
  });

  it('is deterministic for the same input, so the stored bytes can be hashed', () => {
    const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
    expect(hash(renderAgreementPdf(base))).toBe(hash(renderAgreementPdf(base)));
  });

  it('prints the typed name, pet and rescue names literally, never as merge fields', () => {
    const text = pdfText(
      renderAgreementPdf({
        ...base,
        typedName: '{{rescue_name}}',
        petName: '{{adopter_name}}',
        rescueName: '{{pet_name}}',
        body: 'Signed by {{adopter_name}} for {{pet_name}} at {{rescue_name}}.',
      })
    );

    expect(text).toContain('Signed by {{rescue_name}} for {{adopter_name}} at {{pet_name}}.');
    expect(text).toContain('Signed by: {{rescue_name}}');
    expect(text).toContain('Rescue: {{pet_name}}');
  });

  it.each(['Zoë Müller', 'Zoe\u0308 Mu\u0308ller'])(
    'draws %j correctly, composed or decomposed',
    name => {
      const text = pdfText(renderAgreementPdf({ ...base, typedName: name }));
      expect(text).toContain('Signed by: Zoë Müller');
    }
  );

  it('draws Latin-1 and Windows-1252 punctuation as written', () => {
    const text = pdfText(renderAgreementPdf({ ...base, body: 'It’s “fine” — €5 … café' }));
    expect(text).toContain('It’s “fine” — €5 … café');
  });

  it.each([
    'Łukasz Wąż',
    'Şebnem Yıldız',
    'Dvořák Čížek',
    'Ștefan Țuțu',
    'Őry Szűcs',
    'Rhŷs Siôn ŵ',
    'Nguyễn Đặng',
    'S\u0327ebnem',
  ])('draws the name %j intact', name => {
    const text = pdfText(
      renderAgreementPdf({ ...base, typedName: name, body: 'I, {{adopter_name}}, agree.' })
    );
    expect(text).toContain(`Signed by: ${name.normalize('NFC')}`);
    expect(text).toContain(`I, ${name.normalize('NFC')}, agree.`);
  });

  it('keeps every other part of the record when a name needs the embedded font', () => {
    const text = pdfText(
      renderAgreementPdf({
        ...base,
        typedName: 'Łukasz',
        title: 'Umowa adopcyjna (część 1)',
        petName: 'Żabka',
        rescueName: 'Dom Świętej Łapy',
        body: '# Zasady\n\nIt’s “fine” — €5 … café (a\\b)',
      })
    );
    expect(text).toContain('Umowa adopcyjna (część 1)');
    expect(text).toContain('Pet: Żabka');
    expect(text).toContain('Rescue: Dom Świętej Łapy');
    expect(text).toContain('Zasady');
    expect(text).toContain('It’s “fine” — €5 … café (a\\b)');
    expect(text).toContain('2026-03-02T15:30:00.000Z');
    expect(text).toContain('Signed electronically by typing a name (simple electronic signature)');
  });

  it('can draw every character it accepts', () => {
    // Without a glyph jsPDF silently drops the rest of the line, so each character is followed by
    // a marker that must survive. Whitespace is layout and is left out.
    const accepted = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter(
      char => /\S/.test(char) && isRenderableAgreementText(char) && char === char.normalize('NFC')
    );
    const body = accepted.map(char => `${char}.`).join(' ');
    const inBody = pdfText(renderAgreementPdf({ ...base, body })).replace(/\s+/g, ' ');
    const inHeading = pdfText(renderAgreementPdf({ ...base, body: `# ${body}` })).replace(
      /\s+/g,
      ' '
    );

    expect(accepted).toEqual(expect.arrayContaining(['A', 'é', '€', 'Ł', 'Ș', 'ễ']));
    expect(inBody).toContain(body);
    expect(inHeading).toContain(body);
  });

  it('is deterministic with the embedded font too', () => {
    const render = () => Buffer.from(renderAgreementPdf({ ...base, typedName: 'Łukasz' }));
    expect(render().equals(render())).toBe(true);
  });

  it('does not embed a font when the built-in one is enough', () => {
    const isEmbedded = (typedName: string) =>
      Buffer.from(renderAgreementPdf({ ...base, typedName })).includes('/FontFile2');
    expect(isEmbedded('Zoë Müller')).toBe(false);
    expect(isEmbedded('Łukasz')).toBe(true);
  });

  it.each([
    ['a Chinese name', { typedName: '王芳' }],
    ['a name mixing Latin and Chinese', { typedName: 'Łukasz 王' }],
    ['a template with Cyrillic', { body: 'Договір' }],
    ['a title with Greek', { title: 'Συμφωνία' }],
    ['a letter with a mark that has no composed form', { typedName: 'Q\u0301uinn' }],
    ['a pet name with an emoji', { petName: 'Rex 🐕' }],
    [
      'a merge field expanding to unrenderable text',
      { body: 'Hi {{adopter_name}}', typedName: '王芳' },
    ],
  ])('refuses %s instead of printing a corrupted record', (_label, overrides) => {
    expect(() => renderAgreementPdf({ ...base, ...overrides })).toThrow(
      UnrenderableAgreementTextError
    );
  });
});
