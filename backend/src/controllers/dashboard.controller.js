const dashboardService = require('../services/dashboard.service');
const detailsService = require('../services/dashboard-details.service');
const examStatusService = require('../services/exam-status.service');
const enrollmentByTypeService = require('../services/enrollment-by-type.service');
const courseStatusService = require('../services/course-status.service');
const examSupervisionService = require('../services/exam-supervision.service');
const examEvaluatorService = require('../services/exam-evaluator.service');
const examScheduleService = require('../services/exam-schedule.service');
const examAttendanceService = require('../services/exam-attendance.service');
const examRemunerationService = require('../services/exam-remuneration.service');
const copyScanStatusService = require('../services/copy-scan-status.service');
const attendanceVerificationSummaryService = require('../services/attendance-verification-summary.service');
const topCentreMeetingWiseService = require('../services/top-centre-meeting-wise.service');
const remunerationSummaryService = require('../services/remuneration-summary.service');
const nodalCentreCopyCountService = require('../services/nodal-centre-copy-count.service');
const examinerSubjectCopyService = require('../services/examiner-subject-copy.service');
const evaluationReportService = require('../services/evaluation-report.service');
const resultAnalysisService = require('../services/result-analysis.service');
const vcSummaryService = require('../services/vc-summary.service');
const vcExtrasService = require('../services/vc-extras.service');
const ApiError = require('../utils/ApiError');

