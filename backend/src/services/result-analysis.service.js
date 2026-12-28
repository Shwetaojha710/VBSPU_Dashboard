const fs = require('fs');
const path = require('path');
const { getPool, getPool2, sql } = require('../config/db');

/**
 * Result Analysis, read from the same stored procedure the portal uses (dbo.Proc_ResultAnalysis
 * on the PU_2027 database). The procedure only reads; it creates temporary tables and writes nothing.
 */

const TTL_MS = 5 * 60 * 1000;
const memo = new Map();

/** Keeps each answer for a few minutes so switching back and forth does not reload the database. */
const remember = (key, load) => {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = load();
  memo.set(key, { at: Date.now(), promise });
  promise.catch(() => memo.delete(key));
  return promise;
};

const runAction = async (action, courseId = null, semNo = null, collegeCode = null) => {
  const pool = await getPool2();
  const request = pool.request();
  request.input('Action', sql.Int, action);
  request.input('CourseId', sql.BigInt, courseId);
  request.input('SemNo', sql.NVarChar(20), semNo);
  request.input('CollegeCode', sql.NVarChar(20), collegeCode);
  const result = await request.execute('dbo.Proc_ResultAnalysis');
  return result.recordset ?? [];
};

const num = (v) => Number(v ?? 0);

const listCourses = () =>
  remember('courses', async () => {
    const rows = await runAction(1);
    return rows.map((r) => ({
      courseId: Number(r.CourseId),
      course: r.Course ?? '',
      type: r.CourseType === 1 ? 'UG' : r.CourseType === 2 ? 'PG' : '',
    }));
  });

const listSemesters = (courseId) =>
  remember(`semesters|${courseId}`, async () => {
    const rows = await runAction(2, courseId);
    return rows.map((r) => String(r.SemNo));
  });

/** Paper-wise bands plus the student-wise aggregate, for one course and semester. */
const getAnalysis = (courseId, semNo, fresh = false, collegeCode = null) => {
  const key = `analysis|${courseId}|${semNo}|${collegeCode ?? ''}`;
  // Search asks for a fresh read, so the stamp shows the time the database was read.
  if (fresh) memo.delete(key);
  return remember(key, async () => {
    const papers = await runAction(3, courseId, semNo, collegeCode);
    const aggregateRows = await runAction(4, courseId, semNo, collegeCode);
    const agg = aggregateRows[0] ?? {};
    return {
      loadedAt: new Date().toISOString(),
      courseId,
      semNo,
      collegeCode: collegeCode ?? null,
      papers: papers.map((p) => ({
        code: p.CatchNo ?? '',
        title: p.PaperName ?? '',
        subject: p.Subject ?? '',
        absent: num(p.AbsentUfm),
        pending: num(p.Pending),
        // 0 to pass line, pass to 50, 50 to 60, 60 to 75, 75 and above
        bands: [num(p.B0To40), num(p.B40To50), num(p.B50To60), num(p.B60To75), num(p.B75Above)],
        total: num(p.TotalStudents),
        // Pass mark for semester 1 and 3 (MIN_TH). 0 or null means the usual 40.
        minTh: p.MinTh == null ? null : Number(p.MinTh),
      })),
      aggregate: {
        absent: num(agg.AbsentUfm),
        pending: num(agg.Pending),
        bands: [num(agg.B0To40), num(agg.B40To50), num(agg.B50To60), num(agg.B60To75), num(agg.B75Above)],
        total: num(agg.TotalStudents),
        // Pass line as a percentage of full marks. null means the usual 40%.
        minPct: agg.MinTh == null ? null : Number(agg.MinTh),
      },
    };
  });
};

/** Every course and semester that has marks (SELECT only). */
const listCombos = () =>
  remember('combos', async () => {
    const pool = await getPool2();
    const result = await pool.request().query(`
      SELECT DISTINCT COURSEID AS CourseId, LTRIM(RTRIM(CAST(SEMNO AS NVARCHAR(20)))) AS SemNo
      FROM STUDENT_MARKS WITH (NOLOCK)
      WHERE COURSEID IS NOT NULL AND ISNULL(LTRIM(RTRIM(CAST(SEMNO AS NVARCHAR(20)))), '') <> ''
      ORDER BY 1, 2`);
    return result.recordset.map((r) => ({ courseId: Number(r.CourseId), semNo: String(r.SemNo) }));
  });

