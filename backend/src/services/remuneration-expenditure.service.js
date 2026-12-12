const copyScanService = require('./copy-scan-status.service');
const examScheduleService = require('./exam-schedule.service');

/**
 * Evaluation expenditure overview (copy rem only this phase — no new TA/DA).
 *
 * Total Budget     = Exam Schedule (All dates) UG copies × ₹20 + PG copies × ₹25
 *                    (same totals as Exam Schedule page with Exam date = All)
 * Actual Spend     = received-after-eval UG×20 + PG×25 (live evaluated copies)
 * Total Paid       = payment-list RemunerationUG + RemunerationPG (completed payments)
 * Pending Payment  = max(0, Actual − Paid)
 * Budget Balance   = Budget − Actual
 *
 * Reused by VC remuneration drill-down and Remuneration Summary.
 */

const UG_RATE = 20;
const PG_RATE = 25;
const DEFAULT_YEAR = '2027';

const num = (v) => Number(v) || 0;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const emptyExpenditure = () => ({
  ugRate: UG_RATE,
  pgRate: PG_RATE,
  copies: {
    codedUg: 0,
    codedPg: 0,
    scheduleUg: 0,
    schedulePg: 0,
    evaluatedUg: 0,
    evaluatedPg: 0,
    examDatesTotal: 0,
  },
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
      'Exam Schedule (All exam dates) paper copies × rates (UG×₹20 + PG×₹25). Papers with 0 copies excluded.',
    actualSource:
      'Real-time evaluated copies (Lot_Allotment DateReceived / receivedAfterEval) × rates. DA/TA excluded this phase.',
    paidSource:
      'Proc_ExaminerPaymentList copy remuneration (Remuneration UG+PG) for completed payment records.',
  },
});

/** Sum UG/PG copies from Exam Schedule (All dates), skipping 0-copy papers. */
const scheduleCopyTotals = async (year) => {
  const schedule = await examScheduleService.getSchedule({
    year,
    date: 'all',
    level: 'all',
  });
  let scheduleUg = 0;
  let schedulePg = 0;
  const dates = new Set();
  for (const row of schedule.rows || []) {
    const copies = num(row.totalStudents);
    if (copies <= 0) continue;
    const level = String(row.level || '').toUpperCase();
    if (level === 'UG') scheduleUg += copies;
    else if (level === 'PG') schedulePg += copies;
    if (row.examDate) dates.add(String(row.examDate).slice(0, 10));
  }
  return {
    scheduleUg,
    schedulePg,
    examDatesTotal: dates.size,
    available: schedule.available !== false,
  };
};

/**
 * @param {{ year?: string, paidRows?: Array<{ remunerationUg?: number, remunerationPg?: number }> }} opts
 */
const buildExpenditureOverview = async ({ year = DEFAULT_YEAR, paidRows = [] } = {}) => {
  const y = String(year || DEFAULT_YEAR).trim() || DEFAULT_YEAR;
  const [ugPipe, pgPipe, schedule] = await Promise.all([
    copyScanService.getStatus({ year: y, level: 'ug' }),
    copyScanService.getStatus({ year: y, level: 'pg' }),
    scheduleCopyTotals(y),
  ]);

  const scheduleUg = num(schedule.scheduleUg);
  const schedulePg = num(schedule.schedulePg);
  const evaluatedUg = num(ugPipe?.stages?.receivedAfterEval);
  const evaluatedPg = num(pgPipe?.stages?.receivedAfterEval);

  // Budget from Exam Schedule (All dates) — matches Exam Schedule KPI Total Copies.
  const budgetUg = scheduleUg * UG_RATE;
  const budgetPg = schedulePg * PG_RATE;
  const actualUg = evaluatedUg * UG_RATE;
  const actualPg = evaluatedPg * PG_RATE;

  let paidUg = 0;
  let paidPg = 0;
  for (const r of paidRows) {
    paidUg += num(r.remunerationUg);
    paidPg += num(r.remunerationPg);
  }

  const totalBudget = round2(budgetUg + budgetPg);
  const actualExpenditure = round2(actualUg + actualPg);
  const totalPaid = round2(paidUg + paidPg);
  const pendingPayment = round2(Math.max(0, actualExpenditure - totalPaid));
  const budgetBalance = round2(totalBudget - actualExpenditure);
  const utilizationPct = totalBudget > 0 ? round2((actualExpenditure / totalBudget) * 100) : 0;

  return {
    ...emptyExpenditure(),
    copies: {
      // codedUg/codedPg kept as schedule aliases for older UI bindings
      codedUg: scheduleUg,
      codedPg: schedulePg,
      scheduleUg,
      schedulePg,
      evaluatedUg,
      evaluatedPg,
      examDatesTotal: num(schedule.examDatesTotal),
    },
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
  };
};

module.exports = {
  UG_RATE,
  PG_RATE,
  emptyExpenditure,
  buildExpenditureOverview,
};
