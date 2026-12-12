const copyScanService = require('./copy-scan-status.service');

/**
 * Evaluation expenditure overview (copy rem only this phase — no new TA/DA).
 *
 * Total Budget     = barcode-coded UG×20 + PG×25 (expected if all coded are evaluated)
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

/**
 * @param {{ year?: string, paidRows?: Array<{ remunerationUg?: number, remunerationPg?: number }> }} opts
 */
const buildExpenditureOverview = async ({ year = DEFAULT_YEAR, paidRows = [] } = {}) => {
  const y = String(year || DEFAULT_YEAR).trim() || DEFAULT_YEAR;
  const [ugPipe, pgPipe] = await Promise.all([
    copyScanService.getStatus({ year: y, level: 'ug' }),
    copyScanService.getStatus({ year: y, level: 'pg' }),
  ]);

  const codedUg = num(ugPipe?.stages?.barcodeCoded);
  const codedPg = num(pgPipe?.stages?.barcodeCoded);
  const evaluatedUg = num(ugPipe?.stages?.receivedAfterEval);
  const evaluatedPg = num(pgPipe?.stages?.receivedAfterEval);

  const budgetUg = codedUg * UG_RATE;
  const budgetPg = codedPg * PG_RATE;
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
  };
};

module.exports = {
  UG_RATE,
  PG_RATE,
  emptyExpenditure,
  buildExpenditureOverview,
};
