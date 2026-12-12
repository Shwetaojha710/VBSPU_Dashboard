const { getPool, getPool2ForDatabase, sql } = require('../config/db');

/**
 * Attendance Verification Summary — year-scoped to PU_<year>.
 * Mirrors portal SPs (Proc_VerifiedAttendanceSummary / UserWise / List) as read-only SQL,
 * because those procedures exist only on the main PracticalEvaluation database.
 */

const YEARS = ['2026', '2027'];
const CURRENT_YEAR = '2027';

const resolveYear = (raw) => {
  const y = String(raw || '').trim();
  return YEARS.includes(y) ? y : CURRENT_YEAR;
};

const formatDate = (value) => {
  if (!value) return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
};

const formatDateTime = (value) => {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.toISOString().replace('T', ' ').slice(0, 19);
};

const display = (value) => {
  if (value == null) return null;
  const s = String(value).trim();
  return s && s.toUpperCase() !== 'NULL' ? s : null;
};

const normalizeDate = (raw) => {
  const s = String(raw || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

const normalizeCourseType = (raw) => {
  const n = Number(raw);
  if (n === 1 || n === 2) return n;
  return null;
};

const normalizeStatus = (raw) => {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'V' || s === 'D' || s === 'P') return s;
  return null;
};

const resolvePage = (raw) => {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
};

const PAGE_SIZE_ALL = 5000;

const resolvePageSize = (raw) => {
  const key = String(raw ?? '').trim().toLowerCase();
  if (key === 'all') return PAGE_SIZE_ALL;
  const n = Number(raw);
  if ([25, 40, 50, 100, 500, 1000, 2000, PAGE_SIZE_ALL].includes(n)) return n;
  return 40;
};

const emptySummary = () => ({
  totalAttendance: 0,
  totalPresent: 0,
  totalAbsent: 0,
  totalVerified: 0,
  totalDeclined: 0,
  totalColleges: 0,
  totalCentres: 0,
  totalPapers: 0,
});

const courseTypes = [
  { value: 0, label: 'All' },
  { value: 1, label: 'Under Graduate (U.G)' },
  { value: 2, label: 'Post Graduate (P.G)' },
];

const statuses = [
  { value: '', label: 'All' },
  { value: 'V', label: 'Verified' },
  { value: 'D', label: 'Declined' },
  { value: 'P', label: 'Not Verified' },
];

/** Detect schema differences between PU_2027 (full) and PU_2026 (no verification cols). */
const inspectSchema = async (pool) => {
  const result = await pool.request().query(`
    SELECT
      CASE WHEN OBJECT_ID('dbo.ExamAttendance') IS NOT NULL THEN 1 ELSE 0 END AS hasAttendance,
      CASE WHEN COL_LENGTH('dbo.ExamAttendance', 'ApprovedBy') IS NOT NULL
            AND COL_LENGTH('dbo.ExamAttendance', 'DeclinedBy') IS NOT NULL THEN 1 ELSE 0 END AS hasVerification,
      CASE WHEN COL_LENGTH('dbo.ExamAttendance', 'ExamDate') IS NOT NULL THEN 1 ELSE 0 END AS hasExamDate,
      CASE WHEN OBJECT_ID('dbo.User_Login') IS NOT NULL THEN 1 ELSE 0 END AS hasUserLogin,
      CASE WHEN OBJECT_ID('dbo.PaperMasterOnline') IS NOT NULL THEN 1 ELSE 0 END AS hasPaperOnline,
      (SELECT COUNT(*) FROM dbo.ExamAttendance WITH (NOLOCK)) AS attendanceRows
  `);
  const row = result.recordset?.[0] || {};
  return {
    hasAttendance: Number(row.hasAttendance) === 1,
    hasVerification: Number(row.hasVerification) === 1,
    hasExamDate: Number(row.hasExamDate) === 1,
    hasUserLogin: Number(row.hasUserLogin) === 1,
    hasPaperOnline: Number(row.hasPaperOnline) === 1,
    attendanceRows: Number(row.attendanceRows) || 0,
  };
};

const resolveSessionId = async (pool) => {
  const result = await pool.request().query(`
    SELECT ISNULL(MAX(Sessionid), 0) AS sessionId
    FROM dbo.ExamAttendance WITH (NOLOCK)
  `);
  return Number(result.recordset?.[0]?.sessionId) || 0;
};

const poolForYear = async (year) => {
  const y = resolveYear(year);
  const database = `PU_${y}`;
  const pool = await getPool2ForDatabase(database);
  const schema = await inspectSchema(pool);
  const available = schema.hasAttendance && schema.attendanceRows > 0;
  return { year: y, database, pool, schema, available };
};

const examDateExpr = (schema) =>
  schema.hasExamDate ? 'COALESCE(EA.ExamDate, EA.CreatedAt)' : 'EA.CreatedAt';

const getFilters = async ({ year } = {}) => {
  const { year: y, database, pool, schema, available } = await poolForYear(year);
  if (!available) {
    return {
      year: y,
      database,
      available: false,
      sessionId: 0,
      examDates: [],
      verifiedDates: [],
      defaultExamDate: null,
      courseTypes,
      statuses,
    };
  }

  const sessionId = await resolveSessionId(pool);
  const dateCol = examDateExpr(schema);

  const examDates = await pool.request().input('sessionId', sql.Int, sessionId).query(`
    SELECT DISTINCT CONVERT(varchar(10), CAST(${dateCol} AS date), 23) AS examDate
    FROM dbo.ExamAttendance EA WITH (NOLOCK)
    WHERE EA.Sessionid = @sessionId
      AND ${dateCol} IS NOT NULL
    ORDER BY examDate DESC
  `);

  let verified = [];
  if (schema.hasVerification) {
    const verifiedDates = await pool.request().input('sessionId', sql.Int, sessionId).query(`
      SELECT DISTINCT CONVERT(varchar(10), CAST(ApprovedDate AS date), 23) AS verifiedDate
      FROM dbo.ExamAttendance WITH (NOLOCK)
      WHERE Sessionid = @sessionId
        AND ISNULL(ApprovedBy, 0) <> 0
        AND ApprovedDate IS NOT NULL
      ORDER BY verifiedDate DESC
    `);
    verified = (verifiedDates.recordset || []).map((r) => formatDate(r.verifiedDate)).filter(Boolean);
  }

  const dates = (examDates.recordset || []).map((r) => formatDate(r.examDate)).filter(Boolean);

  return {
    year: y,
    database,
    available: true,
    sessionId,
    examDates: dates,
    verifiedDates: verified,
    defaultExamDate: null,
    courseTypes,
    statuses,
  };
};

const getSummary = async (pool, sessionId, schema, filters = {}) => {
  if (!sessionId) return emptySummary();

  const examDate = normalizeDate(filters.examDate);
  const verifiedDate = schema.hasVerification ? normalizeDate(filters.verifiedDate) : null;
  const courseTypeId = normalizeCourseType(filters.courseTypeId);
  const dateCol = examDateExpr(schema);

  const verifiedExpr = schema.hasVerification
    ? 'ISNULL(SUM(CASE WHEN ISNULL(EA.ApprovedBy, 0) <> 0 THEN 1 ELSE 0 END), 0)'
    : '0';
  const declinedExpr = schema.hasVerification
    ? 'ISNULL(SUM(CASE WHEN ISNULL(EA.DeclinedBy, 0) <> 0 THEN 1 ELSE 0 END), 0)'
    : '0';
  const verifiedFilter = schema.hasVerification
    ? 'AND (@VerifiedDate IS NULL OR (ISNULL(EA.ApprovedBy, 0) <> 0 AND CAST(EA.ApprovedDate AS DATE) = CONVERT(DATE, @VerifiedDate, 23)))'
    : '';

  const result = await pool
    .request()
    .input('SessionId', sql.Int, sessionId)
    .input('ExamDate', sql.VarChar(20), examDate)
    .input('CourseTypeId', sql.Int, courseTypeId)
    .input('VerifiedDate', sql.VarChar(20), verifiedDate)
    .query(`
      SELECT
        COUNT(*) AS TotalAttendance,
        ISNULL(SUM(CASE WHEN EA.Present = 1 THEN 1 ELSE 0 END), 0) AS TotalPresent,
        ISNULL(SUM(CASE WHEN ISNULL(EA.Present, 0) = 0 THEN 1 ELSE 0 END), 0) AS TotalAbsent,
        ${verifiedExpr} AS TotalVerified,
        ${declinedExpr} AS TotalDeclined,
        COUNT(DISTINCT S.CollegeCode) AS TotalColleges,
        COUNT(DISTINCT S.CenterCode) AS TotalCentres,
        COUNT(DISTINCT EA.Paperid) AS TotalPapers
      FROM dbo.ExamAttendance EA WITH (NOLOCK)
      INNER JOIN dbo.Student_Data S WITH (NOLOCK) ON S.StudentId = EA.Studentid
      WHERE EA.Sessionid = @SessionId
        AND (@ExamDate IS NULL OR CAST(${dateCol} AS DATE) = CONVERT(DATE, @ExamDate, 23))
        AND (@CourseTypeId IS NULL OR EA.CourseTypeId = @CourseTypeId)
        ${verifiedFilter}
    `);

  const row = result.recordset?.[0] || {};
  return {
    totalAttendance: Number(row.TotalAttendance) || 0,
    totalPresent: Number(row.TotalPresent) || 0,
    totalAbsent: Number(row.TotalAbsent) || 0,
    totalVerified: Number(row.TotalVerified) || 0,
    totalDeclined: Number(row.TotalDeclined) || 0,
    totalColleges: Number(row.TotalColleges) || 0,
    totalCentres: Number(row.TotalCentres) || 0,
    totalPapers: Number(row.TotalPapers) || 0,
  };
};

const getUserWise = async (pool, sessionId, schema, filters = {}) => {
  if (!sessionId || !schema.hasVerification) return [];

  const examDate = normalizeDate(filters.examDate);
  const verifiedDate = normalizeDate(filters.verifiedDate);
  const courseTypeId = normalizeCourseType(filters.courseTypeId);
  const dateCol = examDateExpr(schema);
  const userJoin = schema.hasUserLogin
    ? 'LEFT JOIN dbo.User_Login U WITH (NOLOCK) ON U.PK_UserID = X.UserId'
    : '';
  const userName = schema.hasUserLogin
    ? `ISNULL(U.Name, 'User ' + CAST(X.UserId AS VARCHAR(20)))`
    : `'User ' + CAST(X.UserId AS VARCHAR(20))`;

  const result = await pool
    .request()
    .input('SessionId', sql.Int, sessionId)
    .input('ExamDate', sql.VarChar(20), examDate)
    .input('CourseTypeId', sql.Int, courseTypeId)
    .input('VerifiedDate', sql.VarChar(20), verifiedDate)
    .query(`
      ;WITH X AS (
        SELECT
          CASE WHEN ISNULL(EA.ApprovedBy, 0) <> 0 THEN EA.ApprovedBy ELSE EA.DeclinedBy END AS UserId,
          CASE WHEN ISNULL(EA.ApprovedBy, 0) <> 0 THEN 1 ELSE 0 END AS IsVerified,
          CASE WHEN ISNULL(EA.ApprovedBy, 0) = 0 AND ISNULL(EA.DeclinedBy, 0) <> 0 THEN 1 ELSE 0 END AS IsDeclined,
          CASE WHEN ISNULL(EA.ApprovedBy, 0) <> 0 THEN EA.ApprovedDate ELSE EA.DeclinedDate END AS ActionDate,
          EA.Present
        FROM dbo.ExamAttendance EA WITH (NOLOCK)
        WHERE EA.Sessionid = @SessionId
          AND (ISNULL(EA.ApprovedBy, 0) <> 0 OR ISNULL(EA.DeclinedBy, 0) <> 0)
          AND (@ExamDate IS NULL OR CAST(${dateCol} AS DATE) = CONVERT(DATE, @ExamDate, 23))
          AND (@CourseTypeId IS NULL OR EA.CourseTypeId = @CourseTypeId)
          AND (@VerifiedDate IS NULL OR (ISNULL(EA.ApprovedBy, 0) <> 0 AND CAST(EA.ApprovedDate AS DATE) = CONVERT(DATE, @VerifiedDate, 23)))
      )
      SELECT
        X.UserId,
        ${userName} AS UserName,
        SUM(X.IsVerified) AS Verified,
        SUM(X.IsDeclined) AS Declined,
        COUNT(*) AS Total,
        SUM(CASE WHEN X.Present = 1 THEN 1 ELSE 0 END) AS Present,
        MAX(X.ActionDate) AS LastActionDate
      FROM X
      ${userJoin}
      GROUP BY X.UserId${schema.hasUserLogin ? ', U.Name' : ''}
      ORDER BY Total DESC
    `);

  return (result.recordset || []).map((r, index) => ({
    sNo: index + 1,
    userId: r.UserId ?? null,
    userName: display(r.UserName),
    verified: Number(r.Verified) || 0,
    declined: Number(r.Declined) || 0,
    total: Number(r.Total) || 0,
    present: Number(r.Present) || 0,
    lastActionDate: r.LastActionDate ? formatDateTime(r.LastActionDate) : null,
  }));
};

/** Paginated student rows — same filters as Proc_VerifiedAttendanceList. */
const getStudentRowsPaged = async (pool, sessionId, schema, filters = {}) => {
  const examDate = normalizeDate(filters.examDate);
  const verifiedDate = schema.hasVerification ? normalizeDate(filters.verifiedDate) : null;
  const courseTypeId = normalizeCourseType(filters.courseTypeId);
  const status = schema.hasVerification ? normalizeStatus(filters.status) : null;
  const page = resolvePage(filters.page);
  const pageSize = resolvePageSize(filters.pageSize);
  const offset = (page - 1) * pageSize;
  const search = String(filters.search || '').trim().slice(0, 80);
  const dateCol = examDateExpr(schema);

  if (!sessionId) {
    return { totalRows: 0, page, pageSize, rows: [] };
  }

  const paperJoin = schema.hasPaperOnline
    ? 'LEFT JOIN dbo.PaperMasterOnline P WITH (NOLOCK) ON P.PK_PaperID = EA.Paperid'
    : '';
  const paperCode = schema.hasPaperOnline ? 'P.PaperCode' : 'CAST(NULL AS nvarchar(50))';
  const paperName = schema.hasPaperOnline ? 'P.PaperName' : 'CAST(NULL AS nvarchar(200))';

  const userJoin = schema.hasUserLogin
    ? `LEFT JOIN dbo.User_Login UA WITH (NOLOCK) ON UA.PK_UserID = NULLIF(EA.ApprovedBy, 0)
       LEFT JOIN dbo.User_Login UD WITH (NOLOCK) ON UD.PK_UserID = NULLIF(EA.DeclinedBy, 0)`
    : '';

  const verifyStatus = schema.hasVerification
    ? `CASE WHEN ISNULL(EA.ApprovedBy, 0) <> 0 THEN 'Verified'
            WHEN ISNULL(EA.DeclinedBy, 0) <> 0 THEN 'Declined'
            ELSE 'Not Verified' END`
    : `'Not Verified'`;
  const actionBy = schema.hasVerification
    ? schema.hasUserLogin
      ? `CASE WHEN ISNULL(EA.ApprovedBy, 0) <> 0 THEN ISNULL(UA.Name, 'User ' + CAST(EA.ApprovedBy AS varchar(20)))
              WHEN ISNULL(EA.DeclinedBy, 0) <> 0 THEN ISNULL(UD.Name, 'User ' + CAST(EA.DeclinedBy AS varchar(20))) END`
      : `CASE WHEN ISNULL(EA.ApprovedBy, 0) <> 0 THEN 'User ' + CAST(EA.ApprovedBy AS varchar(20))
              WHEN ISNULL(EA.DeclinedBy, 0) <> 0 THEN 'User ' + CAST(EA.DeclinedBy AS varchar(20)) END`
    : 'CAST(NULL AS nvarchar(100))';
  const actionDate = schema.hasVerification
    ? `CASE WHEN ISNULL(EA.ApprovedBy, 0) <> 0 THEN EA.ApprovedDate
            WHEN ISNULL(EA.DeclinedBy, 0) <> 0 THEN EA.DeclinedDate END`
    : 'CAST(NULL AS datetime)';
  const declineReason = schema.hasVerification ? 'EA.DeclineReason' : 'CAST(NULL AS nvarchar(200))';

  const statusFilter = schema.hasVerification
    ? `AND (@Status IS NULL
           OR (@Status = 'V' AND ISNULL(EA.ApprovedBy, 0) <> 0)
           OR (@Status = 'D' AND ISNULL(EA.DeclinedBy, 0) <> 0)
           OR (@Status = 'P' AND ISNULL(EA.ApprovedBy, 0) = 0 AND ISNULL(EA.DeclinedBy, 0) = 0))`
    : '';
  const verifiedFilter = schema.hasVerification
    ? 'AND (@VerifiedDate IS NULL OR (ISNULL(EA.ApprovedBy, 0) <> 0 AND CAST(EA.ApprovedDate AS DATE) = CONVERT(DATE, @VerifiedDate, 23)))'
    : '';

  const reqCount = pool
    .request()
    .input('SessionId', sql.Int, sessionId)
    .input('ExamDate', sql.VarChar(20), examDate)
    .input('VerifiedDate', sql.VarChar(20), verifiedDate)
    .input('CourseTypeId', sql.Int, courseTypeId)
    .input('Status', sql.Char(1), status);

  const reqList = pool
    .request()
    .input('SessionId', sql.Int, sessionId)
    .input('ExamDate', sql.VarChar(20), examDate)
    .input('VerifiedDate', sql.VarChar(20), verifiedDate)
    .input('CourseTypeId', sql.Int, courseTypeId)
    .input('Status', sql.Char(1), status)
    .input('offset', sql.Int, offset)
    .input('pageSize', sql.Int, pageSize);

  if (search) {
    reqCount.input('search', sql.NVarChar(80), `%${search}%`);
    reqList.input('search', sql.NVarChar(80), `%${search}%`);
  }

  const where = `
    WHERE EA.Sessionid = @SessionId
      AND (@ExamDate IS NULL OR CAST(${dateCol} AS DATE) = CONVERT(DATE, @ExamDate, 23))
      AND (@CourseTypeId IS NULL OR EA.CourseTypeId = @CourseTypeId)
      ${verifiedFilter}
      ${statusFilter}
      ${
        search
          ? `AND (
              EA.Rollno LIKE @search OR S.StudentName LIKE @search OR C.Course LIKE @search
              OR SM.SubjectName LIKE @search
              ${schema.hasPaperOnline ? 'OR P.PaperCode LIKE @search OR P.PaperName LIKE @search' : ''}
            )`
          : ''
      }
  `;

  const from = `
    FROM dbo.ExamAttendance EA WITH (NOLOCK)
    INNER JOIN dbo.Student_Data S WITH (NOLOCK) ON S.StudentId = EA.Studentid
    LEFT JOIN dbo.Course C WITH (NOLOCK) ON C.PK_CourseID = EA.courseId
    LEFT JOIN dbo.SubjectMaster SM WITH (NOLOCK) ON SM.PK_SubjectID = EA.SubjectId
    ${paperJoin}
    ${userJoin}
  `;

  const [countResult, listResult] = await Promise.all([
    reqCount.query(`SELECT COUNT(*) AS totalRows ${from} ${where}`),
    reqList.query(`
      SELECT
        EA.Rollno AS RollNo,
        S.StudentName,
        EA.[year] AS SemNo,
        C.Course,
        LTRIM(RTRIM(SM.SubjectName)) AS Subject,
        ${paperCode} AS PaperCode,
        ${paperName} AS PaperName,
        CAST(${dateCol} AS DATE) AS ExamDate,
        CASE WHEN ISNULL(EA.Present, 0) = 1 THEN 'Present' ELSE 'Absent' END AS Attendance,
        ${verifyStatus} AS VerifyStatus,
        ${actionBy} AS ActionBy,
        ${actionDate} AS ActionDate,
        ${declineReason} AS DeclineReason
      ${from}
      ${where}
      ORDER BY ActionDate DESC, ExamDate, EA.Rollno
      OFFSET @offset ROWS FETCH NEXT @pageSize ROWS ONLY
    `),
  ]);

  const totalRows = Number(countResult.recordset?.[0]?.totalRows) || 0;
  const rows = (listResult.recordset || []).map((r, index) => ({
    sNo: offset + index + 1,
    rollNo: display(r.RollNo),
    studentName: display(r.StudentName),
    semNo: r.SemNo ?? null,
    course: display(r.Course),
    subject: display(r.Subject),
    paperCode: display(r.PaperCode),
    paperName: display(r.PaperName),
    examDate: formatDate(r.ExamDate),
    attendance: display(r.Attendance),
    verifyStatus: display(r.VerifyStatus),
    actionBy: display(r.ActionBy),
    actionDate: r.ActionDate ? formatDate(r.ActionDate) : null,
    actionDateTime: r.ActionDate ? formatDateTime(r.ActionDate) : null,
    declineReason: display(r.DeclineReason),
  }));

  return { totalRows, page, pageSize, rows };
};

/** ApprovedBy / DeclinedBy IDs live in the portal SecLogin table on the main database. */
const loadUserNames = async (ids) => {
  const unique = [...new Set(ids.map((id) => Number(id)).filter((n) => Number.isFinite(n) && n > 0))];
  if (!unique.length) return new Map();
  try {
    const pool = await getPool();
    const req = pool.request();
    const placeholders = unique
      .map((id, idx) => {
        req.input(`u${idx}`, sql.BigInt, id);
        return `@u${idx}`;
      })
      .join(',');
    const result = await req.query(`
      SELECT PK_UserID AS userId, LTRIM(RTRIM(Name)) AS userName
      FROM dbo.SecLogin WITH (NOLOCK)
      WHERE PK_UserID IN (${placeholders})
    `);
    return new Map(
      (result.recordset || [])
        .filter((r) => r.userName)
        .map((r) => [String(r.userId), r.userName])
    );
  } catch {
    return new Map();
  }
};

const getReport = async (filters = {}) => {
  const examDate = normalizeDate(filters.examDate);
  const verifiedDate = normalizeDate(filters.verifiedDate);
  const courseTypeId = normalizeCourseType(filters.courseTypeId);
  const status = normalizeStatus(filters.status);
  const page = resolvePage(filters.page);
  const pageSize = resolvePageSize(filters.pageSize);
  const search = String(filters.search || '').trim().slice(0, 80);

  const { year, database, pool, schema, available } = await poolForYear(filters.year);
  if (!available) {
    return {
      year,
      database,
      available: false,
      sessionId: 0,
      filters: {
        examDate,
        verifiedDate,
        courseTypeId: courseTypeId || 0,
        status: status || '',
        page,
        pageSize,
        search,
      },
      summary: emptySummary(),
      userWise: [],
      totalRecord: 0,
      page,
      pageSize,
      rows: [],
      listSkipped: false,
    };
  }

  const sessionId = await resolveSessionId(pool);
  const filterArgs = { examDate, verifiedDate, courseTypeId };

  const [summary, userWise, studentPage] = await Promise.all([
    getSummary(pool, sessionId, schema, filterArgs),
    getUserWise(pool, sessionId, schema, filterArgs),
    getStudentRowsPaged(pool, sessionId, schema, {
      ...filterArgs,
      status,
      page,
      pageSize,
      search,
    }),
  ]);

  const nameIds = [
    ...userWise.map((r) => r.userId),
    ...studentPage.rows.flatMap((r) => {
      // actionBy may already be a name; enrich only when still "User N"
      const m = /^User\s+(\d+)$/i.exec(r.actionBy || '');
      return m ? [Number(m[1])] : [];
    }),
  ];
  const names = await loadUserNames(nameIds);
  if (names.size) {
    for (const row of userWise) {
      const name = names.get(String(row.userId));
      if (name) row.userName = name;
    }
    for (const row of studentPage.rows) {
      const m = /^User\s+(\d+)$/i.exec(row.actionBy || '');
      if (!m) continue;
      const name = names.get(m[1]);
      if (name) row.actionBy = name;
    }
  }

  return {
    year,
    database,
    available: true,
    sessionId,
    filters: {
      examDate,
      verifiedDate,
      courseTypeId: courseTypeId || 0,
      status: status || '',
      page: studentPage.page,
      pageSize: studentPage.pageSize,
      search,
    },
    summary,
    userWise,
    totalRecord: studentPage.totalRows,
    page: studentPage.page,
    pageSize: studentPage.pageSize,
    rows: studentPage.rows,
    listSkipped: false,
  };
};

module.exports = { getFilters, getReport };
