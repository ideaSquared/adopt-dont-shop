import { execFileSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

describe('renderReportPdf', () => {
  // Production runs compiled ESM under plain Node. Vitest and tsx resolve jsPDF's CommonJS build
  // more leniently than Node does, so only a real Node process shows whether the imports work.
  it('renders the report title, period and figures under plain Node', () => {
    const script = `
      const { renderReportPdf } = await import(process.argv[1]);
      const pdf = renderReportPdf(
        'Impact Report',
        { startDate: '2026-01-08', endDate: '2026-01-15' },
        [{ title: 'Headline figures', head: ['Measure', 'Value'], body: [['Animals rehomed', 7]] }]
      );
      process.stdout.write(pdf);
    `;
    const pdf = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        script,
        new URL('./analytics-pdf.ts', import.meta.url).href,
      ],
      { encoding: 'latin1', stdio: ['ignore', 'pipe', 'pipe'] }
    );

    expect(pdf.slice(0, 5)).toBe('%PDF-');
    expect(pdf).toContain('(Impact Report)');
    expect(pdf).toContain('(Period: 2026-01-08 to 2026-01-15)');
    expect(pdf).toMatch(/\(Animals rehomed\)[\s\S]*\(7\)/);
  });
});
