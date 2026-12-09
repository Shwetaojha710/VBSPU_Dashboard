/** Print / PDF helpers for Nodal Centre Wise Copy Count (portal mirror). */

export interface PrintPaper {
  paperCode: string;
  subject: string | null;
  paperName: string | null;
  copies: number;
}

export interface PrintExamCentre {
  examCenterCode: string;
  examCentre: string | null;
  copies: number;
  colleges: number;
  papers: PrintPaper[];
}

export interface PrintNodalCentre {
  sno: number;
  nodalCentreCode: string;
  nodalCentre: string | null;
  mapped: boolean;
  totalCopies: number;
  totalCentres: number;
  centres: PrintExamCentre[];
  papers: PrintPaper[];
}

export interface PrintSummary {
  nodalCentres: number;
  totalCopies: number;
  totalCentres: number;
  papers: number;
}

export interface PrintPayload {
  examDate: string;
  displayDate: string;
  longDate: string;
  summary: PrintSummary;
  nodalCentres: PrintNodalCentre[];
}

function esc(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmt(n: number): string {
  return Number(n || 0).toLocaleString('en-IN');
}

function paperLine(p: PrintPaper): string {
  return `${esc(p.paperCode)}-${esc(p.subject || '')}- ${fmt(p.copies)}`;
}

export function printHtml(html: string): void {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(iframe);
  const win = iframe.contentWindow;
  const doc = win?.document;
  if (!win || !doc) {
    iframe.remove();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
  const cleanup = () => setTimeout(() => iframe.remove(), 500);
  win.addEventListener('afterprint', cleanup, { once: true });
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      setTimeout(cleanup, 2500);
    }
  }, 300);
}

