const { getPool, sql } = require('../config/db');
const config = require('../config');
const cached = require('../utils/cached');

/**
 * Evaluation Report — how far each coded copy has moved (coded → flap scanned → allotted →
 * checked → award scanned), by exam date and exam centre. Live figures, read-only.
 *
 * Two databases hold the pieces, on two hosts, so they are joined here in the app:
 *   1. Main database (DB_*): dbo.Proc_EvalReportExamSide
 *        @Action = 1 → one row per student key: StuKey, CenterCode, NodalCentreCode, IsCampus
 *        @Action = 2 → one row per paper code: PaperCode, ExamDate
 *        @Action = 3 → online copies and present students per exam date + centre
 *        @Action = 5 → nodal / exam centre names
 *   2. PU_2027 (DB2_*): STUDENT_MARKS, Lot_Allotment, tbl_CopyFlap, AWARD_SHEET_NEw.
 *        Those rows are loaded into two temp tables (#ER_Stu, #ER_Paper) of one connection,
 *        then the same copy rules as dbo.Proc_EvalReportCopies are run on them.
 *
 * Only SELECT and read-only procedure calls are made. Temp tables live in tempdb and end
 * with the connection; nothing is written to either university database.
 *
 * "Checked" = copies whose lot is received (Lot_Allotment.isReceived), as in the portal.
 */

const SESSION_ID = 4;
const COPY_DATABASE = 'PU_2027';
/** Re-query the databases at most this often; a stale value is served while it refreshes. */
const REPORT_TTL_MS = 5 * 60 * 1000;

const num = (value) => Number(value) || 0;

const text = (value) => {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s && s.toUpperCase() !== 'NULL' ? s : null;
};

/** Local calendar date (the databases store IST values, the connection uses useUTC: false). */
const isoDate = (value) => {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) return null;
  const mm = String(value.getMonth() + 1).padStart(2, '0');
  const dd = String(value.getDate()).padStart(2, '0');
  return `${value.getFullYear()}-${mm}-${dd}`;
};

