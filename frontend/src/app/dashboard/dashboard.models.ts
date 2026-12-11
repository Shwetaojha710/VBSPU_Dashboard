export type IconName =
  | 'home'
  | 'blocks'
  | 'graduation-cap'
  | 'box'
  | 'brain'
  | 'landmark'
  | 'network'
  | 'briefcase'
  | 'messages'
  | 'message-circle'
  | 'map-pin'
  | 'id-badge'
  | 'layers'
  | 'clipboard-check'
  | 'settings'
  | 'chevron-right'
  | 'chevron-down'
  | 'search'
  | 'bell'
  | 'clipboard-list'
  | 'circle-check'
  | 'student'
  | 'faculty'
  | 'approval'
  | 'message-question'
  | 'exam-sheet'
  | 'scholar'
  | 'rupee'
  | 'presentation'
  | 'code-window'
  | 'pulse'
  | 'file-text'
  | 'square-check'
  | 'clock'
  | 'folder'
  | 'users'
  | 'bar-chart'
  | 'calendar'
  | 'book-open'
  | 'grid-squares'
  | 'download'
  | 'file-spreadsheet'
  | 'file'
  | 'panel-left-close'
  | 'panel-left-open';

export interface NavItem {
  label: string;
  /** Route path of the section; empty for the overview. */
  path: string;
  icon: IconName;
  hasChildren?: boolean;
  /** Nested links shown when the group is expanded. */
  children?: NavItem[];
  /** Long label set at the smaller size used in the design. */
  dense?: boolean;
}

export interface HeaderAction {
  label: string;
  /** Route of the page the icon opens. */
  path: string;
  icon: IconName;
  count: number;
}

export interface UserMenuItem {
  label: string;
  path: string;
}

export interface HeaderData {
  searchPlaceholder: string;
  actions: HeaderAction[];
  user: { name: string; avatar: string; menu: UserMenuItem[] };
}

/** 'flat' marks no change since the comparison point (shown as "– 0%"). */
export type TrendDirection = 'up' | 'down' | 'flat';

export interface StatCard {
  /** Identifies cards whose value comes from the database (see DashboardSummary). */
  key?: keyof DashboardSummary['stats'];
  title: string;
  /** Section route opened when the card is clicked. */
  link?: string;
  value: string;
  icon: IconName;
  trend?: { direction: TrendDirection; value: string };
  /** Accent text shown instead of a trend (e.g. "S.4 Lakh"). */
  highlight?: string;
  caption?: string;
  /** Shows the small "v" marker before the caption. */
  captionMarker?: boolean;
  /** Ring progress used by the Fee Collection card. */
  progress?: { percent: number; lines: string[] };
}

export interface EvaluationMetric {
  value: string;
  label: string;
  percent?: string;
}

export interface FeeCollectionData {
  title: string;
  collected: { label: string; display: string; percent: number };
  target: { label: string; value: number; display: string };
  axis: { label: string; max: number; ticks: number[] };
}

export interface DistrictData {
  name: string;
  count: number;
}

export interface AffiliatedCollegesData {
  title: string;
  linkLabel: string;
  totalLabel: string;
  total: number;
  districts: DistrictData[];
}

export interface ChartSeries {
  name: string;
  /** Legend dot colour. */
  color: string;
  /** Bar gradient, top to bottom. */
  gradient: [string, string];
}

export interface ChartGroup {
  label: string;
  /** Bar heights in axis units, one per series. */
  values: number[];
  /** Labels printed above each bar, one per series. */
  labels: string[];
  /** Hover text per bar; defaults to "<group> · <series>: <label>". */
  tooltips?: string[];
}

export interface BarChartData {
  title: string;
  /** One line under the title explaining what the chart counts. */
  subtitle?: string;
  /** Legend-only entries are listed in `legend`; `series` defines the drawn bars. */
  legend: { name: string; color: string }[];
  series: ChartSeries[];
  yTicks: { value: number; label: string }[];
  yMax: number;
  groups: ChartGroup[];
  /** Draw a trend line through the tops of the last series (the total). */
  trendLine?: boolean;
}

export interface PanelHeading {
  title: string;
  /** Muted text after the title, e.g. "(This Year)". */
  period?: string;
  linkLabel?: string;
  /** Section route opened by the panel. */
  link?: string;
}

export interface ResearchQualityData extends PanelHeading {
  publications: { value: string; label: string; trend: string; note: string };
  scholars: { value: string; label: string; progress: string; progressLabel: string };
  seedProjects: { value: string; label: string; aishe: string; status: string };
  target: { percent: number; label: string };
}

export interface FacultyDevelopmentData extends PanelHeading {
  items: { icon: IconName; value: string; label: string }[];
  target: { percent: number; label: string };
}

export interface IntegrationsData extends PanelHeading {
  status: string;
  /** `logo` is an image path, or the keyword "samarth" / "teqip" for drawn marks. */
  items: { name: string; status: string; logo: string }[];
}