const getSummary = async (req, res, next) => {
  try {
    res.status(200).json(await dashboardService.getSummary(req.query.year));
  } catch (err) {
    console.error('Dashboard summary failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getDetail = async (req, res, next) => {
  let detail;
  try {
    detail = await detailsService.getDetail(req.params.key);
  } catch (err) {
    console.error(`Dashboard detail "${req.params.key}" failed:`, err.message);
    return next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
  if (!detail) {
    return next(new ApiError(404, 'No database detail for this metric'));
  }
  res.status(200).json(detail);
};

const getExamStatus = async (req, res, next) => {
  try {
    res.status(200).json(await examStatusService.getExamStatus());
  } catch (err) {
    console.error('Exam status failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getEnrollmentByType = async (req, res, next) => {
  try {
    res.status(200).json(await enrollmentByTypeService.getEnrollmentByType());
  } catch (err) {
    console.error('Enrollment by type failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getCourseSummary = async (req, res, next) => {
  try {
    res.status(200).json(await courseStatusService.getCourseSummary());
  } catch (err) {
    console.error('Course status failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getCollegeCourses = async (req, res, next) => {
  try {
    res.status(200).json(await courseStatusService.getCollegeCourses(req.params.code));
  } catch (err) {
    console.error('College courses failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamSupervisionDates = async (req, res, next) => {
  try {
    res.status(200).json(await examSupervisionService.getDates());
  } catch (err) {
    console.error('Exam supervision dates failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamSupervision = async (req, res, next) => {
  try {
    res.status(200).json(await examSupervisionService.getReport(req.query.date));
  } catch (err) {
    if (err.status === 400) {
      return next(new ApiError(400, 'Valid date query required (YYYY-MM-DD)'));
    }
    console.error('Exam supervision report failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamEvaluatorSubjects = async (req, res, next) => {
  try {
    res.status(200).json(await examEvaluatorService.getSubjects(req.query.status));
  } catch (err) {
    console.error('Exam evaluator subjects failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamEvaluators = async (req, res, next) => {
  try {
    res.status(200).json(
      await examEvaluatorService.getList({
        status: req.query.status,
        uniqueId: req.query.uniqueId,
        name: req.query.name,
        contactNo: req.query.contactNo,
        adharNo: req.query.adharNo,
        subject: req.query.subject,
      })
    );
  } catch (err) {
    console.error('Exam evaluator list failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamEvaluatorPrint = async (req, res, next) => {
  try {
    const detail = await examEvaluatorService.getPrintDetail(req.params.uniqueId);
    if (!detail) {
      return next(new ApiError(404, 'Evaluator not found'));
    }
    res.status(200).json(detail);
  } catch (err) {
    console.error('Exam evaluator print detail failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamScheduleDates = async (req, res, next) => {
  try {
    res.status(200).json(await examScheduleService.getDates({ year: req.query.year }));
  } catch (err) {
    console.error('Exam schedule dates failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamSchedule = async (req, res, next) => {
  try {
    res.status(200).json(
      await examScheduleService.getSchedule({
        year: req.query.year,
        date: req.query.date,
        level: req.query.level,
      })
    );
  } catch (err) {
    if (err.status === 400) {
      return next(new ApiError(400, err.message));
    }
    console.error('Exam schedule failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamAttendanceMeetings = async (req, res, next) => {
  try {
    res.status(200).json(await examAttendanceService.getMeetings(req.query.courseTypeId));
  } catch (err) {
    console.error('Exam attendance meetings failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamAttendanceDates = async (req, res, next) => {
  try {
    res.status(200).json(await examAttendanceService.getDates());
  } catch (err) {
    console.error('Exam attendance dates failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamAttendance = async (req, res, next) => {
  try {
    res.status(200).json(
      await examAttendanceService.getReport({
        courseTypeId: req.query.courseTypeId,
        meetingId: req.query.meetingId,
        examDate: req.query.examDate,
        centerCode: req.query.centerCode,
        status: req.query.status,
      })
    );
  } catch (err) {
    console.error('Exam attendance report failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamRemunerationFilters = async (req, res, next) => {
  try {
    res.status(200).json(await examRemunerationService.getFilters({ year: req.query.year }));
  } catch (err) {
    console.error('Exam remuneration filters failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamRemuneration = async (req, res, next) => {
  try {
    res.status(200).json(
      await examRemunerationService.getReport({
        examinerCode: req.query.examinerCode || req.query.evlCode,
        subject: req.query.subject,
        nature: req.query.nature || req.query.natureOfAppointment,
        status: req.query.status || 'P',
        year: req.query.year,
      })
    );
  } catch (err) {
    console.error('Exam remuneration report failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExamRemunerationBill = async (req, res, next) => {
  try {
    res.status(200).json(await examRemunerationService.getBillDetails(req.params.examinerCode));
  } catch (err) {
    if (err.status === 400) {
      return next(new ApiError(400, 'Valid examiner code required'));
    }
    console.error('Exam remuneration bill failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

/** Write endpoints disabled — portal mirror is SELECT-only. */
const updateExamRemunerationAllowance = async (_req, res) => {
  res.status(403).json({ message: 'Examiner Remuneration Report is read-only (select only).' });
};

const getAttendanceVerificationFilters = async (req, res, next) => {
  try {
    res.status(200).json(await attendanceVerificationSummaryService.getFilters({ year: req.query.year }));
  } catch (err) {
    console.error('Copies Verified filters failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getAttendanceVerificationSummary = async (req, res, next) => {
  try {
    res.status(200).json(
      await attendanceVerificationSummaryService.getReport({
        year: req.query.year,
        examDate: req.query.examDate,
        verifiedDate: req.query.verifiedDate,
        courseTypeId: req.query.courseTypeId,
        status: req.query.status,
        page: req.query.page,
        pageSize: req.query.pageSize,
        search: req.query.search,
      })
    );
  } catch (err) {
    console.error('Copies Verified summary failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getCopyScanStatusFilters = async (req, res, next) => {
  try {
    res.status(200).json(await copyScanStatusService.getFilters());
  } catch (err) {
    console.error('Copy scan status filters failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getCopyScanBreakdown = async (req, res, next) => {
  try {
    res.status(200).json(
      await copyScanStatusService.getBreakdown({
        year: req.query.year,
        level: req.query.level,
        course: req.query.course,
        subject: req.query.subject,
      })
    );
  } catch (err) {
    console.error('Copy scan breakdown failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getVcSummary = async (req, res, next) => {
  try {
    res.status(200).json(await vcSummaryService.getVcSummary({ year: req.query.year }));
  } catch (err) {
    console.error('VC summary failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getVcColleges = async (req, res, next) => {
  try {
    res.status(200).json(await vcSummaryService.getVcColleges({ year: req.query.year }));
  } catch (err) {
    console.error('VC college count failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getVcRemuneration = async (req, res, next) => {
  try {
    res.status(200).json(await vcExtrasService.getVcRemuneration({ year: req.query.year }));
  } catch (err) {
    console.error('VC remuneration failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getVcNodal = async (req, res, next) => {
  try {
    res.status(200).json(await vcExtrasService.getVcNodal({ year: req.query.year, examDate: req.query.examDate }));
  } catch (err) {
    console.error('VC nodal centre failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getCopyScanTrend = async (req, res, next) => {
  try {
    res.status(200).json(
      await copyScanStatusService.getTrend({
        year: req.query.year,
        level: req.query.level,
        course: req.query.course,
        subject: req.query.subject,
      })
    );
  } catch (err) {
    console.error('Copy scan trend failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getCopyScanStatus = async (req, res, next) => {
  try {
    res.status(200).json(
      await copyScanStatusService.getStatus({
        year: req.query.year,
        level: req.query.level,
      })
    );
  } catch (err) {
    console.error('Copy scan status failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getCopyScanStatusDetails = async (req, res, next) => {
  try {
    res.status(200).json(
      await copyScanStatusService.getStageDetails({
        year: req.query.year,
        level: req.query.level,
        stage: req.query.stage,
        page: req.query.page,
        pageSize: req.query.pageSize,
        search: req.query.search,
        lotNo: req.query.lot,
      })
    );
  } catch (err) {
    if (err.status === 400) {
      return next(new ApiError(400, err.message));
    }
    console.error('Copy scan status details failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getCopyScanLots = async (req, res, next) => {
  try {
    res.status(200).json(
      await copyScanStatusService.getLotGroups({
        year: req.query.year,
        level: req.query.level,
        stage: req.query.stage,
        course: req.query.course,
        sem: req.query.sem,
        subject: req.query.subject,
        date: req.query.date,
        search: req.query.search,
        page: req.query.page,
        pageSize: req.query.pageSize,
      })
    );
  } catch (err) {
    if (err.status === 400) {
      return next(new ApiError(400, err.message));
    }
    console.error('Copy scan lots failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getCopyScanLotOptions = async (req, res, next) => {
  try {
    res.status(200).json(
      await copyScanStatusService.getLotOptions({
        year: req.query.year,
        level: req.query.level,
        course: req.query.course,
      })
    );
  } catch (err) {
    console.error('Copy scan lot options failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const setExamRemunerationVerified = async (_req, res) => {
  res.status(403).json({ message: 'Examiner Remuneration Report is read-only (select only).' });
};

const getTopCentreMeetingWiseFilters = async (req, res, next) => {
  try {
    res.status(200).json(await topCentreMeetingWiseService.getFilters());
  } catch (err) {
    console.error('Top centre meeting wise filters failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getTopCentreMeetingWise = async (req, res, next) => {
  try {
    res.status(200).json(
      await topCentreMeetingWiseService.getReport({
        examDate: req.query.examDate,
        collegeType: req.query.collegeType,
        top: req.query.top,
        sessionId: req.query.sessionId,
      })
    );
  } catch (err) {
    if (err.status === 400) {
      return next(new ApiError(400, err.message));
    }
    console.error('Top centre meeting wise failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getRemunerationSummaryFilters = async (req, res, next) => {
  try {
    res.status(200).json(await remunerationSummaryService.getFilters());
  } catch (err) {
    console.error('Remuneration summary filters failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getRemunerationSummary = async (req, res, next) => {
  try {
    res.status(200).json(
      await remunerationSummaryService.getReport({
        view: req.query.view,
        subject: req.query.subject,
        nature: req.query.nature,
        examinerCode: req.query.examinerCode || req.query.evlCode,
        approvedFrom: req.query.approvedFrom || req.query.fromDate,
        approvedTo: req.query.approvedTo || req.query.toDate,
        status: req.query.status,
      })
    );
  } catch (err) {
    console.error('Remuneration summary failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getNodalCentreCopyCountFilters = async (req, res, next) => {
  try {
    res.status(200).json(await nodalCentreCopyCountService.getFilters());
  } catch (err) {
    console.error('Nodal centre copy count filters failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getNodalCentreCopyCount = async (req, res, next) => {
  try {
    res.status(200).json(
      await nodalCentreCopyCountService.getReport({
        examDate: req.query.examDate,
        sessionId: req.query.sessionId,
      })
    );
  } catch (err) {
    if (err.status === 400) {
      return next(new ApiError(400, err.message));
    }
    console.error('Nodal centre copy count failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExaminerSubjectCopyFilters = async (req, res, next) => {
  try {
    res.status(200).json(await examinerSubjectCopyService.getFilters());
  } catch (err) {
    console.error('Examiner subject copy filters failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

const getExaminerSubjectCopy = async (req, res, next) => {
  try {
    res.status(200).json(
      await examinerSubjectCopyService.getReport({
        examinerCode: req.query.examinerCode || req.query.evlCode,
        subject: req.query.subject,
        fromDate: req.query.fromDate || req.query.allotDateFrom,
        toDate: req.query.toDate || req.query.allotDateTo,
      })
    );
  } catch (err) {
    console.error('Examiner subject copy report failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

/** Stay under the live nginx 60s proxy timeout. The rebuild keeps running after this. */
const EVALUATION_REPORT_WAIT_MS = 20000;

const waitForEvaluationReport = (pending, ms) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms);
    pending.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });

const getEvaluationReport = async (req, res, next) => {
  try {
    const load = req.query.fresh === '1' ? evaluationReportService.refreshReport : evaluationReportService.getReport;
    const pending = Promise.resolve().then(load);
    // A 202 response must not leave the rebuild as an unhandled rejection.
    pending.catch((err) => console.error('Evaluation report failed:', err.message));
    const report = await waitForEvaluationReport(pending, EVALUATION_REPORT_WAIT_MS);
    if (!report) {
      res.status(202).json({ building: true });
      return;
    }
    res.status(200).json(report);
  } catch (err) {
    console.error('Evaluation report failed:', err.message);
    next(new ApiError(503, 'Dashboard data is temporarily unavailable'));
  }
};

/**
 * Result Analysis in three steps, chosen by what the query carries:
 *   no courseId          -> the courses
 *   courseId only        -> the semesters of that course
 *   courseId and sem     -> the paper-wise bands and the aggregate
 */
const getResultAnalysis = async (req, res, next) => {
  try {
    const courseId = req.query.courseId ? Number(req.query.courseId) : null;
    const semNo = req.query.sem ? String(req.query.sem) : null;
    if (!courseId) {
      res.status(200).json({ courses: await resultAnalysisService.listCourses() });
      return;
    }
    if (!semNo) {
      res.status(200).json({ courseId, semesters: await resultAnalysisService.listSemesters(courseId) });
      return;
    }
    const collegeCode = req.query.college ? String(req.query.college) : null;
    res.status(200).json(await resultAnalysisService.getAnalysis(courseId, semNo, req.query.fresh === '1', collegeCode));
  } catch (err) {
    next(err);
  }
};

/** College wise result of one course and semester, as the portal shows it. */
const getCollegeWise = async (req, res, next) => {
  try {
    const courseId = Number(req.query.courseId);
    const semNo = String(req.query.sem ?? '');
    if (!courseId || !semNo) {
      res.status(400).json({ status: 'error', message: 'courseId and sem are required' });
      return;
    }
    res.status(200).json({ rows: await resultAnalysisService.collegeWise(courseId, semNo) });
  } catch (err) {
    next(err);
  }
};

/** Students of one college (college=NONE for students not in Student_Data) in one band: all, pass, fail or absent. */
const getCollegeStudents = async (req, res, next) => {
  try {
    const courseId = Number(req.query.courseId);
    const semNo = String(req.query.sem ?? '');
    const college = String(req.query.college ?? '');
    const band = String(req.query.band ?? 'all');
    if (!courseId || !semNo || !college) {
      res.status(400).json({ status: 'error', message: 'courseId, sem and college are required' });
      return;
    }
    res.status(200).json({ students: await resultAnalysisService.collegeStudents(courseId, semNo, college, band) });
  } catch (err) {
    next(err);
  }
};

/** Students of one paper in one marks band (band 0 = absent / UFM, 1..5 = the ranges of the paper table, 6 = all). */
const getPaperStudents = async (req, res, next) => {
  try {
    const courseId = Number(req.query.courseId);
    const semNo = String(req.query.sem ?? '');
    const paper = String(req.query.paper ?? '');
    const band = Number(req.query.band ?? 6);
    if (!courseId || !semNo || !paper || !Number.isInteger(band) || band < 0 || band > 6) {
      res.status(400).json({ status: 'error', message: 'courseId, sem, paper and band (0-6) are required' });
      return;
    }
    res.status(200).json({ students: await resultAnalysisService.paperStudents(courseId, semNo, paper, band) });
  } catch (err) {
    next(err);
  }
};

/** Course-wise pass and fail for every course and semester. Waits briefly, then reports progress while building. */
const RESULT_SUMMARY_WAIT_MS = 15000;
const getResultSummary = async (req, res, next) => {
  try {
    const pending = Promise.resolve().then(() => resultAnalysisService.getSummary(req.query.fresh === '1'));
    pending.catch((err) => console.error('Result summary failed:', err.message));
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), RESULT_SUMMARY_WAIT_MS));
    const data = await Promise.race([pending, timeout]);
    if (!data) {
      res.status(202).json({ building: true, ...resultAnalysisService.getSummaryProgress() });
      return;
    }
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
};

module.exports = {
  getEvaluationReport,
  getResultAnalysis,
  getResultSummary,
  getCollegeWise,
  getCollegeStudents,
  getPaperStudents,
  getNodalCentreCopyCountFilters,
  getNodalCentreCopyCount,
  getExaminerSubjectCopyFilters,
  getExaminerSubjectCopy,
  getSummary,
  getDetail,
  getExamStatus,
  getEnrollmentByType,
  getCourseSummary,
  getCollegeCourses,
  getExamSupervisionDates,
  getExamSupervision,
  getExamEvaluatorSubjects,
  getExamEvaluators,
  getExamEvaluatorPrint,
  getExamScheduleDates,
  getExamSchedule,
  getExamAttendanceMeetings,
  getExamAttendanceDates,
  getExamAttendance,
  getExamRemunerationFilters,
  getExamRemuneration,
  getExamRemunerationBill,
  updateExamRemunerationAllowance,
  setExamRemunerationVerified,
  getCopyScanStatusFilters,
  getCopyScanStatus,
  getCopyScanStatusDetails,
  getCopyScanBreakdown,
  getCopyScanLots,
  getCopyScanLotOptions,
  getCopyScanTrend,
  getVcSummary,
  getVcColleges,
  getVcRemuneration,
  getVcNodal,
  getAttendanceVerificationFilters,
  getAttendanceVerificationSummary,
  getTopCentreMeetingWiseFilters,
  getTopCentreMeetingWise,
  getRemunerationSummaryFilters,
  getRemunerationSummary,
};
