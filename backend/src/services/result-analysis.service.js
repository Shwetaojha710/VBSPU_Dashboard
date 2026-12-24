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

module.exports = { listCourses, listSemesters, getAnalysis };