/** Only the student aggregate of one course and semester (procedure action 4). */
const aggregateOf = (courseId, semNo) =>
  remember(`aggregate|${courseId}|${semNo}`, async () => {
    const rows = await runAction(4, courseId, semNo);
    const agg = rows[0] ?? {};
    return {
      absent: num(agg.AbsentUfm),
      pending: num(agg.Pending),
      bands: [num(agg.B0To40), num(agg.B40To50), num(agg.B50To60), num(agg.B60To75), num(agg.B75Above)],
      total: num(agg.TotalStudents),
      minPct: agg.MinTh == null ? null : Number(agg.MinTh),
    };
  });

/**
 * College-wise result, exactly as the portal's College Wise Result (procedure action 6). A student passes when every
 * paper with marks is at or above the pass line; the college comes from Student_Data by roll number. The row with no
 * college code holds students who are not in Student_Data.
 */
/** College names by college number, from the COLLEGE table (its codes are zero-padded, e.g. "0029"). */
const collegeNames = () =>
  remember('college-names', async () => {
    const pool = await getPool2();
    const result = await pool.request().query('SELECT COLLEGE_CODE, COLLEGE_NAME FROM COLLEGE WITH (NOLOCK)');
    const names = new Map();
    for (const r of result.recordset) {
      const key = TRY_NUMBER(r.COLLEGE_CODE);
      if (key && r.COLLEGE_NAME) names.set(key, String(r.COLLEGE_NAME).trim());
    }
    return names;
  });

const TRY_NUMBER = (code) => {
  const n = Number(String(code ?? '').trim());
  return Number.isInteger(n) && n > 0 ? String(n) : null;
};

const collegeWise = (courseId, semNo) =>
  remember(`colleges|${courseId}|${semNo}`, async () => {
    const [rows, names] = await Promise.all([runAction(6, courseId, semNo), collegeNames()]);
    return rows.map((r) => ({
      collegeCode: r.CollegeCode == null ? null : String(r.CollegeCode),
      collegeName: r.CollegeName || (r.CollegeCode == null ? 'Not in Student_Data' : (names.get(TRY_NUMBER(r.CollegeCode)) ?? '')),
      students: num(r.Students),
      pass: num(r.Pass),
      fail: num(r.Fail),
      absent: num(r.AbsentUfm),
    }));
  });

/**
 * Students of one paper in one marks band: 0 = absent / UFM, 1 = below the pass line, 2 = up to 50, 3 = 50 to 60,
 * 4 = 60 to 75, 5 = 75 and above, 6 = every student with marks entered. Same rules as the portal's list (action 7).
 */
const paperStudents = (courseId, semNo, paperCode, band) =>
  remember(`paper|${courseId}|${semNo}|${paperCode}|${band}`, async () => {
    const pool = await getPool2();
    const request = pool.request();
    request.input('Action', sql.Int, 7);
    request.input('CourseId', sql.BigInt, courseId);
    request.input('SemNo', sql.NVarChar(20), semNo);
    request.input('CollegeCode', sql.NVarChar(20), null);
    request.input('PaperCode', sql.NVarChar(100), paperCode);
    request.input('Band', sql.Int, band);
    request.input('TwoCopy', sql.Bit, 0);
    const result = await request.execute('dbo.Proc_ResultAnalysis');
    return result.recordset.map((r) => ({
      rollNo: r.RollNo,
      copyCode: r.CopyCode ?? '',
      name: r.StudentName ?? '',
      collegeCode: r.CollegeCode == null ? null : String(r.CollegeCode),
      collegeName: r.CollegeName ?? 'Not in Student_Data',
      marks: r.Marks == null ? null : Number(r.Marks),
      marksText: r.MarksText ?? '',
    }));
  });

/** Band code of action 8: 0 = absent / UFM, 1 = pass, 2 = fail. */
const STUDENT_BANDS = { absent: [0], pass: [1], fail: [2], all: [1, 2, 0] };
const RESULT_LABEL = { 0: 'Absent / UFM', 1: 'Pass', 2: 'Fail' };

/**
 * Students of one college (or 'NONE' for students not in Student_Data) in one result band, with the marks of every paper.
 * The portal's list: one row per student, with the copy codes and the marks of each paper.
 */