/** Download PDF — full nodal report with centres & papers. */
export function buildReportPdfHtml(data: PrintPayload): string {
  const rows = data.nodalCentres
    .map((n) => {
      const centres = n.centres
        .map(
          (c) =>
            `<div class="centre-line"><b>${esc(c.examCenterCode)}</b> — ${esc(c.examCentre || '—')} <span class="copies">(${fmt(c.copies)})</span></div>`
        )
        .join('');
      const papers = n.papers.map((p) => `<div>${paperLine(p)}</div>`).join('');
      return `<tr>
        <td class="c">${n.sno}</td>
        <td class="c">${esc(n.nodalCentreCode || '—')}</td>
        <td>${esc(n.nodalCentre || '—')}${n.mapped ? '' : ' <em>(Not mapped)</em>'}</td>
        <td class="r"><b>${fmt(n.totalCopies)}</b></td>
        <td><div class="pill">${fmt(n.totalCentres)}</div>${centres}</td>
        <td>${papers || '—'}</td>
      </tr>`;
    })
    .join('\n');

  const s = data.summary;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Nodal Centre Wise Copy Count – ${esc(data.displayDate)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Calibri, Arial, sans-serif; margin: 12mm; color: #111; font-size: 11px; }
    .head { text-align: center; margin-bottom: 10px; }
    .head img { height: 52px; margin-bottom: 4px; }
    .head h1 { margin: 0; font-size: 16px; }
    .head h2 { margin: 4px 0 0; font-size: 13px; font-weight: 600; }
    .meta { text-align: center; margin: 6px 0 12px; font-size: 12px; }
    .kpis { display: flex; gap: 10px; justify-content: center; margin-bottom: 12px; flex-wrap: wrap; }
    .kpi { border: 1px solid #ccc; padding: 6px 12px; border-radius: 4px; min-width: 110px; text-align: center; }
    .kpi span { display: block; font-size: 10px; color: #555; }
    .kpi strong { font-size: 14px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #222; padding: 5px 6px; vertical-align: top; }
    th { background: #1f4b7a; color: #fff; font-size: 11px; }
    .c { text-align: center; }
    .r { text-align: right; font-variant-numeric: tabular-nums; }
    .pill { display: inline-block; background: #dcfce7; color: #166534; font-weight: 700; padding: 1px 7px; border-radius: 999px; margin-bottom: 4px; }
    .centre-line { margin: 2px 0; font-size: 10px; }
    .copies { color: #334155; }
    .total td { background: #eef2f7; font-weight: 700; }
    @media print { body { margin: 8mm; } }
  </style>
</head>
<body>
  <div class="head">
    <img src="https://vbspuresult.org.in/WebAssets/img/logo.png" alt="VBSPU" />
    <h1>Veer Bahadur Singh Purvanchal University, Jaunpur</h1>
    <h2>Nodal Centre Wise Copy Count</h2>
  </div>
  <p class="meta"><strong>Exam Date:</strong> ${esc(data.longDate || data.displayDate)}</p>
  <div class="kpis">
    <div class="kpi"><span>Nodal Centres</span><strong>${fmt(s.nodalCentres)}</strong></div>
    <div class="kpi"><span>Total Copy Count</span><strong>${fmt(s.totalCopies)}</strong></div>
    <div class="kpi"><span>Total Centres</span><strong>${fmt(s.totalCentres)}</strong></div>
    <div class="kpi"><span>Papers</span><strong>${fmt(s.papers)}</strong></div>
  </div>
  <table>
    <thead>
      <tr>
        <th>S.No.</th>
        <th>Nodal Centre Code</th>
        <th>Nodal Centre</th>
        <th>Total Copy Count</th>
        <th>Total Centre Count</th>
        <th>Papers (PaperID-Subject-Copies)</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
      <tr class="total">
        <td colspan="3" class="r">Grand Total</td>
        <td class="r">${fmt(s.totalCopies)}</td>
        <td class="c">${fmt(s.totalCentres)}</td>
        <td>${fmt(s.papers)} papers</td>
      </tr>
    </tbody>
  </table>
</body>
</html>`;
}

/** Print Annexure — one formal page per nodal centre. */
export function buildAnnexureHtml(data: PrintPayload): string {
  const logo = 'https://vbspuresult.org.in/WebAssets/img/logo.png';
  const pages = data.nodalCentres
    .map((n, idx) => {
      const centreRows = n.centres
        .map((c, i) => {
          const papers = c.papers.map((p) => paperLine(p)).join('<br/>') || '—';
          return `<tr>
            <td class="c">${i + 1}</td>
            <td class="c">${esc(c.examCenterCode)}</td>
            <td>${esc(c.examCentre || '—')}</td>
            <td class="c">${fmt(c.colleges)}</td>
            <td class="r"><b>${fmt(c.copies)}</b></td>
            <td class="papers">${papers}</td>
          </tr>`;
        })
        .join('\n');

      const paperSummary = n.papers.map((p) => `<li>${paperLine(p)}</li>`).join('') || '<li>—</li>';
      const breakClass = idx < data.nodalCentres.length - 1 ? ' annexure--break' : '';

      return `<section class="annexure${breakClass}">
  <header class="annexure__head">
    <img src="${logo}" alt="VBSPU" />
    <div>
      <h1>Veer Bahadur Singh Purvanchal University, Jaunpur</h1>
      <p class="badge">ANNEXURE — Nodal Centre Wise Copy Count</p>
      <p class="sub">Examination answer-book receipt / nodal centre summary</p>
    </div>
  </header>

  <table class="meta">
    <tr>
      <td><span>Exam Date</span><strong>${esc(data.longDate || data.displayDate)}</strong></td>
      <td><span>Annexure No.</span><strong>${n.sno} / ${data.nodalCentres.length}</strong></td>
    </tr>
    <tr>
      <td><span>Nodal Centre Code</span><strong>${esc(n.nodalCentreCode || '—')}</strong></td>
      <td><span>Total Copy Count</span><strong>${fmt(n.totalCopies)}</strong></td>
    </tr>
    <tr>
      <td colspan="2"><span>Nodal Centre</span><strong>${esc(n.nodalCentre || '—')}${n.mapped ? '' : ' (Not mapped)'}</strong></td>
    </tr>
    <tr>
      <td><span>Total Exam Centres</span><strong>${fmt(n.totalCentres)}</strong></td>
      <td><span>Papers</span><strong>${fmt(n.papers.length)}</strong></td>
    </tr>
  </table>

  <h3>Exam Centre Wise Copy Count</h3>
  <table class="grid">
    <thead>
      <tr>
        <th>S.No.</th>
        <th>Exam Centre Code</th>
        <th>Exam Centre</th>
        <th>Colleges</th>
        <th>Copy Count</th>
        <th>Papers (PaperID-Subject-Copies)</th>
      </tr>
    </thead>
    <tbody>
      ${centreRows}
      <tr class="total">
        <td colspan="4" class="r">Total — ${esc(n.nodalCentreCode || 'Not mapped')} (${fmt(n.totalCentres)} centres)</td>
        <td class="r">${fmt(n.totalCopies)}</td>
        <td></td>
      </tr>
    </tbody>
  </table>

  <h3>Paper Summary</h3>
  <ul class="paper-summary">${paperSummary}</ul>

  <div class="sign">
    <div>
      <div class="line"></div>
      <div>Nodal Centre In-charge / Principal</div>
      <div class="muted">${esc(n.nodalCentre || n.nodalCentreCode)}</div>
    </div>
    <div>
      <div class="line"></div>
      <div>Controller of Examinations</div>
      <div class="muted">VBSPU, Jaunpur</div>
    </div>
  </div>
</section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Print Annexure – Nodal Centre Wise Copy Count – ${esc(data.displayDate)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Calibri, "Segoe UI", Arial, sans-serif; margin: 0; color: #111; font-size: 11.5px; }
    .annexure { padding: 12mm 14mm; }
    .annexure--break { page-break-after: always; }
    .annexure__head { display: flex; gap: 14px; align-items: center; border-bottom: 2px solid #1f4b7a; padding-bottom: 10px; margin-bottom: 12px; }
    .annexure__head img { height: 58px; }
    .annexure__head h1 { margin: 0; font-size: 16px; color: #1f4b7a; }
    .badge { display: inline-block; margin: 4px 0 0; padding: 2px 8px; background: #5b2c8a; color: #fff; font-size: 11px; font-weight: 700; letter-spacing: 0.03em; }
    .sub { margin: 4px 0 0; color: #475569; font-size: 11px; }
    table.meta { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
    table.meta td { border: 1px solid #cbd5e1; padding: 7px 9px; width: 50%; vertical-align: top; }
    table.meta span { display: block; font-size: 10px; color: #64748b; margin-bottom: 2px; }
    table.meta strong { font-size: 12.5px; }
    h3 { margin: 14px 0 6px; font-size: 12.5px; color: #1f4b7a; }
    table.grid { width: 100%; border-collapse: collapse; }
    table.grid th, table.grid td { border: 1px solid #222; padding: 4px 6px; vertical-align: top; }
    table.grid th { background: #1f4b7a; color: #fff; font-size: 11px; }
    .c { text-align: center; }
    .r { text-align: right; font-variant-numeric: tabular-nums; }
    .papers { font-size: 10px; }
    .total td { background: #eef2f7; font-weight: 700; }
    .paper-summary { margin: 0; padding-left: 18px; columns: 2; column-gap: 18px; }
    .paper-summary li { margin: 2px 0; break-inside: avoid; }
    .sign { display: flex; justify-content: space-between; gap: 40px; margin-top: 36px; }
    .sign > div { flex: 1; text-align: center; }
    .sign .line { border-top: 1px solid #111; margin: 40px 20px 6px; }
    .sign .muted { font-size: 10px; color: #64748b; margin-top: 2px; }
    @media print {
      .annexure { padding: 8mm 10mm; }
      .annexure--break { page-break-after: always; }
    }
  </style>
</head>
<body>
${pages}
</body>
</html>`;
}
