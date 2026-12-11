const { getPool2ForDatabase } = require('../config/db');
const { DISTRICT_FILTER } = require('./scope');

/*
 * VC drill-down headline figures, read from the selected year's session database
 * (PU_2026 / PU_2027). Read-only SELECT of aggregates.
 */

const YEARS = ['2026', '2027'];
const STATUS_TTL_MS = 60 * 1000;

const resolveYear = (raw) => {
  const y = String(raw || '').trim();
  return YEARS.includes(y) ? y : YEARS[YEARS.length - 1];
};

const toTitle = (s) => String(s || '').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** PU_2026's ExamAttendance has no ApprovedBy / DeclinedBy columns; verification is then 0. */
const buildQuery = (hasVerification) => {
  const verified = hasVerification
    ? 'ISNULL(SUM(CASE WHEN ISNULL(ApprovedBy, 0) <> 0 THEN 1 ELSE 0 END), 0)'
    : '0';
  const declined = hasVerification
    ? 'ISNULL(SUM(CASE WHEN ISNULL(ApprovedBy, 0) = 0 AND ISNULL(DeclinedBy, 0) <> 0 THEN 1 ELSE 0 END), 0)'
    : '0';
  return `
SELECT
  (SELECT COUNT(*) FROM dbo.Student_Data WITH (NOLOCK)) AS totalStudents,
  (SELECT COUNT(*) FROM dbo.M_College WITH (NOLOCK) WHERE ${DISTRICT_FILTER}) AS affiliatedColleges,
  (SELECT COUNT(DISTINCT District) FROM dbo.M_College WITH (NOLOCK) WHERE ${DISTRICT_FILTER}) AS collegeDistricts;

SELECT UPPER(LTRIM(RTRIM(District))) AS district, COUNT(*) AS colleges
FROM dbo.M_College WITH (NOLOCK)
WHERE ${DISTRICT_FILTER}
GROUP BY UPPER(LTRIM(RTRIM(District)))
ORDER BY colleges DESC;

DECLARE @SessionId int = (SELECT MAX(Sessionid) FROM dbo.ExamAttendance WITH (NOLOCK));
SELECT
  COUNT(*) AS totalAttendance,
  ISNULL(SUM(CASE WHEN ISNULL(Present, 0) = 1 THEN 1 ELSE 0 END), 0) AS totalPresent,
  ISNULL(SUM(CASE WHEN ISNULL(Present, 0) = 1 THEN 0 ELSE 1 END), 0) AS totalAbsent,
  ${verified} AS totalVerified,
  ${declined} AS totalDeclined
FROM dbo.ExamAttendance WITH (NOLOCK)
WHERE Sessionid = @SessionId;
`;
};

const cache = new Map();

const getVcSummary = async ({ year } = {}) => {
  const y = resolveYear(year);
  const hit = cache.get(y);
  if (hit && Date.now() - hit.at < STATUS_TTL_MS) return hit.data;

  const database = `PU_${y}`;
  const pool = await getPool2ForDatabase(database);
  const cols = await pool.request().query(`
    SELECT CASE WHEN COL_LENGTH('dbo.ExamAttendance', 'ApprovedBy') IS NOT NULL
                 AND COL_LENGTH('dbo.ExamAttendance', 'DeclinedBy') IS NOT NULL THEN 1 ELSE 0 END AS hasVerification`);
  const hasVerification = Number(cols.recordset?.[0]?.hasVerification) === 1;
  const { recordsets } = await pool.request().query(buildQuery(hasVerification));
  const [[totals], districts, [attendance]] = recordsets;

  const data = {
    year: y,
    database,
    stats: {
      totalStudents: Number(totals?.totalStudents) || 0,
      affiliatedColleges: Number(totals?.affiliatedColleges) || 0,
      collegeDistricts: Number(totals?.collegeDistricts) || 0,
    },
    collegesByDistrict: districts.map((r) => ({ name: toTitle(r.district), colleges: Number(r.colleges) || 0 })),
    attendance: {
      totalAttendance: Number(attendance?.totalAttendance) || 0,
      totalPresent: Number(attendance?.totalPresent) || 0,
      totalAbsent: Number(attendance?.totalAbsent) || 0,
      totalVerified: Number(attendance?.totalVerified) || 0,
      totalDeclined: Number(attendance?.totalDeclined) || 0,
    },
  };
  cache.set(y, { at: Date.now(), data });
  return data;
};

module.exports = { getVcSummary };
