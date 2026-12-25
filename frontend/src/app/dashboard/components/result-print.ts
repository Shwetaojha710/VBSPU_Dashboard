/**
 * Print of the Result Analysis, laid out like the portal's PDF: university name and report line, the paper table
 * with its line chart, then the aggregate bar chart with its summary, then the College Wise Result table.
 * The document is written into a hidden frame, so the page's own styles do not change it.
 */

export interface ResultPrintPaper {
  code: string;
  title: string;
  absent: number;
  bands: number[];
  total: number;
}

export interface ResultPrintCollege {
  collegeCode: string | null;
  collegeName: string;
  students: number;
  pass: number;
  fail: number;
  absent: number;
}

export interface ResultPrintData {
  courseLabel: string;
  semNo: string;
  loadedAt: string;
  papers: ResultPrintPaper[];
  /** Labels of the paper table's columns after Paper title: Absent / UFM, then the five bands. */
  paperLabels: string[];
  aggregate: { absent: number; bands: number[]; total: number };
  /** Labels of the aggregate bands: Absent / UFM, then the five percentage ranges. */
  aggLabels: string[];
  colleges: ResultPrintCollege[];
  /** PNG of the paper line chart and of the aggregate bar chart. */
  paperChartUrl: string;
  aggChartUrl: string;
}

const UNIVERSITY = 'Veer Bahadur Singh Purvanchal University, Jaunpur';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const dateOf = (iso: string): string => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`;
};

const STYLE = `
@page { size: A4 portrait; margin: 12mm; }
body { font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 10px; margin: 0; }
h1 { text-align: center; font-size: 18px; margin: 0 0 4px; }
.sub { text-align: center; color: #555; font-size: 11px; margin: 0 0 10px; }
h3 { text-align: center; font-size: 12px; margin: 10px 0 6px; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #888; padding: 3px 4px; vertical-align: top; }
th { background: #1e3a5f; color: #fff; font-weight: bold; text-align: left; }
th.n, td.n { text-align: right; }
td.code, td.c { font-weight: bold; text-align: center; }
tr.band th { text-align: center; font-size: 11px; }
tr.total td { font-weight: bold; background: #eef2f6; }
img { width: 100%; height: auto; }
.cap { text-align: center; font-weight: bold; font-size: 10px; margin: 6px 0 0; }
.p2, .p3 { page-break-before: always; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; }
`;

const paperTable = (d: ResultPrintData): string => {
  const cols = d.paperLabels.length + 3;
  const head = `<tr class="band"><th colspan="${cols}">RESULT ANALYSIS</th></tr>`;
  const labels = `<tr><th>Paper Code</th><th>Paper Title</th>${d.paperLabels.map((l) => `<th class="n">${esc(l)}</th>`).join('')}<th class="n">Total Students</th></tr>`;
  const rows = d.papers
    .map(
      (p) =>
        `<tr><td class="code">${esc(p.code)}</td><td>${esc(p.title)}</td><td class="n">${p.absent}</td>` +
        p.bands.map((v) => `<td class="n">${v}</td>`).join('') +
        `<td class="n"><strong>${p.total}</strong></td></tr>`,
    )
    .join('');
  return `<table><thead>${head}${labels}</thead><tbody>${rows}</tbody></table>`;
};

const aggTable = (d: ResultPrintData): string => {
  const values = [d.aggregate.absent, ...d.aggregate.bands];
  const total = d.aggregate.total;
  const head = `<tr><th>Aggregate %</th>${d.aggLabels.map((l) => `<th class="n">${esc(l)}</th>`).join('')}</tr>`;
  const students = `<tr><td><strong>Students</strong></td>${values.map((v) => `<td class="n">${v}</td>`).join('')}</tr>`;
  const share = `<tr><td><strong>% of Students</strong></td>${values
    .map((v) => `<td class="n">${total ? ((v * 100) / total).toFixed(1) : '0.0'}%</td>`)
    .join('')}</tr>`;
  return `<table><thead>${head}</thead><tbody>${students}${share}</tbody></table>`;
};

const collegeTable = (d: ResultPrintData): string => {
  const sum = (f: (c: ResultPrintCollege) => number) => d.colleges.reduce((t, c) => t + f(c), 0);
  const rows = d.colleges
    .map(
      (c) =>
        `<tr><td class="c">${esc(c.collegeCode ?? '-')}</td><td>${esc(c.collegeName)}</td><td class="n">${c.students}</td>` +
        `<td class="n">${c.pass}</td><td class="n">${c.fail}</td><td class="n">${c.absent}</td></tr>`,
    )
    .join('');
  const total =
    `<tr class="total"><td></td><td>Total</td><td class="n">${sum((c) => c.students)}</td>` +
    `<td class="n">${sum((c) => c.pass)}</td><td class="n">${sum((c) => c.fail)}</td><td class="n">${sum((c) => c.absent)}</td></tr>`;
  const head =
    '<tr><th class="c">College Code</th><th>College Name</th><th class="n">Total Students</th><th class="n">Pass</th><th class="n">Fail</th><th class="n">Absent / Ufm</th></tr>';
  return `<table><thead>${head}</thead><tbody>${rows}${total}</tbody></table>`;
};

/** The whole document, as HTML. */
export const resultPrintHtml = (d: ResultPrintData): string => {
  const title = `Result Analysis ${d.courseLabel} Semester ${d.semNo}`;
  const asOf = dateOf(d.loadedAt);
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body>` +
    `<section class="p1"><h1>${esc(UNIVERSITY)}</h1>` +
    `<p class="sub">${esc(title)} | Report as on: ${asOf}</p>` +
    paperTable(d) +
    `<h3>${esc(title)}</h3>` +
    (d.paperChartUrl ? `<img src="${d.paperChartUrl}" alt="${esc(title)}">` : '') +
    `</section>` +
    `<section class="p2"><h3>Student Count vs Total Aggregate Percentage - ${esc(title)}</h3>` +
    (d.aggChartUrl ? `<img src="${d.aggChartUrl}" alt="Aggregate">` : '') +
    aggTable(d) +
    `<p class="cap">TOTAL AGGREGATE PERCENTAGE (${d.aggregate.total} students, each counted once)</p>` +
    `</section>` +
    `<section class="p3"><h3>College Wise Result - ${esc(title)}</h3>` +
    collegeTable(d) +
    `</section></body></html>`
  );
};

/** Opens the print dialog for the document, in a hidden frame, once its images are ready. */
export const printResultDocument = (html: string): void => {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) {
    frame.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  Promise.all(Array.from(doc.images).map((img) => img.decode().catch(() => undefined))).then(() => {
    win.focus();
    win.print();
    setTimeout(() => frame.remove(), 1000);
  });
};
