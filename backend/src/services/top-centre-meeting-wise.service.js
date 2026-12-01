const { getPool, sql } = require('../config/db');

/**
 * Top Centres Meeting Wise — read-only wrapper for dbo.Proc_TopCentreMeetingWise.
 * Portal: /Admin/TopCentreMeetingWise (no changes there).
 */

const formatDate = (value) => {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
};

const display = (value) => {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s && s.toUpperCase() !== 'NULL' ? s : null;
};

const getFilters = async () => {
  const pool = await getPool();

  const [datesResult, typesResult] = await Promise.all([
    pool.request().query(`
      SELECT DISTINCT CONVERT(varchar(10), examDate, 23) AS examDate
      FROM (
        SELECT CAST(ExamDate AS date) AS examDate FROM dbo.Ug1 WITH (NOLOCK) WHERE ExamDate IS NOT NULL
        UNION
        SELECT CAST(ExamDate AS date) FROM dbo.PG1 WITH (NOLOCK) WHERE ExamDate IS NOT NULL
        UNION
        SELECT CAST(ExamDate AS date) FROM dbo.UG3 WITH (NOLOCK) WHERE ExamDate IS NOT NULL
        UNION
        SELECT CAST(ExamDate AS date) FROM dbo.UG5 WITH (NOLOCK) WHERE ExamDate IS NOT NULL
        UNION
        SELECT CAST(ExamDate AS date) FROM dbo.Pg5 WITH (NOLOCK) WHERE ExamDate IS NOT NULL
      ) d
      ORDER BY examDate DESC
    `),
    pool.request().query(`
      SELECT CollegeType AS collegeType, COUNT(*) AS collegeCount
      FROM dbo.M_College WITH (NOLOCK)
      WHERE ISNULL(CollegeType, '') <> ''
      GROUP BY CollegeType
      ORDER BY COUNT(*) DESC, CollegeType
    `),
  ]);

  // Newest exam date first (DESC) for the filter dropdown.
  const dates = [
    ...new Set((datesResult.recordset || []).map((r) => formatDate(r.examDate)).filter(Boolean)),
  ].sort((a, b) => b.localeCompare(a));

  const collegeTypes = (typesResult.recordset || []).map((r) => ({
    collegeType: display(r.collegeType),
    collegeCount: Number(r.collegeCount) || 0,
  })).filter((r) => r.collegeType);

  return {
    dates,
    collegeTypes,
    defaultCollegeType: collegeTypes.find((t) => t.collegeType === 'SELF FINANCE')?.collegeType
      || collegeTypes[0]?.collegeType
      || 'SELF FINANCE',
    defaultTop: 10,
    defaultSessionId: 4,
  };
};

const getReport = async (filters = {}) => {
  const examDateRaw = String(filters.examDate || '').trim();
  const examDate = formatDate(examDateRaw);
  if (!examDate) {
    const err = new Error('Exam date is required (YYYY-MM-DD)');
    err.status = 400;
    throw err;
  }

  let collegeType = String(filters.collegeType ?? 'SELF FINANCE').trim();
  if (!collegeType || collegeType.toLowerCase() === 'all') collegeType = null;

  let top = Number(filters.top);
  if (!Number.isFinite(top) || top <= 0) top = 10;
  if (top > 200) top = 200;

  let sessionId = Number(filters.sessionId);
  if (!Number.isFinite(sessionId) || sessionId <= 0) sessionId = 4;

  const pool = await getPool();
  const result = await pool
    .request()
    .input('ExamDate', sql.Date, examDate)
    .input('CollegeType', sql.NVarChar(100), collegeType)
    .input('Top', sql.Int, top)
    .input('SessionId', sql.Int, sessionId)
    .execute('dbo.Proc_TopCentreMeetingWise');

  const raw = result.recordset || [];

  // Rank centres by MaxMeetingCount (same order as SP ORDER BY).
  const centerOrder = [];
  const centerMeta = new Map();
  for (const r of raw) {
    const code = display(r.CenterCode) || '';
    if (!code) continue;
    if (!centerMeta.has(code)) {
      centerOrder.push(code);
      centerMeta.set(code, {
        centerCode: code,
        centerName: display(r.CenterName),
        collegeType: display(r.CollegeType),
        district: display(r.District),
        maxMeetingCount: Number(r.MaxMeetingCount) || 0,
        meetings: [],
        totalStudents: 0,
      });
    }
    const centre = centerMeta.get(code);
    const studentCount = Number(r.StudentCount) || 0;
    centre.meetings.push({
      meeting: display(r.Meeting),
      studentCount,
      isPeak: studentCount === centre.maxMeetingCount && studentCount > 0,
    });
    centre.totalStudents += studentCount;
  }

  const centres = centerOrder.map((code, idx) => {
    const c = centerMeta.get(code);
    return {
      rank: idx + 1,
      centerCode: c.centerCode,
      centerName: c.centerName,
      collegeType: c.collegeType,
      district: c.district,
      maxMeetingCount: c.maxMeetingCount,
      totalStudents: c.totalStudents,
      meetings: c.meetings,
    };
  });

  const rows = [];
  for (const c of centres) {
    c.meetings.forEach((m, mi) => {
      rows.push({
        rank: c.rank,
        centerCode: c.centerCode,
        centerName: c.centerName,
        collegeType: c.collegeType,
        district: c.district,
        meeting: m.meeting,
        studentCount: m.studentCount,
        maxMeetingCount: c.maxMeetingCount,
        isPeak: m.isPeak,
        isFirstMeeting: mi === 0,
        meetingRowSpan: mi === 0 ? c.meetings.length : 0,
      });
    });
  }

  const summary = {
    centres: centres.length,
    totalStudents: centres.reduce((n, c) => n + c.totalStudents, 0),
    highestMeetingCount: centres.reduce((n, c) => Math.max(n, c.maxMeetingCount), 0),
  };

  return {
    examDate,
    collegeType: collegeType || 'ALL',
    top,
    sessionId,
    summary,
    centres,
    rows,
  };
};

module.exports = { getFilters, getReport };
