/**
 * Portal Subject / Nature filters for Examiner Remuneration + Remuneration Summary.
 * Subject list: unique (trim + case-insensitive), searchable on UI.
 */

/** Exact subject text for table column (preserve DB value). */
const exactSubject = (value) => {
  if (value == null) return null;
  const s = String(value);
  return s === '' ? null : s;
};

/** Normalize for unique list + filter match (no duplicate Physics/PHYSICS). */
const subjectKey = (value) => String(value || '').trim().toLowerCase();

const loadPortalSubjectNatureFilters = async (pool, { cleanNature } = {}) => {
  const [subjects, natures] = await Promise.all([
    // CI DISTINCT via GROUP BY — one label per subject (no case/space duplicates).
    pool.request().query(`
      SELECT LTRIM(RTRIM(subject)) AS subject
      FROM dbo.PU_Evaluators_Final WITH (NOLOCK)
      WHERE NULLIF(LTRIM(RTRIM(subject)), '') IS NOT NULL
        AND LTRIM(RTRIM(subject)) <> N'-'
      GROUP BY LTRIM(RTRIM(subject))
      ORDER BY LTRIM(RTRIM(subject))
    `),
    pool.request().query(`
      SELECT DISTINCT LTRIM(RTRIM(NatureCollege)) AS nature
      FROM dbo.PU_Evaluators_Final WITH (NOLOCK)
      WHERE NULLIF(LTRIM(RTRIM(NatureCollege)), '') IS NOT NULL
        AND LEN(LTRIM(RTRIM(NatureCollege))) <= 80
      ORDER BY nature
    `),
  ]);

  const clean =
    typeof cleanNature === 'function'
      ? cleanNature
      : (v) => {
          if (v == null) return null;
          const s = String(v).trim();
          return s || null;
        };

  // Extra JS guard against any residual dupes.
  const seen = new Set();
  const uniqueSubjects = [];
  for (const row of subjects.recordset || []) {
    const label = String(row.subject || '').trim();
    if (!label || label === '-') continue;
    const key = subjectKey(label);
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueSubjects.push(label);
  }

  return {
    subjects: uniqueSubjects,
    natures: (natures.recordset || []).map((r) => clean(r.nature)).filter(Boolean),
  };
};

/**
 * Map evaluator code → exact PU_Evaluators_Final.subject
 */
const loadEvaluatorSubjectMap = async (pool, evaluatorCodes = []) => {
  const codes = [...new Set((evaluatorCodes || []).map((c) => String(c || '').trim()).filter(Boolean))];
  const map = new Map();
  if (!codes.length) return map;

  const chunkSize = 400;
  for (let i = 0; i < codes.length; i += chunkSize) {
    const chunk = codes.slice(i, i + chunkSize);
    const req = pool.request();
    chunk.forEach((code, idx) => {
      req.input(`c${idx}`, code);
    });
    const placeholders = chunk.map((_, idx) => `@c${idx}`).join(', ');
    const result = await req.query(`
      SELECT LTRIM(RTRIM(uname)) AS evlCode, subject AS subject
      FROM dbo.PU_Evaluators_Final WITH (NOLOCK)
      WHERE LTRIM(RTRIM(uname)) IN (${placeholders})
        AND subject IS NOT NULL
        AND subject <> N''
    `);
    for (const row of result.recordset || []) {
      const code = String(row.evlCode || '').trim().toUpperCase();
      const subject = exactSubject(row.subject);
      if (code && subject != null) map.set(code, subject);
    }
  }
  return map;
};

const subjectMatches = (rowSubject, filterSubject) => {
  if (!filterSubject) return true;
  return subjectKey(rowSubject) === subjectKey(filterSubject);
};

module.exports = {
  exactSubject,
  subjectKey,
  subjectMatches,
  loadPortalSubjectNatureFilters,
  loadEvaluatorSubjectMap,
};
