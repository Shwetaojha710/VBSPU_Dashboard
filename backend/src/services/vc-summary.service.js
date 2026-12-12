const { getPool, getPool2ForDatabase } = require('../config/db');
const { DISTRICT_FILTER } = require('./scope');

/*
 * VC drill-down headline figures.
 * Colleges / students: selected year's session database (PU_2026 / PU_2027).
 * Exam attendance + verification: portal database for the current year (same source as
 * https://vbspuresult.org.in/Admin/VerifiedAttendanceSummary); older years use PU_<year>.
 */

const YEARS = ['2026', '2027'];
const CURRENT_YEAR = '2027';
const STATUS_TTL_MS = 60 * 1000;

const resolveYear = (raw) => {
  const y = String(raw || '').trim();
  return YEARS.includes(y) ? y : YEARS[YEARS.length - 1];
};

const toTitle = (s) => String(s || '').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

/** College / student KPIs from the session database. */
const buildCollegeQuery = () => `
SELECT
  (SELECT COUNT(*) FROM dbo.Student_Data WITH (NOLOCK)) AS totalStudents,
  (SELECT COUNT(*) FROM dbo.M_College WITH (NOLOCK) WHERE ${DISTRICT_FILTER}) AS affiliatedColleges,
  (SELECT COUNT(DISTINCT District) FROM dbo.M_College WITH (NOLOCK) WHERE ${DISTRICT_FILTER}) AS collegeDistricts;

SELECT UPPER(LTRIM(RTRIM(District))) AS district, COUNT(*) AS colleges
FROM dbo.M_College WITH (NOLOCK)
WHERE ${DISTRICT_FILTER}
GROUP BY UPPER(LTRIM(RTRIM(District)))
ORDER BY colleges DESC;
`;

