const { getPool, sql } = require('../config/db');

/**
 * Examiner Remuneration Report — read-only.
 * Same data as https://vbspuresult.org.in/Admin/ExaminerRenumerationReport
 * via dbo.GetExaminerRenumerationReport (+ optional year filter).
 * No INSERT/UPDATE/CREATE against the portal DB.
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

const mapRow = (r) => {
  const copiesUg = num(r.TotalCopiesUG);
  const copiesPg = num(r.TotalCopiesPG);
  const remUg = num(r.RenumerationUG);
  const remPg = num(r.RenumerationPG);
  const da = num(r.DA);
  const ta = num(r.TravelingAllowance);
  const paperSetter = num(r.PaperSetter);
  return {
    evlCode: clean(r.EVL_Code),
    examinerName: clean(r.tname),
    examinerCollege: clean(r.ExaminerCollege),
    natureOfAppointment: clean(r.NatureCollege),
    subject: clean(r.Subject),
    bankAccNo: clean(r.BankAcno),
    ifsc: clean(r.IFSC),
    totalCopiesUg: copiesUg,
    totalCopiesPg: copiesPg,
    returnCopies: num(r.ReturnCopies),
    remunerationUg: remUg,
    remunerationPg: remPg,
    da,
    ta,
    paperSetter,
    grandTotal: remUg + remPg + da + ta + paperSetter,
  };
};

const getFilters = async () => {
  const pool = await getPool();
  const [subjects, natures] = await Promise.all([
    pool.request().query(`
      SELECT DISTINCT LTRIM(RTRIM(Subject)) AS subject
      FROM dbo.PU_Evaluators_Final WITH (NOLOCK)
      WHERE NULLIF(LTRIM(RTRIM(Subject)), '') IS NOT NULL
        AND LTRIM(RTRIM(Subject)) <> '-'
      ORDER BY subject
    `),
    pool.request().query(`
      SELECT DISTINCT LTRIM(RTRIM(NatureCollege)) AS nature
      FROM dbo.PU_Evaluators_Final WITH (NOLOCK)
      WHERE NULLIF(LTRIM(RTRIM(NatureCollege)), '') IS NOT NULL
        AND LEN(LTRIM(RTRIM(NatureCollege))) <= 80
      ORDER BY nature
    `),
  ]);

  return {
    subjects: subjects.recordset.map((r) => r.subject).filter(Boolean),
    natures: natures.recordset.map((r) => r.nature).filter(Boolean),
  };
};

const getReport = async (filters = {}) => {
  const examinerCode = String(filters.examinerCode || filters.evlCode || '').trim();
  const subject = String(filters.subject || '').trim();
  const nature = String(filters.nature || filters.natureOfAppointment || '').trim();

  const pool = await getPool();
  const result = await pool
    .request()
    .input('ExaminerCode', sql.VarChar(20), examinerCode || null)
    .input('SubjectId', sql.VarChar(600), subject || null)
    .input('NatureCollege', sql.VarChar(300), nature || null)
    .execute('GetExaminerRenumerationReport');

  const rows = (result.recordset || []).map(mapRow);
  return {
    totalRecord: rows.length,
    filters: { examinerCode, subject, nature },
    rows,
  };
};

const getBillDetails = async (examinerCode) => {
  const code = String(examinerCode || '').trim();
  if (!code) {
    const err = new Error('Examiner code required');
    err.status = 400;
    throw err;
  }

  const pool = await getPool();
  const [profileResult, lotsResult, report] = await Promise.all([
    pool.request().input('ExaminerCode', sql.VarChar(20), code).execute('Proc_ExaminerBillProfile'),
    pool.request().input('ExaminerCode', sql.VarChar(20), code).execute('Proc_ExaminerBillDetails'),
    getReport({ examinerCode: code }),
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

  const remunerationUg = reportRow?.remunerationUg ?? sumLots(ugLots, 'amount');
  const remunerationPg = reportRow?.remunerationPg ?? sumLots(pgLots, 'amount');
  const da = reportRow?.da ?? 0;
  const ta = reportRow?.ta ?? 0;
  const paperSetter = reportRow?.paperSetter ?? 0;
  const grandTotal = remunerationUg + remunerationPg + da + ta + paperSetter;

  return {
    billDate: new Date().toLocaleDateString('en-GB').split('/').join('-'),
    profile: {
      evaluatorCode: clean(p.EvaluatorCode) || reportRow?.evlCode || code,
      name: clean(p.Name) || reportRow?.examinerName,
      designation: clean(p.Designation),
      address: clean(p.Address),
      college: clean(p.College) || reportRow?.examinerCollege,
      subject: clean(p.Subject) || reportRow?.subject,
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
      grandTotal,
    },
    totalAmount: grandTotal,
  };
};

module.exports = {
  getFilters,
  getReport,
  getBillDetails,
};
