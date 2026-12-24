const app = require('./app');
const config = require('./config');
const { getSummary } = require('./services/dashboard.service');
const { getDetail, DETAIL_KEYS } = require('./services/dashboard-details.service');
const { getExamStatus } = require('./services/exam-status.service');
const { getEnrollmentByType } = require('./services/enrollment-by-type.service');
const { getCourseStatus } = require('./services/course-status.service');
const { getReport: getEvaluationReport } = require('./services/evaluation-report.service');

/**
 * Heavy dashboard SELECTs. Running every detail card on every PM2 restart pegs CPU and
 * can stack with crash-loops. Modes:
 *   off  — no warm-up (production default; first request / disk cache fills data)
 *   core — summary + chart endpoints only
 *   all  — core + every detail card (dev / explicit ops only)
 */
const warmUp = async () => {
  const mode = config.warmupOnStart;
  if (mode === 'off') {
    console.log('Dashboard warm-up skipped (WARMUP_ON_START=off)');
    return;
  }

  const loads = [
    ['summary', getSummary],
    ['enrollment-by-type', getEnrollmentByType],
    ['exam-status', getExamStatus],
    ['course-status', getCourseStatus],
  ];

  if (mode === 'all') {
    for (const key of DETAIL_KEYS) {
      loads.push([`detail:${key}`, () => getDetail(key)]);
    }
  }

  console.log(`Dashboard warm-up starting (${mode}, ${loads.length} jobs)…`);
  for (const [label, load] of loads) {
    try {
      await load();
      console.log(`  warm-up ok: ${label}`);
    } catch (err) {
      console.error(`  warm-up failed: ${label}:`, err.message);
    }
  }
  console.log('Dashboard warm-up finished');
};

/** Log and keep serving — an unhandled rejection must not restart-loop PM2 at 100% CPU. */
process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.stack || reason.message : String(reason);
  console.error('Unhandled rejection:', msg);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err.stack || err.message);
  // Give PM2 / logs a moment, then exit once so a real bug can restart cleanly.
  setTimeout(() => process.exit(1), 1000).unref();
});

const server = app.listen(config.port, () => {
  console.log(`VBSPU Dashboard API running on http://localhost:${config.port} (${config.env})`);
  // Evaluation report rebuilds take about a minute. Start that read after listen so a
  // restart can fill the disk cache before the page is opened. This does not block health checks.
  setTimeout(() => {
    getEvaluationReport()
      .then(() => console.log('Evaluation report cache ready'))
      .catch((err) => console.error('Evaluation report warm-up failed:', err.message));
  }, 2000).unref();
  // Delay warm-up so the process is healthy for PM2 / health checks before heavy SQL.
  const delayMs = config.warmupDelayMs;
  if (config.warmupOnStart === 'off') {
    console.log('Dashboard warm-up skipped (WARMUP_ON_START=off)');
    return;
  }
  console.log(`Dashboard warm-up scheduled in ${Math.round(delayMs / 1000)}s (${config.warmupOnStart})`);
  setTimeout(() => {
    warmUp().catch((err) => console.error('Dashboard warm-up crashed:', err.message));
  }, delayMs).unref();
});

server.on('error', (err) => {
  console.error('HTTP server error:', err.message);
  process.exit(1);
});