/** Copy rows and lot flags, with the same expressions as Proc_EvalReportCopies. */
const COPY_STEP_SQL = `
  CREATE TABLE #Copy
  (
      CourseId  BIGINT NULL,
      SemNo     NVARCHAR(20)  COLLATE DATABASE_DEFAULT NOT NULL,
      PaperCode NVARCHAR(100) COLLATE DATABASE_DEFAULT NOT NULL,
      CopyCode  NVARCHAR(100) COLLATE DATABASE_DEFAULT NOT NULL,
      LotNo     NVARCHAR(100) COLLATE DATABASE_DEFAULT NULL,
      StuKey    NVARCHAR(50)  COLLATE DATABASE_DEFAULT NULL
  );

  INSERT INTO #Copy (CourseId, SemNo, PaperCode, CopyCode, LotNo, StuKey)
  SELECT TRY_CAST(SM.COURSEID AS BIGINT),
         ISNULL(LTRIM(RTRIM(CAST(SM.SEMNO AS NVARCHAR(20)))), ''),
         ISNULL(LTRIM(RTRIM(CAST(SM.SamarthCatchnoP AS NVARCHAR(100)))), ''),
         LTRIM(RTRIM(CAST(SM.COPY_CODE AS NVARCHAR(100)))),
         MAX(LTRIM(RTRIM(CAST(SM.LOT_NO AS NVARCHAR(100))))),
         MAX(CASE WHEN R.T <> '' AND R.T NOT LIKE '%[^0-9]%' AND LEN(R.T) <= 18 THEN CONVERT(NVARCHAR(50), TRY_CAST(R.T AS BIGINT))
                  WHEN R.T LIKE '[0-9]%' AND R.T NOT LIKE '%[^0-9.eE+-]%' THEN ISNULL(CONVERT(NVARCHAR(50), TRY_CAST(TRY_CAST(SM.ROLL_NO AS FLOAT) AS BIGINT)), R.T)
                  ELSE R.T END)
  FROM STUDENT_MARKS SM WITH (NOLOCK)
  CROSS APPLY (SELECT LTRIM(RTRIM(ISNULL(CAST(SM.ROLL_NO AS NVARCHAR(50)), ''))) AS T) R
  WHERE ISNUMERIC(SM.COPY_CODE) = 1
    AND ISNUMERIC(SM.LOT_NO) = 1
  GROUP BY TRY_CAST(SM.COURSEID AS BIGINT),
           ISNULL(LTRIM(RTRIM(CAST(SM.SEMNO AS NVARCHAR(20)))), ''),
           ISNULL(LTRIM(RTRIM(CAST(SM.SamarthCatchnoP AS NVARCHAR(100)))), ''),
           LTRIM(RTRIM(CAST(SM.COPY_CODE AS NVARCHAR(100))));

  SELECT LTRIM(RTRIM(CAST(Lot_No AS NVARCHAR(100)))) COLLATE DATABASE_DEFAULT AS LotNo,
         MAX(CASE WHEN isReceived = 1 THEN 1 ELSE 0 END) AS IsReceived
  INTO #Lot
  FROM Lot_Allotment WITH (NOLOCK)
  WHERE Lot_No IS NOT NULL
  GROUP BY LTRIM(RTRIM(CAST(Lot_No AS NVARCHAR(100)))) COLLATE DATABASE_DEFAULT;

  SELECT DISTINCT LTRIM(RTRIM(CAST(BarCode AS NVARCHAR(100)))) COLLATE DATABASE_DEFAULT AS BarCode
  INTO #Award
  FROM AWARD_SHEET_NEw WITH (NOLOCK)
  WHERE BarCode IS NOT NULL;

  SELECT DISTINCT LTRIM(RTRIM(CAST(BarCode AS NVARCHAR(100)))) COLLATE DATABASE_DEFAULT AS BarCode
  INTO #Flap
  FROM tbl_CopyFlap WITH (NOLOCK)
  WHERE BarCode IS NOT NULL;

  SELECT P.ExamDate,
         ISNULL(S.NodalCentreCode, '') AS NodalCentreCode,
         ISNULL(S.CenterCode, '')      AS CenterCode,
         ISNULL(S.IsCampus, -1)        AS IsCampus,
         CASE WHEN L.LotNo IS NOT NULL THEN 1 ELSE 0 END AS IsAllotted,
         ISNULL(L.IsReceived, 0) AS IsChecked,
         CASE WHEN W.BarCode IS NOT NULL THEN 1 ELSE 0 END AS IsAward,
         CASE WHEN FL.BarCode IS NOT NULL THEN 1 ELSE 0 END AS IsFlap,
         C.CourseId, C.SemNo, C.PaperCode AS PaperKey
  INTO #F
  FROM #Copy C
  LEFT JOIN #ER_Stu   S  ON S.StuKey    = C.StuKey
  LEFT JOIN #ER_Paper P  ON P.PaperCode = C.PaperCode
  LEFT JOIN #Lot      L  ON L.LotNo     = C.LotNo
  LEFT JOIN #Award    W  ON W.BarCode   = C.CopyCode
  LEFT JOIN #Flap     FL ON FL.BarCode  = C.CopyCode;

  SELECT ExamDate, NodalCentreCode, CenterCode, IsCampus,
         COUNT(*)         AS received,
         SUM(IsFlap)      AS flapScanned,
         SUM(IsAllotted)  AS allotted,
         SUM(IsChecked)   AS checked,
         SUM(IsAward)     AS awardScanned
  FROM #F
  GROUP BY ExamDate, NodalCentreCode, CenterCode, IsCampus;

  SELECT CourseId, SemNo, PaperKey AS PaperCode, IsCampus,
         COUNT(*)         AS received,
         SUM(IsFlap)      AS flapScanned,
         SUM(IsAllotted)  AS allotted,
         SUM(IsChecked)   AS checked,
         SUM(IsAward)     AS awardScanned
  FROM #F
  GROUP BY CourseId, SemNo, PaperKey, IsCampus;

  SELECT PK_CourseID AS courseId, LTRIM(RTRIM(Course)) AS course, CAST(ISNULL(FK_CourseType, 0) AS INT) AS courseType
  FROM Course WITH (NOLOCK);

  SELECT Samarth AS paperCode, PaperName, Subject
  FROM (SELECT LTRIM(RTRIM(CAST(P.SamarthCatchno AS NVARCHAR(100)))) COLLATE DATABASE_DEFAULT AS Samarth,
               LTRIM(RTRIM(P.PAPERNAME)) AS PaperName, LTRIM(RTRIM(P.SUBJECT)) AS Subject,
               ROW_NUMBER() OVER (PARTITION BY LTRIM(RTRIM(CAST(P.SamarthCatchno AS NVARCHAR(100)))) ORDER BY P.PAPERNAME DESC) AS Rn
        FROM PAPERMASTER P WITH (NOLOCK)
        WHERE ISNULL(LTRIM(RTRIM(CAST(P.SamarthCatchno AS NVARCHAR(100)))), '') <> '') X
  WHERE Rn = 1;
`;

