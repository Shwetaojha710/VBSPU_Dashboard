/** Print / PDF helpers for Nodal Centre Wise Copy Count (portal Hindi annexure). */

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

/** Portal annexure paper line: CODE - SUBJECT (copies) */
function paperAnnexureLine(p: PrintPaper): string {
  const subject = p.subject || p.paperName || '';
  return `${esc(p.paperCode)} - ${esc(subject)} (${fmt(p.copies)})`;
}

function paperLine(p: PrintPaper): string {
  return `${esc(p.paperCode)}-${esc(p.subject || '')}- ${fmt(p.copies)}`;
}

/** ISO yyyy-mm-dd → dd.mm.yyyy */
export function annexureDotDate(iso: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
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

/** Print Annexure — Hindi portal format, one page per nodal centre. */
export function buildAnnexureHtml(data: PrintPayload): string {
  const examDot = annexureDotDate(data.examDate);
  const pages = data.nodalCentres
    .map((n, idx) => {
      const centreRows = n.centres
        .map((c, i) => {
          const papers = c.papers.map((p) => paperAnnexureLine(p)).join('<br/>') || '—';
          return `<tr>
            <td class="c">${i + 1}</td>
            <td class="c">${esc(c.examCenterCode)}</td>
            <td>${esc(c.examCentre || '—')}</td>
            <td class="papers">${papers}</td>
            <td class="c"><b>${fmt(c.copies)}</b></td>
            <td class="recv"></td>
          </tr>`;
        })
        .join('\n');

      const breakClass = idx < data.nodalCentres.length - 1 ? ' annexure--break' : '';

      return `<section class="annexure${breakClass}">
  <h1 class="title">संलग्नक — परीक्षा केन्द्रवार उत्तरपुस्तिका विवरण</h1>
  <div class="meta-line">
    <span><b>परीक्षा दिनांक:</b> ${esc(examDot)}</span>
    <span><b>नोडल केन्द्र कोड:</b> ${esc(n.nodalCentreCode || '—')}</span>
  </div>
  <div class="nodal-name">${esc(n.nodalCentre || '—')}${n.mapped ? '' : ' (Not mapped)'}</div>
  <div class="meta-line">
    <span><b>कुल परीक्षा केन्द्र:</b> ${fmt(n.totalCentres)}</span>
    <span><b>कुल अपेक्षित उत्तरपुस्तिकाएँ:</b> ${fmt(n.totalCopies)}</span>
  </div>
  <table class="grid">
    <thead>
      <tr>
        <th>क्र.सं.</th>
        <th>केन्द्र कोड</th>
        <th>परीक्षा केन्द्र</th>
        <th>प्रश्नपत्र कोड - विषय (प्रतियाँ)</th>
        <th>कुल प्रतियाँ</th>
        <th>वास्तविक प्राप्त प्रतियों की संख्या</th>
      </tr>
    </thead>
    <tbody>
      ${centreRows}
      <tr class="total">
        <td colspan="4" class="r">योग</td>
        <td class="c"><b>${fmt(n.totalCopies)}</b></td>
        <td></td>
      </tr>
    </tbody>
  </table>
</section>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="hi">
<head>
  <meta charset="utf-8" />
  <title>संलग्नक — परीक्षा केन्द्रवार उत्तरपुस्तिका विवरण – ${esc(examDot)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: "Noto Sans Devanagari", "Mangal", Calibri, Arial, sans-serif;
      margin: 0; color: #111; font-size: 12px;
    }
    .annexure { padding: 10mm 12mm; }
    .annexure--break { page-break-after: always; }
    .title {
      margin: 0 0 12px; text-align: center; font-size: 16px; font-weight: 700;
    }
    .meta-line {
      display: flex; justify-content: space-between; gap: 16px;
      margin: 4px 0; font-size: 13px;
    }
    .nodal-name { margin: 6px 0 10px; font-size: 13px; font-weight: 600; }
    table.grid { width: 100%; border-collapse: collapse; margin-top: 8px; }
    table.grid th, table.grid td {
      border: 1px solid #111; padding: 5px 6px; vertical-align: top;
    }
    table.grid th {
      background: #111; color: #fff; font-size: 11.5px; font-weight: 700;
      text-align: center;
    }
    .c { text-align: center; }
    .r { text-align: right; font-weight: 700; }
    .papers { font-size: 11px; line-height: 1.45; }
    .recv { min-width: 90px; min-height: 28px; }
    .total td { background: #f3f4f6; font-weight: 700; }
    @media print {
      .annexure { padding: 8mm 10mm; }
      .annexure--break { page-break-after: always; }
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
${pages}
</body>
</html>`;
}
