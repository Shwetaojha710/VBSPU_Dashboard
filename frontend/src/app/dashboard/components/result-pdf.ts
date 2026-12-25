import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ResultPrintData } from './result-print';

/**
 * PDF of the Result Analysis, with the same sections and numbers as the print: the paper table and chart with the
 * list of papers beside it, the aggregate chart and table, the College Wise Result, and the pass and fail table.
 * The text is real text (it can be searched and copied), and each table repeats its heading on every page.
 */

const MARGIN = 12;
const PAGE_W = 210;
const PAGE_H = 297;
const CONTENT_W = PAGE_W - 2 * MARGIN;
const UNIVERSITY = 'Veer Bahadur Singh Purvanchal University, Jaunpur';
const HEAD_FILL: [number, number, number] = [30, 58, 95];
const TOTAL_FILL: [number, number, number] = [238, 242, 246];
const GRID: [number, number, number] = [102, 102, 102];
const BOTTOM_MARGIN = 16;

type ColumnStyles = { [column: number]: { cellWidth?: number; halign?: 'left' | 'center' | 'right' } };

/** dd-mm-yyyy of an ISO date. */
const dateOf = (iso: string): string => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`;
};

const pct = (v: number, total: number): string => `${total ? ((v * 100) / total).toFixed(1) : '0.0'}%`;

const hexToRgb = (hex: string): [number, number, number] => {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};

const setFont = (doc: jsPDF, style: 'normal' | 'bold', size: number): void => {
  doc.setFont('helvetica', style);
  doc.setFontSize(size);
  doc.setTextColor(0);
};

/** A line of text centred on the page. */
const centred = (doc: jsPDF, text: string, y: number, size: number, style: 'normal' | 'bold'): void => {
  setFont(doc, style, size);
  doc.text(text, PAGE_W / 2, y, { align: 'center' });
};

/** Bottom of the last table drawn. */
const tableEnd = (doc: jsPDF): number =>
  (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? MARGIN;

/** Shared look of every table: bold black text, grid lines, dark heading row. */
const tableStyles = {
  font: 'helvetica',
  fontSize: 8,
  fontStyle: 'bold' as const,
  cellPadding: 1.5,
  textColor: 0,
  lineColor: GRID,
  lineWidth: 0.1,
  valign: 'middle' as const,
};
const headStyles = { fillColor: HEAD_FILL, textColor: 255, halign: 'center' as const, fontStyle: 'bold' as const };

/** The whole PDF, as a document. */
export const buildResultPdf = (d: ResultPrintData): jsPDF => {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const title = `Result Analysis ${d.courseLabel} Semester ${d.semNo}`;

  // Page 1: the paper table, and the paper chart with every paper beside it
  centred(doc, UNIVERSITY, 14, 16, 'bold');
  centred(doc, `${title} | Report as on: ${dateOf(d.loadedAt)}`, 21, 10, 'bold');
  const numbers: ColumnStyles = {};
  for (let c = 2; c < 2 + d.paperLabels.length + 1; c++) numbers[c] = { cellWidth: 13.5, halign: 'right' };
  numbers[2 + d.paperLabels.length] = { cellWidth: 16, halign: 'right' };
  autoTable(doc, {
    startY: 26,
    margin: { left: MARGIN, right: MARGIN, bottom: BOTTOM_MARGIN },
    head: [
      [{ content: 'RESULT ANALYSIS', colSpan: 2 + d.paperLabels.length + 1, styles: { halign: 'center', fillColor: HEAD_FILL, textColor: 255 } }],
      ['Paper Code', 'Paper Title', ...d.paperLabels, 'Total Students'],
    ],
    body: d.papers.map((p) => [p.code, p.title, String(p.absent), ...p.bands.map(String), String(p.total)]),
    theme: 'grid',
    styles: tableStyles,
    headStyles,
    columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 69 }, ...numbers },
  });

  let y = tableEnd(doc) + 8;
  const chartW = CONTENT_W * 0.62;
  const chartH = (chartW * 460) / 620;
  const legendX = MARGIN + chartW + 4;
  const legendW = PAGE_W - MARGIN - legendX;
  setFont(doc, 'bold', 7.5);
  const legend = d.papers.map((p) => ({
    color: hexToRgb(p.color),
    code: p.code,
    lines: doc.splitTextToSize(p.title, legendW - 5) as string[],
  }));
  const legendH = legend.reduce((t, e) => t + (1 + e.lines.length) * 3.3 + 2.5, 0);
  if (y + 8 + Math.max(chartH, legendH) > PAGE_H - BOTTOM_MARGIN) {
    doc.addPage();
    y = MARGIN;
  }
  centred(doc, title, y, 10, 'bold');
  y += 4;
  if (d.paperChartUrl) doc.addImage(d.paperChartUrl, 'PNG', MARGIN, y, chartW, chartH);
  let ly = y + 2;
  for (const e of legend) {
    doc.setFillColor(e.color[0], e.color[1], e.color[2]);
    doc.circle(legendX + 1.5, ly - 0.9, 1.3, 'F');
    setFont(doc, 'bold', 7.5);
    doc.text(e.code, legendX + 5, ly);
    for (const line of e.lines) {
      ly += 3.3;
      doc.text(line, legendX + 5, ly);
    }
    ly += 3.3 + 2.5;
  }
  y = Math.max(y + chartH, ly) + 6;

  // Page 2: the aggregate chart and its summary table
  doc.addPage();
  y = MARGIN;
  centred(doc, `Student Count vs Total Aggregate Percentage - ${title}`, y + 4, 10, 'bold');
  y += 8;
  if (d.aggChartUrl) {
    const aggH = (CONTENT_W * 420) / 900;
    doc.addImage(d.aggChartUrl, 'PNG', MARGIN, y, CONTENT_W, aggH);
    y += aggH + 4;
  }
  const values = [d.aggregate.absent, ...d.aggregate.bands];
  autoTable(doc, {
    startY: y,
    margin: { left: MARGIN, right: MARGIN, bottom: BOTTOM_MARGIN },
    head: [['Aggregate %', ...d.aggLabels]],
    body: [
      ['Students', ...values.map(String)],
      ['% of Students', ...values.map((v) => pct(v, d.aggregate.total))],
    ],
    theme: 'grid',
    styles: { ...tableStyles, halign: 'right' as const },
    headStyles,
    columnStyles: { 0: { cellWidth: 26, halign: 'left' } },
  });
  centred(doc, `TOTAL AGGREGATE PERCENTAGE (${d.aggregate.total} students, each counted once)`, tableEnd(doc) + 8, 9, 'bold');

  // Page 3 on: the College Wise Result, with the total of every column
  doc.addPage();
  centred(doc, `College Wise Result - ${title}`, MARGIN + 4, 10, 'bold');
  const sum = (f: (c: (typeof d.colleges)[number]) => number) => d.colleges.reduce((t, c) => t + f(c), 0);
  autoTable(doc, {
    startY: MARGIN + 9,
    margin: { left: MARGIN, right: MARGIN, bottom: BOTTOM_MARGIN },
    head: [['College Code', 'College Name', 'Total Students', 'Pass', 'Fail', 'Absent / Ufm']],
    body: d.colleges.map((c) => [c.collegeCode ?? '-', c.collegeName, String(c.students), String(c.pass), String(c.fail), String(c.absent)]),
    showFoot: 'lastPage',
    foot: [[
      { content: '', styles: { halign: 'center' } },
      { content: 'Total', styles: { halign: 'left' } },
      { content: String(sum((c) => c.students)), styles: { halign: 'right' } },
      { content: String(sum((c) => c.pass)), styles: { halign: 'right' } },
      { content: String(sum((c) => c.fail)), styles: { halign: 'right' } },
      { content: String(sum((c) => c.absent)), styles: { halign: 'right' } },
    ]],
    theme: 'grid',
    styles: tableStyles,
    headStyles,
    footStyles: { fillColor: TOTAL_FILL, textColor: 0, fontStyle: 'bold' },
    columnStyles: {
      0: { cellWidth: 20, halign: 'center' },
      1: { cellWidth: 96, halign: 'left' },
      2: { cellWidth: 18, halign: 'right' },
      3: { cellWidth: 14, halign: 'right' },
      4: { cellWidth: 14, halign: 'right' },
      5: { cellWidth: 24, halign: 'right' },
    },
  });

  // Last page: the pass and fail table of the semester chosen on the screen
  if (d.passFail) {
    doc.addPage();
    centred(doc, 'Pass and fail by semester', MARGIN + 4, 11, 'bold');
    centred(doc, d.passFail.label, MARGIN + 10, 9, 'bold');
    autoTable(doc, {
      startY: MARGIN + 14,
      margin: { left: MARGIN, right: MARGIN, bottom: BOTTOM_MARGIN },
      head: [['Semester', 'Total students', 'Pass', 'Fail', 'Absent / UFM', 'No marks yet', 'Pass %']],
      body: d.passFail.rows.map((r) => [
        `Semester ${r.semNo}`,
        String(r.total),
        String(r.pass),
        String(r.fail),
        String(r.absent),
        String(r.pending),
        r.passPct === null ? '—' : `${r.passPct.toFixed(1)}%`,
      ]),
      theme: 'grid',
      styles: { ...tableStyles, halign: 'right' as const },
      headStyles,
      columnStyles: { 0: { halign: 'left' } },
    });
  }

  // "Page X of Y" at the bottom right of every page
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    setFont(doc, 'bold', 8);
    doc.text(`Page ${i} of ${pages}`, PAGE_W - MARGIN, PAGE_H - 6, { align: 'right' });
  }
  return doc;
};

/** Downloads the Result Analysis as a PDF file. */
export const saveResultPdf = (d: ResultPrintData): void => {
  const doc = buildResultPdf(d);
  const safe = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  doc.save(`Result_Analysis_${safe(d.courseLabel)}_Semester_${d.semNo}_${dateOf(d.loadedAt).replace(/-/g, '')}.pdf`);
};