/** Attendance aggregates — same rules as portal Proc_VerifiedAttendanceSummary (unfiltered). */
const buildAttendanceQuery = (hasVerification) => {
  const verified = hasVerification
    ? 'ISNULL(SUM(CASE WHEN ISNULL(ApprovedBy, 0) <> 0 THEN 1 ELSE 0 END), 0)'
    : '0';
  const declined = hasVerification
    ? 'ISNULL(SUM(CASE WHEN ISNULL(DeclinedBy, 0) <> 0 THEN 1 ELSE 0 END), 0)'
    : '0';
  return `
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

const emptyAttendance = () => ({
  totalAttendance: 0,
  totalPresent: 0,
  totalAbsent: 0,
  totalVerified: 0,
  totalDeclined: 0,
});

const loadAttendance = async (year) => {
  // Current year → portal DB (PracticalEvaluation), matching VerifiedAttendanceSummary.
  if (year === CURRENT_YEAR) {
    const pool = await getPool();
    const { recordset } = await pool.request().query(buildAttendanceQuery(true));
    const row = recordset?.[0] || {};
    return {
      totalAttendance: Number(row.totalAttendance) || 0,
      totalPresent: Number(row.totalPresent) || 0,
      totalAbsent: Number(row.totalAbsent) || 0,
      totalVerified: Number(row.totalVerified) || 0,
      totalDeclined: Number(row.totalDeclined) || 0,
    };
  }

  const pool = await getPool2ForDatabase(`PU_${year}`);
  const cols = await pool.request().query(`
    SELECT CASE WHEN COL_LENGTH('dbo.ExamAttendance', 'ApprovedBy') IS NOT NULL
                 AND COL_LENGTH('dbo.ExamAttendance', 'DeclinedBy') IS NOT NULL THEN 1 ELSE 0 END AS hasVerification,
           (SELECT COUNT(*) FROM dbo.ExamAttendance WITH (NOLOCK)) AS n`);
  const hasVerification = Number(cols.recordset?.[0]?.hasVerification) === 1;
  if (!Number(cols.recordset?.[0]?.n)) return emptyAttendance();
  const { recordset } = await pool.request().query(buildAttendanceQuery(hasVerification));
  const row = recordset?.[0] || {};
  return {
    totalAttendance: Number(row.totalAttendance) || 0,
    totalPresent: Number(row.totalPresent) || 0,
    totalAbsent: Number(row.totalAbsent) || 0,
    totalVerified: Number(row.totalVerified) || 0,
    totalDeclined: Number(row.totalDeclined) || 0,
  };
};

const cache = new Map();

const getVcSummary = async ({ year } = {}) => {
  const y = resolveYear(year);
  const hit = cache.get(y);
  if (hit && Date.now() - hit.at < STATUS_TTL_MS) return hit.data;

  const database = `PU_${y}`;
  const pool = await getPool2ForDatabase(database);
  const { recordsets } = await pool.request().query(buildCollegeQuery());
  const [[totals], districts] = recordsets;
  const attendance = await loadAttendance(y);

  const data = {
    year: y,
    database,
    stats: {
      totalStudents: Number(totals?.totalStudents) || 0,
      affiliatedColleges: Number(totals?.affiliatedColleges) || 0,
      collegeDistricts: Number(totals?.collegeDistricts) || 0,
    },
    collegesByDistrict: districts.map((r) => ({ name: toTitle(r.district), colleges: Number(r.colleges) || 0 })),
    attendance,
  };
  cache.set(y, { at: Date.now(), data });
  return data;
};

/** M_College.CollegeType holds Govt / Aided / Private; Aided colleges are the semi-government ones. */
const COLLEGE_TYPES = [
  { key: 'govt', label: 'Government', match: 'GOVT' },
  { key: 'aided', label: 'Semi-Govt (Aided)', match: 'AIDED' },
  { key: 'private', label: 'Private', match: 'PRIVATE' },
  { key: 'other', label: 'Type not set', match: null },
];

const typeOf = (raw) => {
  const t = String(raw || '').trim().toUpperCase();
  return COLLEGE_TYPES.find((c) => c.match === t) || COLLEGE_TYPES[COLLEGE_TYPES.length - 1];
};

const COLLEGE_TTL_MS = 5 * 60 * 1000;
const collegeCache = new Map();

const getVcColleges = async ({ year } = {}) => {
  const y = resolveYear(year);
  const hit = collegeCache.get(y);
  if (hit && Date.now() - hit.at < COLLEGE_TTL_MS) return hit.data;

  const database = `PU_${y}`;
  const pool = await getPool2ForDatabase(database);
  const { recordset } = await pool.request().query(`
SELECT LTRIM(RTRIM(CollegeCode)) AS code,
       LTRIM(RTRIM(CollegeName)) AS name,
       UPPER(LTRIM(RTRIM(District))) AS district,
       CollegeType AS type
FROM dbo.M_College WITH (NOLOCK)
WHERE ${DISTRICT_FILTER}
ORDER BY CollegeName;`);

  const districtNames = [...new Set(recordset.map((r) => toTitle(r.district)))].sort();
  const types = COLLEGE_TYPES.map((t) => ({
    key: t.key,
    label: t.label,
    colleges: 0,
    byDistrict: Object.fromEntries(districtNames.map((d) => [d, 0])),
  }));
  const byKey = Object.fromEntries(types.map((t) => [t.key, t]));
  const colleges = recordset.map((r) => {
    const t = typeOf(r.type);
    const district = toTitle(r.district);
    byKey[t.key].colleges += 1;
    byKey[t.key].byDistrict[district] += 1;
    return { code: r.code, name: r.name, district, type: t.key };
  });

  const data = {
    year: y,
    database,
    total: colleges.length,
    districts: districtNames,
    types: types.filter((t) => t.key !== 'other' || t.colleges > 0),
    colleges,
  };
  collegeCache.set(y, { at: Date.now(), data });
  return data;
};

module.exports = { getVcSummary, getVcColleges };
