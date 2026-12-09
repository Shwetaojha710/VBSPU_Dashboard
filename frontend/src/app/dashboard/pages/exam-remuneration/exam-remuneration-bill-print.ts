/** Portal-style 3-page bill print: यात्रा भत्ता देयक + ANNEXURE + certificate. */

export interface BillLot {
  lotNo: string | null;
  course: string | null;
  year: string | null;
  paperCode: string | null;
  paperName: string | null;
  level: string | null;
  totalCopies: number;
  returnCopies: number;
  netCopies: number;
  rate: number;
  amount: number;
  dateAllot: string | null;
  dateReceived: string | null;
}

export interface BillLevelBlock {
  lotCount: number;
  rate: number;
  copies: number;
  returned: number;
  net: number;
  amount: number;
  lots: BillLot[];
}

export interface BillDetails {
  billDate?: string;
  profile: {
    evaluatorCode: string | null;
    name: string | null;
    designation: string | null;
    address?: string | null;
    college: string | null;
    subject: string | null;
    natureOfAppointment?: string | null;
    panNo: string | null;
    mobileNo: string | null;
    bankName: string | null;
    bankBranch: string | null;
    bankAccNo: string | null;
    ifsc: string | null;
  };
  ug?: BillLevelBlock;
  pg?: BillLevelBlock;
  summary?: {
    remunerationUg: number;
    remunerationPg: number;
    da: number;
    ta: number;
    paperSetter: number;
    grandTotal: number;
    twf?: number;
    tds?: number;
    amount?: number;
    grossAmount?: number;
    netAmount?: number;
  };
  totalAmount: number;
  status?: string;
}

export interface BillPrintOptions {
  logoUrl: string;
  evaluationDates: string;
  year: string;
  tdsPercent: number;
}

