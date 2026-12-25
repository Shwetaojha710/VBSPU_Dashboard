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

// One summary of every course and semester, built in the background. It takes a long time on the
// first run, so requests wait a short while and then get "building" with the progress so far.
const summary = { data: null, at: 0, building: false, promise: null, done: 0, total: 0 };

const buildSummary = async () => {
  const combos = await listCombos();
  const courses = await listCourses();
  const byId = new Map(courses.map((c) => [c.courseId, c]));
  summary.total = combos.length;
  summary.done = 0;
  const rows = [];
  // One at a time: the database is shared with other university systems.
  for (const { courseId, semNo } of combos) {
    const agg = await aggregateOf(courseId, semNo);
    // Pass = at or above the pass line: every band from the pass line up.
    const pass = agg.bands[1] + agg.bands[2] + agg.bands[3] + agg.bands[4];
    const course = byId.get(courseId);
    rows.push({
      courseId,
      course: course?.course ?? `Course ${courseId}`,
      type: course?.type ?? '',
      semNo,
      total: agg.total,
      pass,
      fail: agg.bands[0],
      absent: agg.absent,
      pending: agg.pending,
      passPct: agg.total ? Math.round((pass / agg.total) * 1000) / 10 : null,
    });
    summary.done += 1;
  }
  rows.sort((a, b) => a.course.localeCompare(b.course) || a.semNo.localeCompare(b.semNo, undefined, { numeric: true }));
  return { loadedAt: new Date().toISOString(), rows };
};

// The summary takes a long time to build, so it is kept for hours, not minutes.
const SUMMARY_TTL_MS = 6 * 60 * 60 * 1000;

const getSummary = (fresh = false) => {
  if (summary.data && !fresh && Date.now() - summary.at < SUMMARY_TTL_MS) return Promise.resolve(summary.data);
  if (!summary.building) {
    summary.building = true;
    summary.promise = buildSummary()
      .then((data) => {
        summary.data = data;
        summary.at = Date.now();
        return data;
      })
      .finally(() => {
        summary.building = false;
      });
  }
  return summary.promise;
};

const getSummaryProgress = () => ({ building: summary.building, done: summary.done, total: summary.total });

module.exports = { listCourses, listSemesters, getAnalysis, collegeWise, getSummary, getSummaryProgress };
