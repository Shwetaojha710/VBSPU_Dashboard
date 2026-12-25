const { getPool2, sql } = require('../config/db');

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
    };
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

module.exports = { listCourses, listSemesters, getAnalysis, getSummary, getSummaryProgress };
