const { getPool, sql } = require('../config/db');

/**
 * Nodal Centre Wise Copy Count — read-only mirror of portal /Admin/ExamDateWise.
 *
 * Data comes from dbo.Proc_ExamDateWiseNodalCentre (@Action = 1), the same procedure the
 * portal uses. It only reads (UG1/UG3/UG5/PG1/PG5, PaperMaster, EVEN_SEM_PAPERS,
 * Student_Data, NodalCenterList) into #temp tables; nothing is inserted, updated or deleted.
 * Exam dates for the dropdown are a plain SELECT on the schedule tables.
 *
 * Procedure result 1: one row per (nodal centre, exam centre) — Copies, Colleges.
 * Procedure result 2: papers per (nodal centre, exam centre) — PaperCode, Subject, PaperName, Copies.
 * Centres missing from NodalCenterList come back with NodalCentreCode = '' ("Not mapped").
 */

const DEFAULT_SESSION_ID = 4;

const display = (value) => {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s && s.toUpperCase() !== 'NULL' ? s : null;
};

const num = (value) => Number(value) || 0;

const isIsoDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value);

const getFilters = async () => {
  const pool = await getPool();
  const result = await pool.request().query(`
    SELECT DISTINCT CONVERT(varchar(10), examDate, 23) AS examDate
    FROM (
      SELECT TRY_CONVERT(date, ExamDate) AS examDate FROM dbo.UG1 WITH (NOLOCK)
      UNION SELECT TRY_CONVERT(date, ExamDate) FROM dbo.UG3 WITH (NOLOCK)
      UNION SELECT TRY_CONVERT(date, ExamDate) FROM dbo.UG5 WITH (NOLOCK)
      UNION SELECT TRY_CONVERT(date, ExamDate) FROM dbo.PG1 WITH (NOLOCK)
      UNION SELECT TRY_CONVERT(date, ExamDate) FROM dbo.PG5 WITH (NOLOCK)
    ) d
    WHERE examDate IS NOT NULL
    ORDER BY examDate ASC
  `);

  const dates = (result.recordset || []).map((r) => r.examDate).filter(isIsoDate);
  return { dates, defaultSessionId: DEFAULT_SESSION_ID };
};

const paperKey = (p) => p.paperCode;

/** Adds a paper's copies into a list keyed by paper code (keeps first-seen order). */
const addPaper = (list, index, paper) => {
  const key = paperKey(paper);
  const existing = index.get(key);
  if (existing) {
    existing.copies += paper.copies;
    return;
  }
  const copy = { ...paper };
  index.set(key, copy);
  list.push(copy);
};

const getReport = async (filters = {}) => {
  const examDate = String(filters.examDate || '').trim();
  if (!isIsoDate(examDate)) {
    const err = new Error('Exam date is required (YYYY-MM-DD)');
    err.status = 400;
    throw err;
  }

  let sessionId = Number(filters.sessionId);
  if (!Number.isFinite(sessionId) || sessionId <= 0) sessionId = DEFAULT_SESSION_ID;

  const pool = await getPool();
  const result = await pool
    .request()
    .input('Action', sql.Int, 1)
    .input('ExamDate', sql.Date, examDate)
    .input('SessionId', sql.Int, sessionId)
    .execute('dbo.Proc_ExamDateWiseNodalCentre');

  const [centreRows = [], paperRows = []] = result.recordsets || [];

  // Papers per (nodal centre, exam centre).
  const papersByCentre = new Map();
  const distinctPapers = new Set();
  for (const r of paperRows) {
    const paperCode = display(r.PaperCode);
    if (!paperCode) continue;
    distinctPapers.add(paperCode);
    const key = `${display(r.NodalCentreCode) || ''}|${display(r.ExamCenterCode) || ''}`;
    if (!papersByCentre.has(key)) papersByCentre.set(key, []);
    papersByCentre.get(key).push({
      paperCode,
      subject: display(r.Subject),
      paperName: display(r.PaperName),
      copies: num(r.Copies),
    });
  }

  // Group centres under their nodal centre (procedure order is kept; '' = not mapped, last).
  const nodalOrder = [];
  const nodalMap = new Map();
  for (const r of centreRows) {
    const nodalCode = display(r.NodalCentreCode) || '';
    const centreCode = display(r.ExamCenterCode) || '';
    if (!nodalMap.has(nodalCode)) {
      nodalOrder.push(nodalCode);
      nodalMap.set(nodalCode, {
        nodalCentreCode: nodalCode,
        nodalCentre: nodalCode ? display(r.NodalCentre) : 'Not mapped in NodalCenterList',
        mapped: !!nodalCode,
        totalCopies: 0,
        totalCentres: 0,
        centres: [],
        papers: [],
        _paperIndex: new Map(),
      });
    }
    const nodal = nodalMap.get(nodalCode);
    const papers = papersByCentre.get(`${nodalCode}|${centreCode}`) || [];
    const copies = num(r.Copies);
    nodal.centres.push({
      examCenterCode: centreCode,
      examCentre: display(r.ExamCentre),
      copies,
      colleges: num(r.Colleges),
      papers,
    });
    nodal.totalCopies += copies;
    nodal.totalCentres += 1;
    for (const p of papers) addPaper(nodal.papers, nodal._paperIndex, p);
  }

  // UI hides "Not mapped in NodalCenterList" — summary + list use mapped only.
  const mappedOnly = nodalOrder
    .map((code) => {
      const { _paperIndex, ...n } = nodalMap.get(code);
      return n;
    })
    .filter((n) => n.mapped)
    .map((n, idx) => ({ sno: idx + 1, ...n }));

  const mappedPapers = new Set();
  for (const n of mappedOnly) {
    for (const p of n.papers) {
      if (p.paperCode) mappedPapers.add(p.paperCode);
    }
  }

  const summary = {
    nodalCentres: mappedOnly.length,
    totalCopies: mappedOnly.reduce((t, n) => t + n.totalCopies, 0),
    totalCentres: mappedOnly.reduce((t, n) => t + n.totalCentres, 0),
    papers: mappedPapers.size,
  };

  return { examDate, sessionId, summary, nodalCentres: mappedOnly };
};

module.exports = { getFilters, getReport };
