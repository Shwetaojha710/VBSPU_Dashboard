const remunerationService = require('./remuneration-summary.service');
const nodalService = require('./nodal-centre-copy-count.service');
const copyScanService = require('./copy-scan-status.service');

/*
 * VC drill-down charts for examiner remuneration and nodal-centre copy counts.
 * Both reuse the read-only report services and only aggregate their rows here.
 * PAN / bank details are never passed on.
 *
 * Remuneration procedures exist only in PU_2027; nodal-centre data only in the main
 * (current-session) database. Other years have no such records, so they return zeros.
 *
 * Expenditure overview (copy rem only this phase — no new TA/DA):
 *   Total Budget     = barcode-coded UG×20 + PG×25 (expected if all coded are evaluated)
 *   Actual Spend     = received-after-eval UG×20 + PG×25 (live evaluated copies)
 *   Total Paid       = payment-list RemunerationUG + RemunerationPG (completed payments)
 *   Pending Payment  = max(0, Actual − Paid)
 *   Budget Balance   = Budget − Actual
 */

const YEARS = ['2026', '2027'];
const DATA_YEAR = '2027';
const TTL_MS = 5 * 60 * 1000;
const UG_RATE = 20;
const PG_RATE = 25;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const emptyExpenditure = () => ({
  ugRate: UG_RATE,
  pgRate: PG_RATE,
  copies: { codedUg: 0, codedPg: 0, evaluatedUg: 0, evaluatedPg: 0 },
  totalBudget: 0,
  actualExpenditure: 0,
  totalPaid: 0,
  pendingPayment: 0,
  budgetBalance: 0,
  utilizationPct: 0,
  breakdown: {
    budgetUg: 0,
    budgetPg: 0,
    actualUg: 0,
    actualPg: 0,
    paidUg: 0,
    paidPg: 0,
  },
  notes: {
    budgetSource:
      'Expected copy remuneration if all barcode-coded copies are evaluated (UG×20 + PG×25). No separate budget master in portal DB.',
    actualSource:
      'Real-time evaluated copies (Lot_Allotment DateReceived / receivedAfterEval) × rates. DA/TA excluded this phase.',
    paidSource:
      'Proc_ExaminerPaymentList copy remuneration (Remuneration UG+PG) for completed payment records.',
  },
});

const resolveYear = (raw) => {
  const y = String(raw || '').trim();
  return YEARS.includes(y) ? y : YEARS[YEARS.length - 1];
};

const num = (v) => Number(v) || 0;

/** Spelling variants in PU_Evaluators_Final.subject that name the same subject. */
const SUBJECT_ALIASES = [
  // Ancient History, Acient History, ANC HISTORY, Ancient Indian History, Archaeology & Culture …
  { pattern: /^an?c(?:i?e?nt)?\.?\s*(?:indian\s*)?history\b/, label: 'Ancient History' },
];

/** Groups subject names that differ only in case, spacing, punctuation or a known misspelling. */
const canonicalSubject = (raw) => {
  const label = titleCase(raw);
  if (!label) return 'Not specified';
  const key = label.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const alias = SUBJECT_ALIASES.find((a) => a.pattern.test(key));
  return alias ? alias.label : label;
};

