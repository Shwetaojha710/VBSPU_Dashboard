import type { ECharts, EChartsOption } from 'echarts';

/**
 * Print of the Result Analysis, laid out like the portal's PDF: university name and report line, the paper table
 * with its line chart, then the aggregate bar chart with its summary, then the College Wise Result table.
 * The document is written into a hidden frame, so the page's own styles do not change it.
 */

export interface RenderSize {
  width: number;
  height: number;
  legend: boolean;
}

export interface ResultPrintPaper {
  code: string;
  title: string;
  color: string;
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

export interface ResultPrintSemester {
  semNo: string;
  total: number;
  pass: number;
  fail: number;
  absent: number;
  pending: number;
  passPct: number | null;
}

/** The "Pass and fail by semester" block of the screen: the totals, and one row per semester. */
export interface ResultPrintPassFail {
  label: string;
  totals: { total: number; pass: number; fail: number; absent: number; pending: number; passPct: number | null };
  rows: ResultPrintSemester[];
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
  passFail?: ResultPrintPassFail;
}

const UNIVERSITY = 'Veer Bahadur Singh Purvanchal University, Jaunpur';

/** Copies an ECharts option, keeping its functions, with every font size made larger. */
const largerFonts = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(largerFonts);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      out[k] = k === 'fontSize' && typeof x === 'number' ? Math.round(x * 1.6) : largerFonts(x);
    }
    // Chart text is printed black and bold, so the light grey of the screen does not come through.
    if (typeof out['fontSize'] === 'number') {
      out['color'] = '#000';
      out['fontWeight'] = 'bold';
    }
    return out;
  }
  return v;
};

/** Moves the top of every grid down, so the axis names above the plot are not cut off. */
const withTop = (g: unknown, top: number): unknown =>
  Array.isArray(g)
    ? g.map((x) => ({ ...(x as object), top }))
    : g && typeof g === 'object'
      ? { ...(g as object), top }
      : g;

/**
 * PNG of a chart drawn at print size: a wide chart shrinks on the page and its labels become unreadable,
 * so the same options are drawn again in a fixed size with larger labels.
 */
