require('dotenv').config();
const svc = require('./src/services/copy-scan-status.service');

(async () => {
  const status = await svc.getStatus({ year: '2026', level: 'all' });
  console.log('kpi omr', status.stages.omr, 'source', status.meta.source.omr);

  const api = await svc.getStageDetails({
    year: '2026',
    level: 'all',
    stage: 'omr',
    page: 1,
    pageSize: 25,
  });
  console.log({
    totalRows: api.totalRows,
    totalCopies: api.totalCopies,
    first: api.rows.slice(0, 5),
  });
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
