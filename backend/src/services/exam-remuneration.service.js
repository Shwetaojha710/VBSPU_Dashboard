const { getPool2ForDatabase, getPool3, sql } = require('../config/db');
const {
  exactSubject,
  subjectMatches,
  loadPortalSubjectNatureFilters,
  loadEvaluatorSubjectMap,
} = require('./remuneration-filters');

/**
 * Examiner Remuneration Report — portal mirror (read-only SELECT).
 * Source: http://103.163.166.62/Admin/ExaminerRenumerationReport?Status=P
 * Data: PU_2027 GetExaminerRenumerationReport + tbl_ExaminerRemunerationApproval
 *       + Lot_Allotment DA days + tbl_LotAllotAllowance TA km.
 * No inserts/updates — dashboard only selects and displays.
 */

const clean = (value) => {
  if (value == null) return null;
  const s = String(value).replace(/^[`'\s]+|[`'\s]+$/g, '').trim();
  return s || null;
};

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

const round2 = (value) => Math.round((num(value) + Number.EPSILON) * 100) / 100;

const isInternal = (nature) => /INTERNAL/i.test(String(nature || ''));
const isAidedOrGov = (nature) => /AIDED|GOVERNMENT/i.test(String(nature || ''));
const isSelfFinance = (nature) => /SELF\s*FINANCE/i.test(String(nature || '').replace(/\s+/g, ' '));
const daRate = (nature) => (isSelfFinance(nature) ? 540 : 600);

const normalizeStatus = (approvalStatus) => {
  if (!approvalStatus) return 'P';
  const s = String(approvalStatus).trim().toUpperCase();
  if (s === 'D') return 'P'; // declined → treat as pending again (portal)
  if (['P', 'C', 'S', 'A'].includes(s)) return s;
  return 'P';
};

const YEARS = ['2026', '2027'];
const CURRENT_YEAR = '2027';

const resolveYear = (raw) => {
  const y = String(raw || '').trim();
  return YEARS.includes(y) ? y : CURRENT_YEAR;
};

/**
 * Session database for the year: 2027 → PU_2027 (DB3), 2026 → PU_2026.
 * Returns null pool when that database has no remuneration procedures (PU_2026 today).
 */
const poolForYear = async (year) => {
  const y = resolveYear(year);
  const database = `PU_${y}`;
  const pool = y === CURRENT_YEAR ? await getPool3() : await getPool2ForDatabase(database);
  const check = await pool.request().query(`
    SELECT CASE WHEN OBJECT_ID('dbo.GetExaminerRenumerationReport') IS NOT NULL
                 AND OBJECT_ID('dbo.Proc_GetExaminerRemunerationApproval') IS NOT NULL THEN 1 ELSE 0 END AS ok`);
  const available = Number(check.recordset?.[0]?.ok) === 1;
  return { year: y, database, pool: available ? pool : null, available };
};

const getFilters = async ({ year } = {}) => {
  const { year: y, database, pool, available } = await poolForYear(year);
  if (!pool) {
    return { subjects: [], natures: [], year: y, database, available, defaultStatus: 'P' };
  }
  const { subjects, natures } = await loadPortalSubjectNatureFilters(pool, { cleanNature: clean });
  return {
    subjects,
    natures,
    year: y,
    database,
    available,
    defaultStatus: 'P',
  };
};

const executeReportSp = async (pool, { examinerCode, subject, nature }) => {
  const result = await pool
    .request()
    .input('ExaminerCode', sql.VarChar(20), examinerCode || null)
    .input('SubjectId', sql.VarChar(600), subject || null)
    .input('NatureCollege', sql.VarChar(300), nature || null)
    .execute('dbo.GetExaminerRenumerationReport');
  return result.recordset || [];
};

const loadApprovalMap = async (pool) => {
  const result = await pool.request().execute('dbo.Proc_GetExaminerRemunerationApproval');
  const map = new Map();
  for (const r of result.recordset || []) {
    const code = clean(r.EvaluatorCode);
    if (!code) continue;
    map.set(code.toUpperCase(), {
      status: clean(r.Status),
      remark: clean(r.Remark),
      voucherNo: clean(r.VoucherNo),
      da: r.DA != null ? num(r.DA) : null,
      ta: r.TA != null ? num(r.TA) : null,
      grossAmount: r.GrossAmount != null ? num(r.GrossAmount) : null,
      tds: r.TDS != null ? num(r.TDS) : null,
      twf: r.TWF != null ? num(r.TWF) : null,
      netAmount: r.NetAmount != null ? num(r.NetAmount) : null,
      twfWaived: Boolean(r.TWFWaived),
      twfApplied: Boolean(r.TWFApplied),
      tdsWaived: Boolean(r.TDSWaived),
      tdsApplied: Boolean(r.TDSApplied),
    });
  }
  return map;
};

/** Distinct allot days with NoOfCopies > 30 — same rule as Proc_ExaminerDACalculate @Action=1. */
const loadDaDaysMap = async (pool) => {
  const result = await pool.request().query(`
    SELECT LTRIM(RTRIM(LA.ExaminerCode)) AS ExaminerCode,
           COUNT(DISTINCT CAST(LA.AllotDate AS DATE)) AS TotalDays
    FROM dbo.Lot_Allotment LA WITH (NOLOCK)
    WHERE ISNULL(LTRIM(RTRIM(LA.ExaminerCode)), '') <> ''
      AND LA.AllotDate IS NOT NULL
      AND ISNULL(LA.NoOfCopies, 0) > 30
    GROUP BY LTRIM(RTRIM(LA.ExaminerCode))
  `);
  const map = new Map();
  for (const r of result.recordset || []) {
    map.set(String(r.ExaminerCode).trim().toUpperCase(), num(r.TotalDays));
  }
  return map;
};

/** Sum of TA distances from tbl_LotAllotAllowance (portal: "{km} km × ₹5"). */
const loadTaKmMap = async (pool) => {
  const result = await pool.request().query(`
    SELECT LTRIM(RTRIM(ExaminerCode)) AS ExaminerCode,
           SUM(CASE WHEN AllowanceType = 'TA' THEN ISNULL(Distance, 0) ELSE 0 END) AS taKm
    FROM dbo.tbl_LotAllotAllowance WITH (NOLOCK)
    GROUP BY LTRIM(RTRIM(ExaminerCode))
  `);
  const map = new Map();
  for (const r of result.recordset || []) {
    map.set(String(r.ExaminerCode).trim().toUpperCase(), num(r.taKm));
  }
  return map;
};

const computeRow = (raw, approval, daDays, taKm) => {
  const code = clean(raw.EVL_Code);
  const key = (code || '').toUpperCase();
  const nature = clean(raw.NatureCollege);
  const remUg = num(raw.RenumerationUG);
  const remPg = num(raw.RenumerationPG);
  const remTotal = remUg + remPg;
  const copiesUg = num(raw.TotalCopiesUG);
  const copiesPg = num(raw.TotalCopiesPG);
  const paperSetter = num(raw.PaperSetter);
  const spDa = num(raw.DA);
  const spTa = num(raw.TravelingAllowance);

  const status = normalizeStatus(approval?.status);
  const hasStoredAmounts =
    approval &&
    ['C', 'S', 'A'].includes(status) &&
    (approval.grossAmount != null || approval.da != null || approval.ta != null);

  // Portal TWF/TDS rules (pending / default before account edits)
  const twfDefault = isInternal(nature) ? round2(remTotal * 0.05) : 0;
  const tdsDefault = isAidedOrGov(nature) ? round2(remTotal * 0.1) : 0;

  // DA: use tblAllowance when set; else Proc_ExaminerDACalculate rule
  const days = num(daDays);
  const rate = daRate(nature);
  const calcDa = days * rate;
  // Sent / approved rows show the DA & TA saved with the approval, so the columns add up to the stored gross.
  const storedDa = hasStoredAmounts && approval.da != null;
  const storedTa = hasStoredAmounts && approval.ta != null;
  const kpiDa = storedDa ? num(approval.da) : spDa > 0 ? spDa : calcDa;
  const displayDa = kpiDa;
  // Portal style: "2400.00 / 4 day(s) x 600"
  const daLabel =
    spDa <= 0 && days > 0 && round2(calcDa) === round2(kpiDa)
      ? `${round2(calcDa).toFixed(2)} / ${days} day(s) x ${rate}`
      : null;

  // TA: km × ₹5 (portal label); fall back to tblAllowance TA
  const km = num(taKm);
  const calcTa = round2(km * 5);
  const kpiTa = storedTa ? num(approval.ta) : calcTa > 0 ? calcTa : spTa;
  const displayTa = kpiTa;
  const taLabel = km > 0 && round2(calcTa) === round2(kpiTa) ? `${round2(calcTa).toFixed(2)} / ${km} km x 5` : null;

  const twf = hasStoredAmounts && approval.twf != null ? num(approval.twf) : twfDefault;
  const tds = hasStoredAmounts && approval.tds != null ? num(approval.tds) : tdsDefault;
  const amount = round2(remTotal - twf); // rem after TWF (portal Amount column)

  let gross;
  let net;
  if (hasStoredAmounts && approval.grossAmount != null) {
    gross = num(approval.grossAmount);
    net = approval.netAmount != null ? num(approval.netAmount) : round2(gross - tds);
  } else {
    gross = round2(remTotal - twf + kpiDa + kpiTa + paperSetter);
    net = round2(gross - tds);
  }

  return {
    evlCode: code,
    examinerName: clean(raw.tname),
    examinerCollege: clean(raw.ExaminerCollege),
    natureOfAppointment: nature,
    subject: exactSubject(raw.Subject),
    bankAccNo: clean(raw.BankAcno)?.replace(/^[`']+/, '') || null,
    ifsc: clean(raw.IFSC),
    totalCopiesUg: copiesUg,
    totalCopiesPg: copiesPg,
    totalCopies: copiesUg + copiesPg,
    returnCopies: num(raw.ReturnCopies),
    remunerationUg: remUg,
    remunerationPg: remPg,
    remunerationTotal: remTotal,
    twf,
    amount,
    da: displayDa,
    daKpi: kpiDa,
    daDays: days,
    daLabel,
    ta: displayTa,
    taKpi: kpiTa,
    taKm: km,
    taLabel,
    paperSetter,
    grossAmount: gross,
    tds,
    netAmount: net,
    status,
    voucherNo: approval?.voucherNo || null,
    remark: approval?.remark || null,
  };
};

const emptyKpis = () => ({
  examiners: 0,
  copies: 0,
  copiesUg: 0,
  copiesPg: 0,
  grossAmount: 0,
  netAmount: 0,
  tds: 0,
  twf: 0,
});

const buildKpis = (rows) => {
  const k = emptyKpis();
  for (const r of rows) {
    k.examiners += 1;
    k.copiesUg += num(r.totalCopiesUg);
    k.copiesPg += num(r.totalCopiesPg);
    k.copies += num(r.totalCopies);
    k.grossAmount = round2(k.grossAmount + num(r.grossAmount));
    k.netAmount = round2(k.netAmount + num(r.netAmount));
    k.tds = round2(k.tds + num(r.tds));
    k.twf = round2(k.twf + num(r.twf));
  }
  return k;
};

const getReport = async (filters = {}) => {
  const examinerCode = String(filters.examinerCode || filters.evlCode || '').trim();
  // Portal posts exact #SubjectId option value (do not trim — leading spaces are significant).
  const subject = filters.subject == null || filters.subject === '' ? '' : String(filters.subject);
  const nature = String(filters.nature || filters.natureOfAppointment || '').trim();
  const statusFilter = String(filters.status || 'P').trim().toUpperCase() || 'P';

  const { year, database, pool, available } = await poolForYear(filters.year);
  if (!pool) {
    return {
      totalRecord: 0,
      counts: { P: 0, C: 0, S: 0, A: 0, ALL: 0 },
      kpis: emptyKpis(),
      filters: { examinerCode, subject, nature, status: statusFilter, year, database, available },
      rows: [],
    };
  }
  // Subject filter is case/space-insensitive (unique dropdown labels) — apply in JS after SP.
  const [raw, approvalMap, daDaysMap, taKmMap] = await Promise.all([
    executeReportSp(pool, { examinerCode, subject: '', nature }),
    loadApprovalMap(pool),
    loadDaDaysMap(pool),
    loadTaKmMap(pool),
  ]);

  const subjectMap = await loadEvaluatorSubjectMap(
    pool,
    (raw || []).map((r) => r.EVL_Code)
  );

  let allRows = raw.map((r) => {
    const code = clean(r.EVL_Code);
    const key = (code || '').toUpperCase();
    const row = computeRow(r, approvalMap.get(key) || null, daDaysMap.get(key) || 0, taKmMap.get(key) || 0);
    // Subject column = exact PU_Evaluators_Final.subject
    if (key && subjectMap.has(key)) row.subject = subjectMap.get(key);
    return row;
  });

  if (subject) {
    allRows = allRows.filter((r) => subjectMatches(r.subject, subject));
  }

  const counts = { P: 0, C: 0, S: 0, A: 0, ALL: allRows.length };
  for (const r of allRows) {
    if (counts[r.status] != null) counts[r.status] += 1;
  }

  const rows =
    statusFilter === 'ALL' || statusFilter === ''
      ? allRows
      : allRows.filter((r) => r.status === statusFilter);

  // KPIs follow current status + subject/nature/evl filters (fully dynamic).
  const kpis = buildKpis(rows);

  return {
    totalRecord: rows.length,
    counts,
    kpis,
    filters: {
      examinerCode,
      subject,
      nature,
      status: statusFilter === 'ALL' ? 'ALL' : statusFilter,
      year,
      database,
      available,
    },
    rows,
  };
};

/** Read-only bill view (same SPs as before; no edits). */
const getBillDetails = async (examinerCode) => {
  const code = String(examinerCode || '').trim();
  if (!code) {
    const err = new Error('Examiner code required');
    err.status = 400;
    throw err;
  }

  const pool = await getPool3();
  const [profileResult, lotsResult, report] = await Promise.all([
    pool.request().input('ExaminerCode', sql.VarChar(20), code).execute('Proc_ExaminerBillProfile'),
    pool.request().input('ExaminerCode', sql.VarChar(20), code).execute('Proc_ExaminerBillDetails'),
    getReport({ examinerCode: code, status: 'ALL' }),
  ]);

  const p = profileResult.recordset?.[0] || {};
  const reportRow = report.rows?.[0] || null;
  const lots = (lotsResult.recordset || []).map((r) => ({
    lotNo: clean(r.LotNo),
    course: clean(r.Course),
    year: clean(r.Year),
    paperCode: clean(r.PaperCode),
    paperName: clean(r.PaperName),
    level: clean(r.Level),
    totalCopies: num(r.TotalCopies),
    returnCopies: num(r.ReturnCopies),
    netCopies: num(r.NetCopies),
    rate: num(r.Rate),
    amount: num(r.Amount),
    dateAllot: clean(r.DateAllot),
    dateReceived: clean(r.DateReceived),
  }));

  const isPg = (level) => {
    const s = String(level || '').toUpperCase();
    return s === 'PG' || s.includes('POST') || s.includes('P.G');
  };
  const pgLots = lots.filter((l) => isPg(l.level));
  const ugLots = lots.filter((l) => !isPg(l.level));
  const sumLots = (list, key) => list.reduce((n, row) => n + num(row[key]), 0);

  const remunerationUg = sumLots(ugLots, 'amount') || reportRow?.remunerationUg || 0;
  const remunerationPg = sumLots(pgLots, 'amount') || reportRow?.remunerationPg || 0;
  const da = reportRow?.daKpi ?? reportRow?.da ?? 0;
  const ta = reportRow?.taKpi ?? reportRow?.ta ?? 0;
  const paperSetter = reportRow?.paperSetter ?? 0;
  const grandTotal = reportRow?.grossAmount ?? remunerationUg + remunerationPg + da + ta + paperSetter;

  return {
    billDate: new Date().toLocaleDateString('en-GB').split('/').join('-'),
    profile: {
      evaluatorCode: clean(p.EvaluatorCode) || reportRow?.evlCode || code,
      name: clean(p.Name) || reportRow?.examinerName,
      designation: clean(p.Designation),
      address: clean(p.Address),
      college: clean(p.College) || reportRow?.examinerCollege,
      subject: exactSubject(p.Subject) || reportRow?.subject,
      natureOfAppointment: reportRow?.natureOfAppointment || null,
      panNo: clean(p.PanNo),
      mobileNo: clean(p.MobileNo),
      bankName: clean(p.BankName),
      bankBranch: clean(p.BankBranch),
      bankAccNo: clean(p.BankAcNo) || reportRow?.bankAccNo,
      ifsc: clean(p.IFSC) || reportRow?.ifsc,
    },
    lots,
    ug: {
      lotCount: ugLots.length,
      rate: ugLots[0]?.rate ?? 20,
      copies: sumLots(ugLots, 'totalCopies'),
      returned: sumLots(ugLots, 'returnCopies'),
      net: sumLots(ugLots, 'netCopies'),
      amount: sumLots(ugLots, 'amount'),
      lots: ugLots,
    },
    pg: {
      lotCount: pgLots.length,
      rate: pgLots[0]?.rate ?? 25,
      copies: sumLots(pgLots, 'totalCopies'),
      returned: sumLots(pgLots, 'returnCopies'),
      net: sumLots(pgLots, 'netCopies'),
      amount: sumLots(pgLots, 'amount'),
      lots: pgLots,
    },
    summary: {
      remunerationUg,
      remunerationPg,
      da,
      ta,
      paperSetter,
      twf: reportRow?.twf || 0,
      tds: reportRow?.tds || 0,
      grossAmount: reportRow?.grossAmount || grandTotal,
      netAmount: reportRow?.netAmount || grandTotal,
      grandTotal,
    },
    totalAmount: grandTotal,
    status: reportRow?.status || 'P',
  };
};

module.exports = {
  getFilters,
  getReport,
  getBillDetails,
};