function esc(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function money(n: number): string {
  return Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function spacedPrint(value: string | null | undefined): string {
  const s = String(value || '').trim();
  return s ? esc(s.split('').join(' ')) : '—';
}

function digitBoxesHtml(value: string | null | undefined, length?: number): string {
  const chars = String(value || '').replace(/\s+/g, '').split('');
  const list =
    length && length > 0 ? Array.from({ length }, (_, i) => chars[i] || '') : chars.length ? chars : [''];
  return list.map((ch) => `<span class="digit">${esc(ch)}</span>`).join('');
}

function lotRowsHtml(lots: BillLot[]): string {
  if (!lots.length) {
    return `<tr><td colspan="12" style="text-align:center">No lots.</td></tr>`;
  }
  return lots
    .map(
      (lot, i) => `<tr>
      <td>${i + 1}</td>
      <td>${esc(lot.lotNo)}</td>
      <td>${esc(lot.course)}</td>
      <td>${esc(lot.year)}</td>
      <td>${esc(lot.paperCode)} ${esc(lot.paperName)}</td>
      <td>${esc(lot.dateAllot)}</td>
      <td>${esc(lot.dateReceived)}</td>
      <td class="num">${lot.totalCopies}</td>
      <td class="num">${lot.returnCopies}</td>
      <td class="num">${lot.netCopies}</td>
      <td class="num">${lot.rate}</td>
      <td class="num">${money(lot.amount)}</td>
    </tr>`
    )
    .join('');
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen'
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return `${TENS[t]}${o ? ' ' + ONES[o] : ''}`.trim();
}

/** Indian numbering for bill amount in words. */
export function numberToWords(amount: number): string {
  let n = Math.round(Math.abs(amount || 0));
  if (!n) return 'Zero';
  const crore = Math.floor(n / 1e7);
  n %= 1e7;
  const lakh = Math.floor(n / 1e5);
  n %= 1e5;
  const thousand = Math.floor(n / 1e3);
  n %= 1e3;
  const hundred = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (crore) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigits(thousand)} Thousand`);
  if (hundred) parts.push(`${ONES[hundred]} Hundred`);
  if (rest) parts.push(twoDigits(rest));
  return parts.join(' ');
}

export function printBillHtml(html: string): void {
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
      setTimeout(cleanup, 2000);
    }
  }, 300);
}

export function buildBillPrintHtml(
  bill: BillDetails,
  netWords: string,
  taWords: string,
  options: BillPrintOptions
): string {
  const p = bill.profile;
  const ug = bill.ug;
  const pg = bill.pg;
  const s = bill.summary;
  const da = s?.da ?? 0;
  const ta = s?.ta ?? 0;
  const taTotal = da + ta;
  const gross = s?.grossAmount ?? s?.grandTotal ?? bill.totalAmount;
  const net = s?.netAmount ?? s?.grandTotal ?? bill.totalAmount;
  const tds = s?.tds ?? 0;
  const tdsLabel = options.tdsPercent > 0 ? `Less: TDS @ ${options.tdsPercent}%` : 'Less: TDS';
  const blankRows = Array.from({ length: 6 }, (_, i) => {
    const daCell = i === 0 && da > 0 ? money(da) : '';
    const totCell = i === 0 ? money(taTotal) : '';
    return `<tr><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td>
      <td class="num">${daCell}</td><td class="num">${totCell}</td><td></td></tr>`;
  }).join('');

  return `<!doctype html><html><head><meta charset="utf-8"/><title>Examiner Bill – ${esc(p.evaluatorCode)}</title>
  <style>
    body{font-family:"Noto Sans Devanagari",Arial,sans-serif;color:#111;padding:14px;font-size:12px;background:#fff}
    h1,h2,h3{margin:0;text-align:center}
    .page{page-break-after:always;padding:8px 4px 18px}
    .page:last-child{page-break-after:auto}
    .ta{background:#fff8e7;border:1px solid #d0d5dd;padding:16px 18px}
    .badge{display:inline-block;margin:8px auto 14px;padding:4px 12px;border-radius:999px;background:#1f4b7a;color:#fff;font-size:11px;font-weight:700}
    .center{text-align:center}
    table{width:100%;border-collapse:collapse;margin-top:8px}
    th,td{border:1px solid #333;padding:4px 5px;vertical-align:top}
    th{background:#eef3f8}
    .lots th{background:#1f4b7a;color:#fff}
    .meta td{width:25%}
    .num{text-align:right}
    .deduct{color:#b42318}
    .section{margin-top:14px;font-weight:700}
    .summary{width:360px;margin-left:auto}
    .grand td{background:#1f4b7a;color:#fff;font-weight:700}
    .words{margin-top:12px;padding:8px 10px;background:#eef3f8;border:1px solid #98a2b3}
    .signs{display:flex;justify-content:space-between;gap:10px;margin-top:42px}
    .signs div{flex:1;text-align:center;border-top:1px solid #333;padding-top:6px}
    .ta-top{display:flex;justify-content:space-between;gap:16px;margin:10px 0}
    .ta-top div{line-height:1.55}
    .ta-sign{text-align:right;margin-top:36px}
    .cert-head{display:flex;align-items:center;gap:14px;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:12px}
    .cert-head img{width:64px;height:64px;object-fit:contain}
    .cert-head h3{margin:0;font-size:18px;text-align:left}
    .cert-head p{margin:4px 0 0;font-size:14px;font-weight:600;text-align:left}
    .cert-meta{display:flex;justify-content:space-between;margin:10px 0 8px;font-size:12px}
    .cert-to{text-align:center;font-weight:700;margin:12px 0}
    .id-row{display:flex;align-items:center;gap:10px;margin:8px 0;flex-wrap:wrap}
    .digit{display:inline-flex;align-items:center;justify-content:center;width:18px;height:22px;border:1px solid #111;margin-right:2px;font-weight:700}
    .cert-body{line-height:1.7;margin-top:14px}
    .cert-body u{font-weight:700;text-decoration:underline}
    .cert-signs{display:flex;justify-content:space-between;margin-top:56px}
    .cert-signs div{min-width:40%;text-align:center;border-top:1px solid #111;padding-top:6px}
    @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>
  <section class="page">
    <div class="ta">
      <h2>वीर बहादुर सिंह पूर्वांचल विश्वविद्यालय, जौनपुर</h2>
      <h3 style="margin-top:6px;text-decoration:underline">यात्रा भत्ता देयक</h3>
      <div class="ta-top">
        <div>
          <div><b>परीक्षक रजिस्ट्रेशन नं :</b> ${spacedPrint(p.evaluatorCode)}</div>
          <div><b>विषय :</b> ${esc(p.subject)}</div>
        </div>
        <div>
          <div><b>पैन नं. :</b> ${spacedPrint(p.panNo)}</div>
          <div><b>आई.एफ.एस.सी. कोड :</b> ${spacedPrint(p.ifsc)}</div>
          <div><b>बैंक का नाम :</b> ${esc(p.bankName)}${p.bankBranch ? ', ' + esc(p.bankBranch) : ''}</div>
          <div><b>खाता संख्या :</b> ${spacedPrint(p.bankAccNo)}</div>
          <div><b>मोबाइल नं. :</b> ${spacedPrint(p.mobileNo)}</div>
        </div>
      </div>
      <p><b>1. नाम :</b> ${esc(p.name)}</p>
      <p><b>2. पद और पता :</b> ${esc([p.designation, p.college, p.address].filter(Boolean).join(', '))}</p>
      <p><b>3. यात्रा का विवरण :</b></p>
      <table>
        <thead>
          <tr>
            <th colspan="2">प्रस्थान</th><th colspan="2">आगमन</th>
            <th rowspan="2">यात्रा का साधन व श्रेणी</th><th rowspan="2">किराया रेल / वायुयान</th>
            <th rowspan="2">अनुमानित व्यय दर</th><th rowspan="2">सड़क भत्ता</th>
            <th colspan="2">ठहरने का भत्ता</th><th colspan="2">योग</th>
          </tr>
          <tr><th>स्थान</th><th>तिथि</th><th>स्थान</th><th>तिथि</th><th>दिन</th><th>राशि</th><th>रु०</th><th>पै०</th></tr>
          <tr><th>1</th><th>2</th><th>3</th><th>4</th><th>5</th><th>6</th><th>7</th><th>8</th><th>9</th><th>10</th><th>11</th><th>12</th></tr>
        </thead>
        <tbody>
          ${blankRows}
          <tr><td colspan="10"><b>योग</b></td><td class="num"><b>${money(taTotal)}</b></td><td></td></tr>
        </tbody>
      </table>
      <p>प्रमाणित किया जाता है कि उपर्युक्त विवरण मेरी जानकारी एवं विश्वास के अनुसार सही है तथा यात्रा का व्यय यथासंभव कम से कम किया गया है।</p>
      <p><b>राशि रु०</b> ${money(taTotal)} (${esc(taWords)})</p>
      <div class="ta-sign">हस्ताक्षर</div>
    </div>
  </section>

  <section class="page">
    <h1>Veer Bahadur Singh Purvanchal University, Jaunpur</h1>
    <div class="center"><span class="badge">ANNEXURE — EVALUATION REMUNERATION</span></div>
    <table class="meta">
      <tr><td><b>Evaluator Code</b><br/>${esc(p.evaluatorCode)}</td><td><b>Bill Date</b><br/>${esc(bill.billDate || '')}</td>
      <td><b>Examiner Name</b><br/>${esc(p.name || '')}</td><td><b>Subject</b><br/>${esc(p.subject || '')}</td></tr>
      <tr><td colspan="2"><b>College</b><br/>${esc(p.college || '')}</td><td><b>Nature of Appointment</b><br/>${esc(p.natureOfAppointment || '')}</td>
      <td><b>PAN No</b><br/>${esc(p.panNo || '')}</td></tr>
      <tr><td colspan="2"><b>Bank / A/c No.</b><br/>A/c No. ${esc(p.bankAccNo || '')}, IFSC: ${esc(p.ifsc || '')}</td>
      <td colspan="2"><b>Mobile</b><br/>${esc(p.mobileNo || '')}</td></tr>
    </table>
    ${
      ug
        ? `<div class="section">COPIES EVALUATED — UG (${ug.lotCount} LOT(S), RS ${ug.rate} PER COPY)</div>
    <table class="lots"><thead><tr>
      <th>S.No</th><th>Lot No</th><th>Course</th><th>Year</th><th>Paper</th><th>Allotted</th><th>Received</th>
      <th>Copies</th><th>Returned</th><th>Net</th><th>Rate</th><th>Amount (Rs)</th>
    </tr></thead><tbody>${lotRowsHtml(ug.lots)}</tbody>
    <tfoot><tr><td colspan="7"><b>UG Total</b></td><td class="num">${ug.copies}</td><td class="num">${ug.returned}</td>
    <td class="num">${ug.net}</td><td></td><td class="num">${money(ug.amount)}</td></tr></tfoot></table>`
        : ''
    }
    ${
      pg && pg.lotCount
        ? `<div class="section">COPIES EVALUATED — PG (${pg.lotCount} LOT(S), RS ${pg.rate} PER COPY)</div>
    <table class="lots"><thead><tr>
      <th>S.No</th><th>Lot No</th><th>Course</th><th>Year</th><th>Paper</th><th>Allotted</th><th>Received</th>
      <th>Copies</th><th>Returned</th><th>Net</th><th>Rate</th><th>Amount (Rs)</th>
    </tr></thead><tbody>${lotRowsHtml(pg.lots)}</tbody>
    <tfoot><tr><td colspan="7"><b>PG Total</b></td><td class="num">${pg.copies}</td><td class="num">${pg.returned}</td>
    <td class="num">${pg.net}</td><td></td><td class="num">${money(pg.amount)}</td></tr></tfoot></table>`
        : ''
    }
    <table class="summary">
      <tr><td>Remuneration UG (${ug?.net ?? 0} copies)</td><td class="num">${money(s?.remunerationUg ?? 0)}</td></tr>
      <tr><td>Remuneration PG (${pg?.net ?? 0} copies)</td><td class="num">${money(s?.remunerationPg ?? 0)}</td></tr>
      <tr><td>Gross Amount (Rs)</td><td class="num">${money(gross)}</td></tr>
      <tr><td>${esc(tdsLabel)}</td><td class="num deduct">${tds > 0 ? '-' : ''}${money(tds)}</td></tr>
      <tr class="grand"><td>Net Amount (Rs)</td><td class="num">${money(net)}</td></tr>
    </table>
    <p class="words"><b>Net amount in words:</b> ${esc(netWords)}</p>
    <div class="signs">
      <div>Examiner's Signature</div><div>Checked By</div>
      <div>Coordinator Signature</div><div>Controller of Examinations</div>
    </div>
  </section>

  <section class="page">
    <div class="cert-head">
      <img src="${esc(options.logoUrl)}" alt="VBSPU" />
      <div>
        <h3>वीर बहादुर सिंह पूर्वांचल विश्वविद्यालय, जौनपुर</h3>
        <p>केन्द्रीय मूल्यांकन केन्द्र</p>
      </div>
    </div>
    <div class="cert-meta">
      <span>विषम सेमेस्टर / केन्द्रीय मूल्यांकन / ${esc(options.year)}</span>
      <span>दिनांक: ${esc(bill.billDate || '')}</span>
    </div>
    <p class="cert-to">जिस किसी से सम्बन्धित हो</p>
    <div class="id-row"><b>परीक्षक रजिस्ट्रेशन नं०</b> ${digitBoxesHtml(p.evaluatorCode)}</div>
    <div class="id-row"><b>परीक्षक मोबाइल नं०</b> ${digitBoxesHtml(p.mobileNo, 10)}</div>
    <p class="cert-body">
      प्रमाणित किया जाता है कि प्रो० / डॉ० / श्री <u>${esc(p.name || '—')}</u><br/>
      <u>${esc(p.college || '—')}</u>
      ने दिनांक <u>${esc(options.evaluationDates)}</u>
      को विषय <u>${esc(p.subject || '—')}</u>
      की उत्तर पुस्तिकाओं का मूल्यांकन किया।
    </p>
    <div class="cert-signs">
      <div>जाँचकर्ता</div>
      <div>समन्वयक, केन्द्रीय मूल्यांकन केन्द्र</div>
    </div>
  </section>
  </body></html>`;
}