const collegeStudents = (courseId, semNo, collegeCode, band) =>
  remember(`clgstu|${courseId}|${semNo}|${collegeCode}|${band}`, async () => {
    const codes = STUDENT_BANDS[band] ?? STUDENT_BANDS.all;
    const pool = await getPool2();
    const students = new Map();
    for (const code of codes) {
      const request = pool.request();
      request.input('Action', sql.Int, 8);
      request.input('CourseId', sql.BigInt, courseId);
      request.input('SemNo', sql.NVarChar(20), semNo);
      request.input('CollegeCode', sql.NVarChar(20), collegeCode);
      request.input('PaperCode', sql.NVarChar(100), null);
      request.input('Band', sql.Int, code);
      request.input('TwoCopy', sql.Bit, 0);
      const result = await request.execute('dbo.Proc_ResultAnalysis');
      for (const r of result.recordset) {
        let st = students.get(r.RollNo);
        if (!st) {
          st = { rollNo: r.RollNo, name: r.StudentName ?? '', copyCodes: '', result: RESULT_LABEL[code], papers: {}, copies: {} };
          students.set(r.RollNo, st);
        }
        if (r.CopyCode && !st.copyCodes.includes(r.CopyCode)) st.copyCodes = st.copyCodes ? `${st.copyCodes}, ${r.CopyCode}` : r.CopyCode;
        st.papers[r.CatchNo] = r.Marks != null ? Number(r.Marks) : (r.MarksText ?? '');
        st.copies[r.CatchNo] = r.CopyCode ?? '';
      }
    }
    return [...students.values()].sort((a, b) => String(a.rollNo).localeCompare(String(b.rollNo)));
  });

// One summary of every course and semester. It is built with a single grouped query (one pass over the
// marks), kept in memory and saved to disk, so a restart does not start the build again.
// The grouped rebuild takes a few seconds, so a short lifetime keeps the saved copy close to the live numbers.
const SUMMARY_TTL_MS = 10 * 60 * 1000;
const SUMMARY_FILE = path.join(__dirname, '..', '..', '.cache', 'result-summary.json');
/* a build older than this is treated as stuck (a database call that never returned) and started again */
const BUILD_STALE_MS = 3 * 60 * 1000;
const summary = { data: null, at: 0, building: false, startedAt: 0, promise: null, done: 0, total: 0 };

const readSummaryFile = () => {
  try {
    const entry = JSON.parse(fs.readFileSync(SUMMARY_FILE, 'utf8'));
    return entry && typeof entry.at === 'number' && entry.data ? entry : null;
  } catch {
    return null;
  }
};