/** Exam-side mapping from the main database (read-only procedure call). */
const loadExamSide = async () => {
  const pool = await getPool();
  const run = (action) =>
    pool
      .request()
      .input('Action', sql.Int, action)
      .input('SessionId', sql.Int, SESSION_ID)
      .execute('dbo.Proc_EvalReportExamSide');

  const [students, papers, centres, colleges, copies] = await Promise.all([run(1), run(2), run(5), run(4), run(3)]);
  return {
    students: students.recordsets[0] || [],
    papers: papers.recordsets[0] || [],
    centres: centres.recordsets[0] || [],
    colleges: colleges.recordsets[0] || [],
    copies: copies.recordsets[0] || [],
  };
};

/** Bulk-loads rows into a temp table of the given connection. */
const bulkInsert = async (connection, name, columns, rows) => {
  const table = new sql.Table(name);
  table.create = false;
  columns.forEach(([column, type]) => table.columns.add(column, type, { nullable: true }));
  for (const row of rows) table.rows.add(...row);
  await new sql.Request(connection).bulk(table);
};

/** Copy counts from PU_2027, using the exam-side mapping loaded into temp tables first. */
const loadCopyCounts = async ({ students, papers }) => {
  // Temp tables belong to one connection, so a dedicated single-connection pool is used here.
  const connection = await new sql.ConnectionPool({
    server: config.db2.server,
    port: config.db2.port,
    database: COPY_DATABASE,
    user: config.db2.user,
    password: config.db2.password,
    options: { encrypt: config.db2.encrypt, trustServerCertificate: true, readOnlyIntent: true, useUTC: false },
    pool: { max: 1, min: 0, idleTimeoutMillis: 5000 },
    connectionTimeout: 20000,
    requestTimeout: 600000,
  }).connect();

  try {
    await new sql.Request(connection).batch(`
      CREATE TABLE #ER_Stu (StuKey NVARCHAR(50) COLLATE DATABASE_DEFAULT NULL,
                            CenterCode NVARCHAR(50) COLLATE DATABASE_DEFAULT NULL,
                            NodalCentreCode NVARCHAR(100) COLLATE DATABASE_DEFAULT NULL,
                            IsCampus INT NULL);
      CREATE TABLE #ER_Paper (PaperCode NVARCHAR(100) COLLATE DATABASE_DEFAULT NULL,
                              ExamDate DATETIME NULL);`);

    await bulkInsert(
      connection,
      '#ER_Stu',
      [
        ['StuKey', sql.NVarChar(50)],
        ['CenterCode', sql.NVarChar(50)],
        ['NodalCentreCode', sql.NVarChar(100)],
        ['IsCampus', sql.Int],
      ],
      students.map((r) => [r.StuKey, r.CenterCode, r.NodalCentreCode, r.IsCampus])
    );
    await bulkInsert(
      connection,
      '#ER_Paper',
      [
        ['PaperCode', sql.NVarChar(100)],
        ['ExamDate', sql.DateTime],
      ],
      papers.map((r) => [r.PaperCode, r.ExamDate])
    );

    const result = await new sql.Request(connection).batch(COPY_STEP_SQL);
    // recordsets: [0] centre rows, [1] paper rows, [2] courses, [3] paper names
    return result.recordsets || [];
  } finally {
    await connection.close().catch(() => undefined);
  }
};

const campusLabel = (value) => {
  if (value === 1) return 'campus';
  if (value === 0) return 'college';
  return 'unmapped';
};

