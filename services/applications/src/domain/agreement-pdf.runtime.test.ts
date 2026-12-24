import { execFileSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { pdfText } from '../../test/pdf-text.js';

// Vitest resolves CommonJS default imports more leniently than Node does, so a jsPDF import that
// works in every other test can still be "not a constructor" in the running service. This draws
// the PDF in a plain Node process, as the service does.
const SCRIPT = `
  const { renderAgreementPdf } = await import(process.argv[1]);
  process.stdout.write(renderAgreementPdf({
    rescueName: 'Happy Tails Rescue',
    petName: 'Biscuit',
    typedName: 'Łukasz',
    title: 'Adoption agreement',
    body: 'I, {{adopter_name}}, agree.',
    versionNumber: 1,
    approvedAt: new Date('2026-03-01T10:00:00.000Z'),
    approvedBy: '00000000-0000-0000-0000-000000000001',
    signedAt: new Date('2026-03-02T15:30:00.000Z'),
  }));
`;

describe('renderAgreementPdf in the Node runtime', () => {
  it('draws the agreement outside the test runner', () => {
    const pdf = execFileSync(process.execPath, [
      '--import',
      'tsx',
      '--input-type=module',
      '--eval',
      SCRIPT,
      new URL('./agreement-pdf.ts', import.meta.url).href,
    ]);
    expect(pdfText(pdf)).toContain('Signed by: Łukasz');
  });
});