export interface MetricCard {
  value: string;
  label: string;
  icon?: IconName;
  trend?: string;
  note?: string;
}

export interface MetricCardsData extends PanelHeading {
  items: MetricCard[];
}

export interface InsightItem {
  title: string;
  text: string;
  highlight?: boolean;
  link?: string;
}

export interface InsightsData extends PanelHeading {
  badge: string;
  items: InsightItem[];
}

export interface FunnelData extends PanelHeading {
  stages: { label: string; value: string; percent: string; color: string }[];
}

export interface QuickAccessData extends PanelHeading {
  items: { label: string; icon: IconName; link: string }[];
}

export interface ActivityData extends PanelHeading {
  items: { title: string; detail: string; time: string }[];
}

export interface EventsData extends PanelHeading {
  items: { day: string; month: string; title: string; time: string; location: string; tone: 'orange' | 'blue' }[];
}

/** Response of GET /api/dashboard/summary (read-only aggregates from the university database). */
export interface DashboardSummary {
  source: 'database';
  generatedAt: string;
  /** Session year whose PU_<year> database supplied the figures; null for the main database. */
  year?: string | null;
  /** Latest result session, e.g. "2025-26". */
  resultSession: string | null;
  stats: {
    totalStudents: number;
    affiliatedColleges: number;
    newColleges: number;
    collegeDistricts: number;
    facultyAndStaff: number;
    pendingApprovals: number;
    activeGrievances: number;
    examsInProgress: number;
    answerScripts: number;
    passedStudents: number;
    phdScholars: number;
  };
  /** Comparison values for the "vs last ..." trends. */
  previous: Partial<Record<keyof DashboardSummary['stats'], number>>;
  collegesByDistrict: { name: string; colleges: number }[];
  /** Students registered per session, oldest first. */
  enrollment: { session: string; students: number }[];
  passPercentage: { session: string; percent: number }[];
  grievanceTrend: { year: number; month: string; received: number; resolved: number }[];
  /** Received/resolved per calendar year for the last three years. */
  grievancesByYear?: { year: number; received: number; resolved: number }[];
  activity: { title: string; detail: string; at: string }[];
}

/** Response of GET /api/dashboard/enrollment-by-type — UG and PG students per session. */
export type EnrollmentByType = { session: string; ug: number; pg: number }[];

/** Response of GET /api/dashboard/details/:key — breakdown tables behind one stat card. */
export interface StatDetail {
  key: string;
  generatedAt: string;
  title: string;
  sections: { title: string; columns: string[]; rows: (string | number)[][] }[];
}

export type ExamStatusReason = 'noStudents' | 'examNotHeld' | 'practicalPending' | 'internalPending';

/** Response of GET /api/dashboard/exam-status — appeared vs online per affiliated college. */
export interface ExamStatus {
  generatedAt: string;
  session: string | null;
  totals: {
    colleges: number;
    online: number;
    pending: number;
    registered: number;
    appeared: number;
    collegesAppeared: number;
  };
  reasons: { key: ExamStatusReason; label: string; colleges: number }[];
  colleges: {
    code: string;
    name: string;
    district: string;
    registered: number;
    appeared: number;
    practical: number;
    internal: number;
    status: 'online' | 'pending';
    reasons: ExamStatusReason[];
  }[];
}

/** Response of GET /api/dashboard/course-status — online/pending course counts per college code. */
export interface CourseSummary {
  generatedAt: string;
  session: string;
  /** A course stage counts as done at this share of its students. */
  donePercent: number;
  colleges: Record<string, { total: number; online: number; pending: number }>;
}

/** One course + semester of a college, from GET /api/dashboard/course-status/:code. */
export interface CourseStatusRow {
  course: string;
  semester: string;
  exam: string;
  students: number;
  theory: number;
  /** null when the course has no practical (no college uploaded any). */
  practical: number | null;
  internal: number | null;
  result: number;
  status: 'online' | 'pending';
  reasons: string[];
}

export interface CollegeCourses {
  code: string;
  session: string;
  donePercent: number;
  reasons: Record<string, string>;
  courses: CourseStatusRow[];
}

export interface DashboardData {
  university: { shortName: string; subtitle: string; logo: string };
  header: HeaderData;
  navigation: NavItem[];
  stats: StatCard[];
  digitalEvaluation: { title: string; metrics: EvaluationMetric[] };
  feeCollection: FeeCollectionData;
  affiliatedColleges: AffiliatedCollegesData;
  sparkline: number[];
  charts: {
    enrollment: BarChartData;
    examResults: BarChartData;
    grievances: BarChartData;
  };
  screen2: {
    researchQuality: ResearchQualityData;
    facultyDevelopment: FacultyDevelopmentData;
    integrations: IntegrationsData;
    communication: MetricCardsData;
    rti: MetricCardsData;
    aiInsights: InsightsData;
    funnel: FunnelData;
    quickAccess: QuickAccessData;
  };
  screen3: {
    activity: ActivityData;
    events: EventsData;
  };
}