const titleCase = (s) =>
  String(s || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

/** Small per-key cache; concurrent callers share one load. */
const memo = () => {
  const store = new Map();
  return (key, load) => {
    const hit = store.get(key);
    if (hit && (hit.pending || Date.now() - hit.at < TTL_MS)) return hit.pending || Promise.resolve(hit.value);
    const pending = load()
      .then((value) => {
        store.set(key, { at: Date.now(), value });
        return value;
      })
      .catch((err) => {
        store.delete(key);
        throw err;
      });
    store.set(key, { pending });
    return pending;
  };
};

const remunerationCache = memo();
const nodalCache = memo();

const STATUS_LABELS = { S: 'Sent (pending)', A: 'Approved', D: 'Declined', C: 'Draft' };

const emptyCopyEstimate = () => ({
  ugRate: UG_RATE,
  pgRate: PG_RATE,
  /** All evaluated copies (UG+PG) — like attendance “all dates” copy sum. */
  totalCopies: 0,
  evaluatedUg: 0,
  evaluatedPg: 0,
  /** Copies already in approval / payment (done). */
  inApprovalUg: 0,
  inApprovalPg: 0,
  inApprovalCopies: 0,
  /** Remaining = evaluated − in-approval → estimate. */
  ugCopies: 0,
  pgCopies: 0,
  ugCost: 0,
  pgCost: 0,
  estimatedAmount: 0,
});

const emptyRemuneration = (year) => ({
  year,
  available: false,
  kpis: { approvedExaminers: 0, grossAmount: 0, tds: 0, netAmount: 0, pendingExaminers: 0, pendingAmount: 0, copies: 0 },
  status: Object.entries(STATUS_LABELS).map(([code, label]) => ({ code, label, examiners: 0, amount: 0 })),
  breakdown: { remunerationUg: 0, remunerationPg: 0, paperSetter: 0, da: 0, ta: 0, tds: 0, twf: 0, netAmount: 0 },
  expenditure: emptyExpenditure(),
  copyEstimate: emptyCopyEstimate(),
  subjects: [],
  natures: [],
  days: [],
});

const loadRemuneration = async (year) => {
  const [paid, approval, ugPipe, pgPipe] = await Promise.all([
    remunerationService.getReport({ view: 'summary' }),
    remunerationService.getReport({ view: 'approval' }),
    copyScanService.getStatus({ year, level: 'ug' }),
    copyScanService.getStatus({ year, level: 'pg' }),
  ]);
  const rows = paid.rows || [];
  const approvals = approval.rows || [];

  const codedUg = num(ugPipe?.stages?.barcodeCoded);
  const codedPg = num(pgPipe?.stages?.barcodeCoded);
  const evaluatedUg = num(ugPipe?.stages?.receivedAfterEval);
  const evaluatedPg = num(pgPipe?.stages?.receivedAfterEval);
  const budgetUg = codedUg * UG_RATE;
  const budgetPg = codedPg * PG_RATE;
  const actualUg = evaluatedUg * UG_RATE;
  const actualPg = evaluatedPg * PG_RATE;
  const totalBudget = round2(budgetUg + budgetPg);
  const actualExpenditure = round2(actualUg + actualPg);

  const status = Object.entries(STATUS_LABELS).map(([code, label]) => {
    const list = approvals.filter((r) => r.status === code);
    // Net amount: the approval table's GrossAmount is already net of TWF, so it differs from the
    // payment list's gross; net is the same figure in both.
    return { code, label, examiners: list.length, amount: list.reduce((n, r) => n + num(r.netAmount), 0) };
  });
  const pending = status.find((s) => s.code === 'S');

  const breakdown = {
    remunerationUg: 0, remunerationPg: 0, paperSetter: 0, da: 0, ta: 0, tds: 0, twf: 0, netAmount: 0,
  };
  const subjects = new Map();
  const natures = new Map();
  const days = new Map();
  let copies = 0;
  let paidUg = 0;
  let paidPg = 0;
  let inApprovalUg = 0;
  let inApprovalPg = 0;

  // Paid / approved payment-list copies → already through approval.
  for (const r of rows) {
    inApprovalUg += num(r.totalCopiesUg);
    inApprovalPg += num(r.totalCopiesPg);
  }

  // Pending / sent-to-account (S) also count as “in approval”, not estimate.
  for (const r of approvals) {
    if (r.status !== 'S') continue;
    inApprovalUg += num(r.totalCopiesUg);
    inApprovalPg += num(r.totalCopiesPg);
  }

  for (const r of rows) {
    const rowCopies = num(r.totalCopiesUg) + num(r.totalCopiesPg);
    copies += rowCopies;
    const remUg = num(r.remunerationUg);
    const remPg = num(r.remunerationPg);
    breakdown.remunerationUg += remUg;
    breakdown.remunerationPg += remPg;
    paidUg += remUg;
    paidPg += remPg;
    breakdown.paperSetter += num(r.paperSetter);
    breakdown.da += num(r.da);
    breakdown.ta += num(r.ta);
    breakdown.tds += num(r.tds);
    breakdown.twf += num(r.twf);
    breakdown.netAmount += num(r.netAmount);

    const subject = canonicalSubject(r.subject);
    if (!subjects.has(subject)) subjects.set(subject, { label: subject, examiners: 0, copies: 0, grossAmount: 0, netAmount: 0, rows: [] });
    const s = subjects.get(subject);
    s.examiners += 1;
    s.copies += rowCopies;
    s.grossAmount += num(r.grossAmount);
    s.netAmount += num(r.netAmount);
    s.rows.push({
      evlCode: r.evlCode,
      examinerName: r.examinerName,
      college: r.college,
      copies: rowCopies,
      grossAmount: num(r.grossAmount),
      netAmount: num(r.netAmount),
      approvedOn: r.approvedOnDisplay || r.approvedOn || null,
    });

    const nature = titleCase(r.natureOfAppointment) || 'Not specified';
    natures.set(nature, (natures.get(nature) || 0) + 1);

    if (r.approvedOn) {
      const d = days.get(r.approvedOn) || { date: r.approvedOn, examiners: 0, netAmount: 0 };
      d.examiners += 1;
      d.netAmount += num(r.netAmount);
      days.set(r.approvedOn, d);
    }
  }

  const totalPaid = round2(paidUg + paidPg);
  const pendingPayment = round2(Math.max(0, actualExpenditure - totalPaid));
  const budgetBalance = round2(totalBudget - actualExpenditure);
  const utilizationPct = totalBudget > 0 ? round2((actualExpenditure / totalBudget) * 100) : 0;

  // Estimate = evaluated copies not yet in approval/payment (UG×20 + PG×25).
  const estUg = Math.max(0, evaluatedUg - inApprovalUg);
  const estPg = Math.max(0, evaluatedPg - inApprovalPg);
  const ugCost = round2(estUg * UG_RATE);
  const pgCost = round2(estPg * PG_RATE);
  const copyEstimate = {
    ...emptyCopyEstimate(),
    totalCopies: evaluatedUg + evaluatedPg,
    evaluatedUg,
    evaluatedPg,
    inApprovalUg,
    inApprovalPg,
    inApprovalCopies: inApprovalUg + inApprovalPg,
    ugCopies: estUg,
    pgCopies: estPg,
    ugCost,
    pgCost,
    estimatedAmount: round2(ugCost + pgCost),
  };

  let cumulative = 0;
  return {
    year,
    available: true,
    kpis: {
      approvedExaminers: rows.length,
      grossAmount: num(paid.summary?.grossAmount),
      tds: num(paid.summary?.tds),
      netAmount: num(paid.summary?.netAmount),
      pendingExaminers: pending?.examiners || 0,
      pendingAmount: pending?.amount || 0,
      copies,
    },
    status,
    breakdown,
    expenditure: {
      ...emptyExpenditure(),
      copies: { codedUg, codedPg, evaluatedUg, evaluatedPg },
      totalBudget,
      actualExpenditure,
      totalPaid,
      pendingPayment,
      budgetBalance,
      utilizationPct,
      breakdown: {
        budgetUg: round2(budgetUg),
        budgetPg: round2(budgetPg),
        actualUg: round2(actualUg),
        actualPg: round2(actualPg),
        paidUg: round2(paidUg),
        paidPg: round2(paidPg),
      },
    },
    copyEstimate,
    subjects: [...subjects.values()]
      .sort((a, b) => b.netAmount - a.netAmount)
      .map((s) => ({ ...s, rows: s.rows.sort((a, b) => b.netAmount - a.netAmount) })),
    natures: [...natures.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value),
    days: [...days.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => {
        cumulative += d.netAmount;
        return { ...d, netCum: cumulative };
      }),
  };
};

const getVcRemuneration = async ({ year } = {}) => {
  const y = resolveYear(year);
  if (y !== DATA_YEAR) return emptyRemuneration(y);
  return remunerationCache(y, () => loadRemuneration(y));
};

const todayIst = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

/** Exam dates from today (IST) onward; the full list once every exam is over. */
const upcomingDates = (asc) => {
  const today = todayIst();
  const upcoming = asc.filter((d) => d >= today);
  return upcoming.length ? upcoming : asc;
};

const pickDefaultDate = (asc) => {
  if (!asc.length) return null;
  const today = todayIst();
  return asc.find((d) => d >= today) ?? asc[asc.length - 1];
};

const getVcNodal = async ({ year, examDate } = {}) => {
  const y = resolveYear(year);
  const empty = { year: y, available: false, dates: [], examDate: null, summary: { nodalCentres: 0, totalCopies: 0, totalCentres: 0, papers: 0 }, nodalCentres: [] };
  if (y !== DATA_YEAR) return empty;

  const { dates = [] } = await nodalCache('dates', () => nodalService.getFilters());
  const asc = upcomingDates([...new Set(dates)].sort());
  const date = asc.includes(String(examDate || '')) ? String(examDate) : pickDefaultDate(asc);
  if (!date) return { ...empty, available: true };

  const report = await nodalCache(`report-${date}`, () => nodalService.getReport({ examDate: date }));
  return {
    year: y,
    available: true,
    dates: [...asc].reverse(),
    examDate: date,
    summary: report.summary,
    nodalCentres: (report.nodalCentres || [])
      .map((n) => ({
        code: n.nodalCentreCode,
        name: n.nodalCentre,
        copies: n.totalCopies,
        centres: n.totalCentres,
        papers: n.papers.length,
        examCentres: n.centres
          .map((c) => ({ code: c.examCenterCode, name: c.examCentre, copies: c.copies, colleges: c.colleges }))
          .sort((a, b) => b.copies - a.copies),
      }))
      .sort((a, b) => b.copies - a.copies),
  };
};

module.exports = { getVcRemuneration, getVcNodal };