const writeSummaryFile = (entry) => {
  try {
    fs.mkdirSync(path.dirname(SUMMARY_FILE), { recursive: true });
    const temp = `${SUMMARY_FILE}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(entry));
    fs.renameSync(temp, SUMMARY_FILE);
  } catch (err) {
    console.error('Could not save the result summary:', err.message);
  }
};

/**
 * Pass, fail, absent and pending counts for every course and semester, in one query. Same rules as
 * the procedure (dbo.Proc_ResultAnalysis, action 4) for each course and semester:
 *   marks per student and paper; a student with no numeric marks is absent; no marks at all is pending;
 *   pass line = MIN_TH for semester 1 and 3 (else 40), as a share of full marks (75 or 100).
 */
const groupedCounts = async () => {
  const pool = await getPool2();
  const result = await pool.request().query(`
    SELECT SM.COURSEID AS CourseId,
           LTRIM(RTRIM(CAST(SM.SEMNO AS NVARCHAR(20)))) AS SemNo,
           LTRIM(RTRIM(CAST(SM.ROLL_NO AS NVARCHAR(50)))) AS RollNo,
           LTRIM(RTRIM(CAST(SM.SamarthCatchnoP AS NVARCHAR(100)))) AS Samarth,
           SUM(TRY_CAST(LTRIM(RTRIM(CAST(SM.MARKS AS NVARCHAR(20)))) AS DECIMAL(9, 2))) AS Mk,
           MAX(CASE WHEN ISNULL(LTRIM(RTRIM(CAST(SM.MARKS AS NVARCHAR(20)))), '') <> '' THEN 1 ELSE 0 END) AS HasMarks
    INTO #Pap
    FROM STUDENT_MARKS SM WITH (NOLOCK)
    WHERE SM.COURSEID IS NOT NULL
      AND ISNULL(LTRIM(RTRIM(CAST(SM.SEMNO AS NVARCHAR(20)))), '') <> ''
      AND ISNULL(LTRIM(RTRIM(CAST(SM.SamarthCatchnoP AS NVARCHAR(100)))), '') <> ''
      AND ISNULL(LTRIM(RTRIM(CAST(SM.ROLL_NO AS NVARCHAR(50)))), '') <> ''
    GROUP BY SM.COURSEID, LTRIM(RTRIM(CAST(SM.SEMNO AS NVARCHAR(20)))),
             LTRIM(RTRIM(CAST(SM.ROLL_NO AS NVARCHAR(50)))), LTRIM(RTRIM(CAST(SM.SamarthCatchnoP AS NVARCHAR(100))));

    SELECT P.CourseId, P.SemNo, P.RollNo,
           SUM(P.HasMarks) AS Papers,
           MAX(CASE WHEN P.Mk IS NOT NULL THEN 1 ELSE 0 END) AS AnyNum,
           SUM(CASE WHEN P.HasMarks = 1 THEN ISNULL(P.Mk, 0) ELSE 0 END) AS Total
    INTO #Roll
    FROM #Pap P
    GROUP BY P.CourseId, P.SemNo, P.RollNo;

    SELECT LTRIM(RTRIM(CAST(PM.SamarthCatchno AS NVARCHAR(100)))) COLLATE DATABASE_DEFAULT AS Samarth,
           PM.COURSEID AS CourseId,
           LTRIM(RTRIM(CAST(PM.SEMNO AS NVARCHAR(20)))) AS SemNo,
           NULLIF(TRY_CAST(LTRIM(RTRIM(CAST(PM.MIN_TH AS NVARCHAR(20)))) AS DECIMAL(9, 2)), 0) AS MinTh
    INTO #PM
    FROM PAPERMASTER PM WITH (NOLOCK);

    -- every paper of each course and semester, from all mark rows (the procedure does not need a roll number here)
    SELECT DISTINCT SM.COURSEID AS CourseId,
           LTRIM(RTRIM(CAST(SM.SEMNO AS NVARCHAR(20)))) AS SemNo,
           LTRIM(RTRIM(CAST(SM.SamarthCatchnoP AS NVARCHAR(100)))) AS Samarth
    INTO #Sam
    FROM STUDENT_MARKS SM WITH (NOLOCK)
    WHERE SM.COURSEID IS NOT NULL
      AND ISNULL(LTRIM(RTRIM(CAST(SM.SEMNO AS NVARCHAR(20)))), '') <> '';

    -- for each course, semester and paper: the paper's MIN_TH (its own row first, else any row of that code)
    SELECT C.CourseId, C.SemNo, C.Samarth,
           COALESCE(MAX(CASE WHEN PM.CourseId = C.CourseId AND PM.SemNo = C.SemNo THEN PM.MinTh END), MAX(PM.MinTh)) AS Xv
    INTO #X
    FROM (SELECT DISTINCT CourseId, SemNo, Samarth FROM #Sam) C
    LEFT JOIN #PM PM ON PM.Samarth = C.Samarth COLLATE DATABASE_DEFAULT
    GROUP BY C.CourseId, C.SemNo, C.Samarth;

    -- one MIN_TH per course and semester: the highest of its papers (semester 1 and 3 only)
    SELECT X.CourseId, X.SemNo, MAX(X.Xv) AS MinTh
    INTO #MinTh
    FROM #X X
    GROUP BY X.CourseId, X.SemNo;

    -- pass line per course and semester: full marks 75 in semester 1 and 3 (PassMk = MIN_TH there), else 100 and 40
    SELECT R2.CourseId, R2.SemNo,
           CAST(CASE WHEN R2.SemNo IN ('1', '3') THEN 75 ELSE 100 END AS DECIMAL(9, 2)) AS FullMk,
           CAST(CASE WHEN R2.SemNo IN ('1', '3') THEN ISNULL(M.MinTh, 40) ELSE 40 END AS DECIMAL(9, 2)) AS PassMk
    INTO #Cfg
    FROM (SELECT DISTINCT CourseId, SemNo FROM #Roll) R2
    LEFT JOIN #MinTh M ON M.CourseId = R2.CourseId AND M.SemNo = R2.SemNo;

    -- per student: the percentages are stored before they are compared, as the procedure does (its #SA table)
    SELECT P.CourseId, P.SemNo, P.RollNo,
           SUM(P.HasMarks) AS Papers,
           MAX(CASE WHEN P.Mk IS NOT NULL THEN 1 ELSE 0 END) AS AnyNum,
           SUM(CASE WHEN P.HasMarks = 1 THEN ISNULL(P.Mk, 0) ELSE 0 END) * 100.0
               / NULLIF(SUM(P.HasMarks) * G.FullMk, 0) AS Pct,
           SUM(CASE WHEN P.HasMarks = 1 THEN G.PassMk ELSE 0 END) * 100.0
               / NULLIF(SUM(P.HasMarks) * G.FullMk, 0) AS PassPct
    INTO #Sa
    FROM #Pap P
    JOIN #Cfg G ON G.CourseId = P.CourseId AND G.SemNo = P.SemNo
    GROUP BY P.CourseId, P.SemNo, P.RollNo, G.FullMk;

    SELECT S.CourseId, S.SemNo,
           SUM(CASE WHEN S.Papers > 0 THEN 1 ELSE 0 END) AS TotalStudents,
           SUM(CASE WHEN S.AnyNum = 1 AND S.Pct >= S.PassPct THEN 1 ELSE 0 END) AS Pass,
           SUM(CASE WHEN S.AnyNum = 1 AND S.Pct < S.PassPct THEN 1 ELSE 0 END) AS Fail,
           SUM(CASE WHEN S.Papers > 0 AND S.AnyNum = 0 THEN 1 ELSE 0 END) AS AbsentUfm,
           SUM(CASE WHEN S.Papers = 0 THEN 1 ELSE 0 END) AS Pending
    FROM #Sa S
    GROUP BY S.CourseId, S.SemNo;
  `);
  return result.recordset.map((r) => ({
    courseId: Number(r.CourseId),
    semNo: String(r.SemNo),
    total: num(r.TotalStudents),
    pass: num(r.Pass),
    fail: num(r.Fail),
    absent: num(r.AbsentUfm),
    pending: num(r.Pending),
  }));
};

const buildSummary = async () => {
  const courses = await listCourses();
  const byId = new Map(courses.map((c) => [c.courseId, c]));
  // Every course and semester that has marks, as before; those with no usable paper rows show zeros.
  const combos = await listCombos();
  summary.total = combos.length;
  const counts = await groupedCounts();
  const seen = new Set(counts.map((c) => `${c.courseId}|${c.semNo}`));
  for (const cb of combos) {
    if (!seen.has(`${cb.courseId}|${cb.semNo}`)) {
      counts.push({ courseId: cb.courseId, semNo: cb.semNo, total: 0, pass: 0, fail: 0, absent: 0, pending: 0 });
    }
  }
  const rows = counts.map((c) => {
    const course = byId.get(c.courseId);
    return {
      courseId: c.courseId,
      course: course?.course ?? `Course ${c.courseId}`,
      type: course?.type ?? '',
      semNo: c.semNo,
      total: c.total,
      pass: c.pass,
      fail: c.fail,
      absent: c.absent,
      pending: c.pending,
      passPct: c.total ? Math.round((c.pass / c.total) * 1000) / 10 : null,
    };
  });
  summary.done = rows.length;
  rows.sort((a, b) => a.course.localeCompare(b.course) || a.semNo.localeCompare(b.semNo, undefined, { numeric: true }));
  return { loadedAt: new Date().toISOString(), rows };
};

const getSummary = (fresh = false) => {
  if (!summary.data) {
    const disk = readSummaryFile();
    if (disk) {
      summary.data = disk.data;
      summary.at = disk.at;
    }
  }
  if (summary.data && !fresh && Date.now() - summary.at < SUMMARY_TTL_MS) return Promise.resolve(summary.data);
  if (summary.building && Date.now() - summary.startedAt > BUILD_STALE_MS) summary.building = false;
  if (!summary.building) {
    summary.building = true;
    summary.startedAt = Date.now();
    summary.done = 0;
    summary.total = 0;
    summary.promise = buildSummary()
      .then((data) => {
        summary.data = data;
        summary.at = Date.now();
        writeSummaryFile({ at: summary.at, data });
        return data;
      })
      .finally(() => {
        summary.building = false;
      });
  }
  return summary.promise;
};

const getSummaryProgress = () => ({ building: summary.building, done: summary.done, total: summary.total });

module.exports = { listCourses, listSemesters, getAnalysis, collegeWise, collegeStudents, paperStudents, getSummary, getSummaryProgress, groupedCounts, aggregateOf };
