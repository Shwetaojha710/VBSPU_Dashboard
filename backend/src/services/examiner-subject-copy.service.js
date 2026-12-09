const { getPool3, sql } = require('../config/db');

/**
 * Examiner Subject wise Copy Count — read-only mirror of
 * /Admin/ExaminerSubjectCopyReport (PU_2027 dbo.Proc_ExaminerSubjectCopyReport).
 * SELECT-only; no inserts/updates.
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

const isIsoDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '').trim());

const parseDateOrNull = (value) => {
  const s = String(value || '').trim();
  if (!s || !isIsoDate(s)) return null;
  return s;
};

const getFilters = async () => {
  const pool = await getPool3();
  const result = await pool
    .request()
    .input('Action', sql.Int, 2)
    .input('ExaminerCode', sql.VarChar(50), null)
    .input('Subject', sql.VarChar(200), null)
    .input('FromDate', sql.Date, null)
    .input('ToDate', sql.Date, null)
    .execute('dbo.Proc_ExaminerSubjectCopyReport');

  const subjects = (result.recordset || [])
    .map((r) => clean(r.Value) || clean(r.Text) || clean(r.SUBJECT) || clean(r.Subject))
    .filter(Boolean);

  return { subjects, database: 'PU_2027' };
};

const getReport = async (filters = {}) => {
  const examinerCode = clean(filters.examinerCode || filters.evlCode);
  const subject = clean(filters.subject);
  const fromDate = parseDateOrNull(filters.fromDate || filters.allotDateFrom);
  const toDate = parseDateOrNull(filters.toDate || filters.allotDateTo);

  const pool = await getPool3();
  const result = await pool
    .request()
    .input('Action', sql.Int, 1)
    .input('ExaminerCode', sql.VarChar(50), examinerCode)
    .input('Subject', sql.VarChar(200), subject)
    .input('FromDate', sql.Date, fromDate)
    .input('ToDate', sql.Date, toDate)
    .execute('dbo.Proc_ExaminerSubjectCopyReport');

  const rows = (result.recordset || []).map((r, idx) => ({
    sno: idx + 1,
    examinerCode: clean(r.EXAMINER_CODE),
    examinerName: clean(r.EXAMINER_NAME),
    subjectName: clean(r.SUBJECT_NAME),
    lotCount: num(r.LOT_COUNT),
    subjectCopyCount: num(r.COPY_COUNT),
    receivedCopies: num(r.RECEIVED_COPIES),
    subjectCount: num(r.SUBJECT_COUNT),
    totalCopyCount: num(r.TOTAL_COPY_COUNT),
  }));

  const examinerSet = new Set();
  const subjectSet = new Set();
  let totalCopies = 0;
  let totalLots = 0;
  for (const r of rows) {
    if (r.examinerCode) examinerSet.add(r.examinerCode.toUpperCase());
    if (r.subjectName) subjectSet.add(r.subjectName);
    totalCopies += r.subjectCopyCount;
    totalLots += r.lotCount;
  }

  return {
    filters: {
      examinerCode,
      subject,
      fromDate,
      toDate,
      database: 'PU_2027',
    },
    summary: {
      examiners: examinerSet.size,
      subjects: subjectSet.size,
      totalCopies,
      totalLots,
      rows: rows.length,
    },
    rows,
  };
};

module.exports = { getFilters, getReport };