const loadReport = async () => {
  const exam = await loadExamSide();
  const [countRows = [], paperRows = [], courseRows = [], paperNameRows = []] = await loadCopyCounts(exam);

  const centreNames = new Map();
  for (const c of exam.centres) {
    centreNames.set(`${text(c.NodalCentreCode) || ''}|${text(c.CenterCode) || ''}`, {
      nodalCentre: text(c.NodalCentre),
      examCentre: text(c.ExamCentre),
    });
  }

  const courses = new Map(courseRows.map((c) => [num(c.courseId), { name: text(c.course) || '', type: num(c.courseType) }]));
  const paperNames = new Map(paperNameRows.map((p) => [text(p.paperCode), { name: text(p.PaperName) || '', subject: text(p.Subject) || '' }]));
  const levelOf = (type) => (type === 1 ? 'UG' : type === 2 ? 'PG' : '');

  // Result Status: one row per program + semester + paper, split by campus / college.
  const resultRows = paperRows.map((r) => {
    const course = courses.get(num(r.CourseId)) || { name: 'Not mapped', type: 0 };
    const paper = paperNames.get(text(r.PaperCode)) || {};
    return {
      program: course.name,
      level: levelOf(course.type),
      semester: text(r.SemNo) || '',
      paperCode: text(r.PaperCode) || '',
      paperName: paper.name || null,
      subject: paper.subject || null,
      type: campusLabel(num(r.IsCampus)),
      received: num(r.received),
      flapScanned: num(r.flapScanned),
      allotted: num(r.allotted),
      checked: num(r.checked),
      awardScanned: num(r.awardScanned),
    };
  });

  // Centres Reporting: every exam centre of the students list, reporting once it has copies received.
  const receivedByCentre = new Map();
  for (const r of countRows) {
    const key = `${text(r.NodalCentreCode) || ''}|${text(r.CenterCode) || ''}`;
    receivedByCentre.set(key, (receivedByCentre.get(key) || 0) + num(r.received));
  }
  const centreUniverse = new Map();
  for (const s of exam.students) {
    const centre = text(s.CenterCode);
    // "-" is a placeholder in the student list, not an exam centre. Portal counts leave it out.
    if (!centre || !/\d/.test(centre)) continue;
    const nodal = text(s.NodalCentreCode) || '';
    centreUniverse.set(`${nodal}|${centre}`, { nodal, centre });
  }
  const reportingByNodal = new Map();
  for (const [key, { nodal, centre }] of centreUniverse) {
    const bucket = reportingByNodal.get(nodal) || { nodal, total: 0, reporting: 0, centres: [] };
    const reporting = (receivedByCentre.get(key) || 0) > 0;
    bucket.total += 1;
    if (reporting) bucket.reporting += 1;
    bucket.centres.push({ centreCode: centre, reporting });
    reportingByNodal.set(nodal, bucket);
  }
  const centreNameOf = (nodal, centre) => {
    const names = centreNames.get(`${nodal}|${centre}`) || {};
    return names.examCentre || centre;
  };
  const centresReporting = {
    mappedTotal: [...reportingByNodal.values()].filter((b) => b.nodal).reduce((t, b) => t + b.total, 0),
    mappedReporting: [...reportingByNodal.values()].filter((b) => b.nodal).reduce((t, b) => t + b.reporting, 0),
    unmappedTotal: reportingByNodal.get('')?.total || 0,
    unmappedReporting: reportingByNodal.get('')?.reporting || 0,
    nodals: [...reportingByNodal.values()]
      .filter((b) => b.nodal)
      .map((b) => ({ nodalCentreCode: b.nodal, total: b.total, reporting: b.reporting, pending: b.total - b.reporting }))
      .sort((a, b) => a.nodalCentreCode.localeCompare(b.nodalCentreCode, undefined, { numeric: true })),
    pendingCentres: [...centreUniverse.values()]
      .filter((c) => (receivedByCentre.get(`${c.nodal}|${c.centre}`) || 0) === 0)
      .map((c) => ({ nodalCentreCode: c.nodal, examCentreCode: c.centre, examCentre: centreNameOf(c.nodal, c.centre) })),
  };

  // College Wise Students at Exam Centre (Proc_EvalReportExamSide @Action = 4).
  const collegeRows = exam.colleges.map((c) => ({
    collegeCode: text(c.CollegeCode) || '',
    collegeName: text(c.CollegeName) || '',
    type: campusLabel(num(c.IsCampus)),
    examCentreCode: text(c.CenterCode) || '',
    examCentre: text(c.CenterCode) ? centreNameOf(text(c.NodalCentreCode) || '', text(c.CenterCode)) : null,
    nodalCentreCode: text(c.NodalCentreCode) || '',
    students: num(c.Students),
    male: num(c.Male),
    female: num(c.Female),
  }));


  const rows = countRows.map((r) => {
    const nodalCentreCode = text(r.NodalCentreCode) || '';
    const examCentreCode = text(r.CenterCode) || '';
    const names = centreNames.get(`${nodalCentreCode}|${examCentreCode}`) || {};
    return {
      examDate: isoDate(r.ExamDate),
      nodalCentreCode,
      nodalCentre: names.nodalCentre || (nodalCentreCode ? null : 'Not in nodal centre list'),
      examCentreCode,
      examCentre: names.examCentre || null,
      type: campusLabel(num(r.IsCampus)),
      received: num(r.received),
      flapScanned: num(r.flapScanned),
      allotted: num(r.allotted),
      checked: num(r.checked),
      awardScanned: num(r.awardScanned),
    };
  });

  const totals = rows.reduce(
    (t, r) => {
      t.received += r.received;
      t.flapScanned += r.flapScanned;
      t.allotted += r.allotted;
      t.checked += r.checked;
      t.awardScanned += r.awardScanned;
      return t;
    },
    { received: 0, flapScanned: 0, allotted: 0, checked: 0, awardScanned: 0 }
  );

  // Copies Received: online forms and present students (action 3), plus coded copies received.
  const copiesKey = (examDate, nodal, centre, type) => `${examDate || ''}|${nodal}|${centre}|${type}`;
  const copiesMap = new Map();
  for (const r of exam.copies || []) {
    const nodalCentreCode = text(r.NodalCentreCode) || '';
    const examCentreCode = text(r.CenterCode) || '';
    const type = campusLabel(num(r.IsCampus));
    const examDate = isoDate(r.ExamDate);
    const names = centreNames.get(`${nodalCentreCode}|${examCentreCode}`) || {};
    copiesMap.set(copiesKey(examDate, nodalCentreCode, examCentreCode, type), {
      examDate,
      nodalCentreCode,
      nodalCentre: names.nodalCentre || (nodalCentreCode ? null : 'Not in nodal centre list'),
      examCentreCode,
      examCentre: names.examCentre || null,
      type,
      online: num(r.OnlineCopies),
      present: num(r.Present),
      received: 0,
    });
  }
  for (const r of rows) {
    const key = copiesKey(r.examDate, r.nodalCentreCode, r.examCentreCode, r.type);
    const existing = copiesMap.get(key);
    if (existing) {
      existing.received += r.received;
      continue;
    }
    copiesMap.set(key, {
      examDate: r.examDate,
      nodalCentreCode: r.nodalCentreCode,
      nodalCentre: r.nodalCentre,
      examCentreCode: r.examCentreCode,
      examCentre: r.examCentre,
      type: r.type,
      online: 0,
      present: 0,
      received: r.received,
    });
  }
  const copiesReceived = [...copiesMap.values()];

  const examDates = [...new Set([...rows, ...copiesReceived].map((r) => r.examDate).filter(Boolean))].sort();
  const nodalCentres = [
    ...new Map(
      [...rows, ...copiesReceived]
        .filter((r) => r.nodalCentreCode)
        .map((r) => [r.nodalCentreCode, { code: r.nodalCentreCode, name: r.nodalCentre }])
    ).values(),
  ].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));

  return {
    loadedAt: new Date().toISOString(),
    sessionId: SESSION_ID,
    examDates,
    nodalCentres,
    totals,
    rows,
    result: resultRows,
    centresReporting,
    colleges: collegeRows,
    copiesReceived,
    source: {
      mapping: 'PracticalEvaluation · dbo.Proc_EvalReportExamSide (actions 1, 2, 3, 4, 5)',
      copies: `${COPY_DATABASE} · STUDENT_MARKS, Lot_Allotment, tbl_CopyFlap, AWARD_SHEET_NEw`,
      readOnly: true,
    },
  };
};

const getReport = cached(loadReport, REPORT_TTL_MS, 'evaluation-report');
const refreshReport = () => getReport.refresh();

module.exports = { getReport, refreshReport };
