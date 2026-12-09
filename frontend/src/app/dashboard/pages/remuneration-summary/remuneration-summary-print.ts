/** Portal PDF helpers for Examiner Remuneration Summary (Approved). */

export interface SummaryPdfRow {
  evlCode: string | null;
  examinerName: string | null;
  natureOfAppointment: string | null;
  bankAccNo: string | null;
  ifsc: string | null;
  subject: string | null;
  total: number;
  twf: number;
  da: number;
  ta: number;
  grossAmount: number;
  tds: number;
  netAmount: number;
  voucherNo: string | null;
  approvedOn: string | null;
}

export interface SummaryPdfPayload {
  reportAsOn: string;
  rows: SummaryPdfRow[];
}

function esc(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmt(n: number): string {
  return Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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

export function buildSummaryPdfHtml(data: SummaryPdfPayload): string {
  const body = data.rows
    .map(
      (r, i) => `<tr>
      <td class="c">${i + 1}</td>
      <td>${esc(r.evlCode)}</td>
      <td>${esc(r.examinerName)}</td>
      <td>${esc(r.natureOfAppointment)}</td>
      <td>${esc(r.bankAccNo)}</td>
      <td>${esc(r.ifsc)}</td>
      <td>${esc(r.subject)}</td>
      <td class="r">${fmt(r.total)}</td>
      <td class="r">${fmt(r.twf)}</td>
      <td class="r">${fmt(r.da)}</td>
      <td class="r">${fmt(r.ta)}</td>
      <td class="r">${fmt(r.grossAmount)}</td>
      <td class="r">${fmt(r.tds)}</td>
      <td class="r net">${fmt(r.netAmount)}</td>
      <td>${esc(r.voucherNo)}</td>
      <td class="c">${esc((r.approvedOn || '').replace(/\//g, '-'))}</td>
    </tr>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Examiner Remuneration Summary (Approved)</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Calibri, Arial, sans-serif; margin: 8mm; color: #111; font-size: 9.5px; }
    .head { text-align: center; margin-bottom: 8px; }
    .head img { height: 52px; }
    .head h1 { margin: 4px 0 0; font-size: 15px; }
    .head h2 { margin: 2px 0 0; font-size: 13px; font-weight: 700; }
    .meta { text-align: right; margin: 4px 0 8px; font-size: 11px; }
    h3 { margin: 0 0 6px; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #222; padding: 3px 4px; vertical-align: middle; }
    th { background: #f3f3f3; font-size: 9px; }
    .c { text-align: center; }
    .r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .net { color: #15803d; font-weight: 700; }
    @page { size: A4 landscape; margin: 6mm; }
    @media print { body { margin: 0; } }
  </style>
</head>
<body>
  <div class="head">
    <img src="https://vbspuresult.org.in/WebAssets/img/logo.png" alt="VBSPU" />
    <h1>Veer Bahadur Singh Purvanchal University, Jaunpur</h1>
    <h2>Examiner Remuneration Summary (Approved)</h2>
  </div>
  <p class="meta"><strong>Report as on:</strong> ${esc(data.reportAsOn)}</p>
  <h3>Examiner wise Approved Remuneration</h3>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Evaluator Code</th>
        <th>Examiner Name</th>
        <th>Nature of Appointment</th>
        <th>Bank Acc. No</th>
        <th>IFSC</th>
        <th>Subject</th>
        <th>Total</th>
        <th>TWF</th>
        <th>DA</th>
        <th>TA</th>
        <th>Gross</th>
        <th>TDS</th>
        <th>Net Amount</th>
        <th>Voucher No</th>
        <th>Approved On</th>
      </tr>
    </thead>
    <tbody>${body}</tbody>
  </table>
</body>
</html>`;
}
