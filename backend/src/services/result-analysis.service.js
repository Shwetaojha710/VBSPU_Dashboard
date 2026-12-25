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

const runAction = async (action, courseId = null, semNo = null) => {
  const pool = await getPool2();
  const request = pool.request();
  request.input('Action', sql.Int, action);
  request.input('CourseId', sql.BigInt, courseId);
  request.input('SemNo', sql.NVarChar(20), semNo);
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
const getAnalysis = (courseId, semNo, fresh = false) => {
  const key = `analysis|${courseId}|${semNo}`;
  // Search asks for a fresh read, so the stamp shows the time the database was read.
  if (fresh) memo.delete(key);
  return remember(key, async () => {
    const papers = await runAction(3, courseId, semNo);
    const aggregateRows = await runAction(4, courseId, semNo);
    const agg = aggregateRows[0] ?? {};
    return {
      loadedAt: new Date().toISOString(),
      courseId,
      semNo,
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
 * College-wise result for one course and semester. Each student is counted once with the same rules as
 * the aggregate: pass = at or above the pass line, fail = below it, absent = marks entered but no number.
 * Results come from PU_2027; the college of each roll number comes from the main database.
 */
const collegeWise = (courseId, semNo) =>
  remember(`colleges|${courseId}|${semNo}`, async () => {
    const agg = await aggregateOf(courseId, semNo);
    const fullMk = ['1', '3'].includes(String(semNo)) ? 75 : 100;
    const threshold = agg.minPct ?? 40;

    const pool = await getPool2();
    const request = pool.request();
    request.input('CourseId', sql.BigInt, courseId);
    request.input('SemNo', sql.NVarChar(20), semNo);
    const rolls = (
      await request.query(`
        SELECT SP.RollNo,
               SUM(SP.HasMarks)                                                    AS Papers,
               MAX(CASE WHEN SP.Mk IS NOT NULL THEN 1 ELSE 0 END)                  AS AnyNum,
               SUM(CASE WHEN SP.HasMarks = 1 THEN ISNULL(SP.Mk, 0) ELSE 0 END)     AS Total
        FROM (
          SELECT LTRIM(RTRIM(CAST(SM.ROLL_NO AS NVARCHAR(50)))) AS RollNo,
                 LTRIM(RTRIM(CAST(SM.SamarthCatchnoP AS NVARCHAR(100)))) AS Samarth,
                 SUM(TRY_CAST(LTRIM(RTRIM(CAST(SM.MARKS AS NVARCHAR(20)))) AS DECIMAL(9, 2))) AS Mk,
                 MAX(CASE WHEN ISNULL(LTRIM(RTRIM(CAST(SM.MARKS AS NVARCHAR(20)))), '') <> '' THEN 1 ELSE 0 END) AS HasMarks
          FROM STUDENT_MARKS SM WITH (NOLOCK)
          WHERE SM.COURSEID = @CourseId
            AND LTRIM(RTRIM(CAST(SM.SEMNO AS NVARCHAR(20)))) = @SemNo
            AND ISNULL(LTRIM(RTRIM(CAST(SM.SamarthCatchnoP AS NVARCHAR(100)))), '') <> ''
            AND ISNULL(LTRIM(RTRIM(CAST(SM.ROLL_NO AS NVARCHAR(50)))), '') <> ''
          GROUP BY LTRIM(RTRIM(CAST(SM.ROLL_NO AS NVARCHAR(50)))), LTRIM(RTRIM(CAST(SM.SamarthCatchnoP AS NVARCHAR(100))))
        ) SP
        GROUP BY SP.RollNo`)
    ).recordset;

    // College of each roll number, from the main database (read-only), in chunks of parameters.
    const mainPool = await getPool();
    const collegeOf = new Map();
    const CHUNK = 1000;
    for (let i = 0; i < rolls.length; i += CHUNK) {
      const chunk = rolls.slice(i, i + CHUNK);
      const req = mainPool.request();
      const names = chunk.map((r, k) => {
        req.input(`R${k}`, sql.NVarChar(50), r.RollNo);
        return `@R${k}`;
      });
      const found = await req.query(`
        SELECT LTRIM(RTRIM(CAST(RollNo AS NVARCHAR(50)))) AS RollNo,
               LTRIM(RTRIM(CAST(CollegeCode AS NVARCHAR(20)))) AS CollegeCode,
               LTRIM(RTRIM(CAST(CollegeName AS NVARCHAR(200)))) AS CollegeName
        FROM Student_Data WITH (NOLOCK)
        WHERE LTRIM(RTRIM(CAST(RollNo AS NVARCHAR(50)))) IN (${names.join(',')})
          AND NULLIF(LTRIM(RTRIM(CAST(CollegeCode AS NVARCHAR(20)))), '') IS NOT NULL`);
      for (const row of found.recordset) {
        if (!collegeOf.has(row.RollNo)) collegeOf.set(row.RollNo, { code: row.CollegeCode, name: row.CollegeName ?? '' });
      }
    }

    // Count each student once, grouped by college.
    const byCollege = new Map();
    for (const r of rolls) {
      const c = collegeOf.get(r.RollNo) ?? { code: '', name: '' };
      const row = byCollege.get(c.code) ?? { code: c.code, name: c.name, total: 0, pass: 0, fail: 0, absent: 0, pending: 0 };
      const papers = num(r.Papers);
      if (papers === 0) row.pending += 1;
      else if (num(r.AnyNum) === 0) {
        row.total += 1;
        row.absent += 1;
      } else {
        row.total += 1;
        const pct = (num(r.Total) * 100) / (papers * fullMk);
        if (pct >= threshold) row.pass += 1;
        else row.fail += 1;
      }
      byCollege.set(c.code, row);
    }
    return [...byCollege.values()].sort((a, b) => {
      if (!a.code || !b.code) return a.code ? -1 : b.code ? 1 : 0;
      return a.code.localeCompare(b.code, undefined, { numeric: true });
    });
  });

// One summary of every course and semester. It is built with a single grouped query (one pass over the
// marks), kept in memory and saved to disk, so a restart does not start the build again.
const SUMMARY_TTL_MS = 6 * 60 * 60 * 1000;
const SUMMARY_FILE = path.join(__dirname, '..', '..', '.cache', 'result-summary.json');
const summary = { data: null, at: 0, building: false, startedAt: 0, promise: null, done: 0, total: 0 };
/* a build older than this is treated as stuck (a database call that never returned) and started again */
const BUILD_STALE_MS = 3 * 60 * 1000;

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

module.exports = { listCourses, listSemesters, getAnalysis, collegeWise, getSummary, getSummaryProgress, groupedCounts, aggregateOf };