export const renderChartForPrint = (lib: typeof import('echarts'), source: ECharts, size: RenderSize = { width: 900, height: 420, legend: true }): string => {
  const { width, height, legend } = size;
  const host = document.createElement('div');
  host.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px;background:#fff`;
  document.body.appendChild(host);
  const chart = lib.init(host, undefined, { renderer: 'canvas', width, height });
  const option: Record<string, unknown> = { ...(largerFonts(source.getOption()) as Record<string, unknown>) };
  option['grid'] = withTop(option['grid'], 84);
  chart.setOption({ ...(option as EChartsOption), animation: false, ...(legend ? {} : { legend: { show: false } }) }, true);
  const url = chart.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' });
  chart.dispose();
  host.remove();
  return url;
};

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const dateOf = (iso: string): string => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()}`;
};

const STYLE = `
@page { size: A4 portrait; margin: 12mm; }
body { font-family: Arial, Helvetica, sans-serif; color: #000; font-size: 12px; margin: 0; }
h1 { text-align: center; font-size: 18px; margin: 0 0 4px; }
.sub { text-align: center; color: #222; font-size: 13px; font-weight: bold; margin: 0 0 10px; }
h3 { text-align: center; font-size: 14px; margin: 10px 0 6px; }
table { width: 100%; border-collapse: collapse; }
th, td { border: 1px solid #666; padding: 4px 5px; vertical-align: top; font-size: 11px; font-weight: bold; }
th { background: #1e3a5f; color: #fff; font-weight: bold; text-align: left; }
th.n, td.n { text-align: right; }
td.code, td.c { font-weight: bold; text-align: center; }
td.title { white-space: nowrap; }
tr.band th { text-align: center; font-size: 11px; }
tr.total td { font-weight: bold; background: #eef2f6; }
img { width: 100%; max-height: 100mm; height: auto; object-fit: contain; page-break-inside: avoid; }
h3 { page-break-after: avoid; }
.cap { text-align: center; font-weight: bold; font-size: 12px; margin: 6px 0 0; }
.p2, .p3, .p4 { page-break-before: always; }
.cards td { width: 25%; padding: 8px 6px; }
.cards .lbl { font-size: 11px; font-weight: bold; color: #000; }
.cards .val { font-size: 20px; margin: 2px 0; }
.cards .note { font-size: 11px; font-weight: bold; color: #000; }
thead { display: table-header-group; }
tr { page-break-inside: avoid; }
.chart-row { display: flex; gap: 14px; align-items: flex-start; }
.chart-col { flex: 0 0 62%; }
.legend-col { flex: 1; }
.legend, .legend td { border: 0; }
.legend td { font-size: 11px; font-weight: bold; padding: 3px 4px; vertical-align: top; }
.legend td.lc { white-space: nowrap; }
.sw { display: inline-block; width: 11px; height: 11px; border-radius: 50%; margin-top: 2px; }
`;

const paperTable = (d: ResultPrintData): string => {
  // Paper code, paper title (widest, so each title fits on one line), absent / UFM, five bands, total.
  const widths = ['11%', '34%', '7%', '7.5%', '7.5%', '7.5%', '7.5%', '7.5%', '10.5%'];
  const colgroup = `<colgroup>${widths.map((w) => `<col style="width:${w}">`).join('')}</colgroup>`;
  const cols = d.paperLabels.length + 3;
  const head = `<tr class="band"><th colspan="${cols}">RESULT ANALYSIS</th></tr>`;
  const labels = `<tr><th>Paper Code</th><th>Paper Title</th>${d.paperLabels.map((l) => `<th class="n">${esc(l)}</th>`).join('')}<th class="n">Total Students</th></tr>`;
  const rows = d.papers
    .map(
      (p) =>
        `<tr><td class="code">${esc(p.code)}</td><td class="title">${esc(p.title)}</td><td class="n">${p.absent}</td>` +
        p.bands.map((v) => `<td class="n">${v}</td>`).join('') +
        `<td class="n"><strong>${p.total}</strong></td></tr>`,
    )
    .join('');
  return `<table>${colgroup}<thead>${head}${labels}</thead><tbody>${rows}</tbody></table>`;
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

const passFailSection = (pf: ResultPrintPassFail): string => {
  const pct = (p: number | null) => (p === null ? '—' : `${p.toFixed(1)}%`);
  const head =
    '<tr><th>Semester</th><th class="n">Total students</th><th class="n">Pass</th><th class="n">Fail</th>' +
    '<th class="n">Absent / UFM</th><th class="n">No marks yet</th><th class="n">Pass %</th></tr>';
  const rows = pf.rows
    .map(
      (r) =>
        `<tr><td>Semester ${esc(r.semNo)}</td><td class="n">${r.total}</td><td class="n">${r.pass}</td><td class="n">${r.fail}</td>` +
        `<td class="n">${r.absent}</td><td class="n">${r.pending}</td><td class="n">${pct(r.passPct)}</td></tr>`,
    )
    .join('');
  return (
    '<section class="p4"><h3>Pass and fail by semester</h3>' +
    `<p class="sub">${esc(pf.label)}</p>` +
    `<table><thead>${head}</thead><tbody>${rows}</tbody></table></section>`
  );
};

const paperChartRow = (d: ResultPrintData): string => {
  const legend = d.papers
    .map(
      (p) =>
        `<tr><td><span class="sw" style="background:${p.color}"></span></td>` +
        `<td class="lc">${esc(p.code)}</td><td>${esc(p.title)}</td></tr>`,
    )
    .join('');
  const chart = d.paperChartUrl ? `<img src="${d.paperChartUrl}" alt="Paper-wise chart">` : '';
  return (
    `<div class="chart-row"><div class="chart-col">${chart}</div>` +
    `<div class="legend-col"><table class="legend"><tbody>${legend}</tbody></table></div></div>`
  );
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
    paperChartRow(d) +
    `</section>` +
    `<section class="p2"><h3>Student Count vs Total Aggregate Percentage - ${esc(title)}</h3>` +
    (d.aggChartUrl ? `<img src="${d.aggChartUrl}" alt="Aggregate">` : '') +
    aggTable(d) +
    `<p class="cap">TOTAL AGGREGATE PERCENTAGE (${d.aggregate.total} students, each counted once)</p>` +
    `</section>` +
    `<section class="p3"><h3>College Wise Result - ${esc(title)}</h3>` +
    collegeTable(d) +
    `</section>` +
    (d.passFail ? passFailSection(d.passFail) : '') +
    `</body></html>`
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
