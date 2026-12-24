// Draws the analytics reports as PDFs. jsPDF + jsPDF-AutoTable run headless in
// Node (no DOM is touched for text/table output). Kept free of workspace and
// relative imports so its test can load it in a plain Node process.

// Named import: under Node's ESM loader the default export is the CommonJS module object, not the class.
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export type ReportSection = {
  title: string;
  head: string[];
  body: (string | number)[][];
};

export function renderReportPdf(
  title: string,
  range: { startDate: string; endDate: string },
  sections: ReadonlyArray<ReportSection>
): Buffer {
  const doc = new jsPDF();
  doc.setFontSize(16);
  doc.text(title, 14, 18);
  doc.setFontSize(10);
  doc.text(`Period: ${range.startDate} to ${range.endDate}`, 14, 26);
  sections.reduce((cursorY, section) => {
    autoTable(doc, {
      startY: cursorY,
      head: [[section.title, ...Array(section.head.length - 1).fill('')]],
      body: [section.head, ...section.body.map(r => r.map(String))],
      theme: 'striped',
      headStyles: { fillColor: [59, 130, 246] },
    });
    // jsPDF-AutoTable stashes the y-cursor of the last drawn table on the doc.
    const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    return (lastTable?.finalY ?? cursorY) + 8;
  }, 34);
  return Buffer.from(doc.output('arraybuffer'));
}
