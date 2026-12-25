import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, ChangeDetectorRef, Component, computed, ElementRef, HostListener, inject, linkedSignal, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { environment } from '../../../../environments/environment';
import { EchartDirective } from '../../components/echart/echart.directive';
import { IconComponent } from '../../components/icon/icon.component';
import { PagerComponent } from '../../components/pager/pager.component';
import { printResultDocument, renderChartForPrint, resultPrintHtml, type RenderSize, type ResultPrintData } from '../../components/result-print';
import type { IconName } from '../../dashboard.models';

type ChartType = 'bar' | 'column';
type CampusType = 'campus' | 'college' | 'unmapped';
type CampusMode = 'separate' | 'together' | 'campus' | 'college';
type ViewMode = 'date' | 'centre';
type TabKey = 'evaluation' | 'result' | 'college' | 'centres' | 'copies';
type ResultView = 'program' | 'subject';

interface Metrics {
  received: number;
  flapScanned: number;
  allotted: number;
  checked: number;
  awardScanned: number;
}

interface ReportRow extends Metrics {
  examDate: string | null;
  nodalCentreCode: string;
  nodalCentre: string | null;
  examCentreCode: string;
  examCentre: string | null;
  type: CampusType;
}

interface ResultRow extends Metrics {
  program: string;
  level: string;
  semester: string;
  paperCode: string;
  paperName: string | null;
  subject: string | null;
  type: CampusType;
}

interface CollegeRow {
  collegeCode: string;
  collegeName: string;
  type: CampusType;
  examCentreCode: string;
  examCentre: string | null;
  nodalCentreCode: string;
  students: number;
  male: number;
  female: number;
}

/** One block of a sheet: a titled group, or the whole list. The label, when set, gets a subtotal line. */
interface SheetGroup {
  title: string | null;
  label: string | null;
  rows: Cell[][];
}

interface NodalReporting {
  nodalCentreCode: string;
  total: number;
  reporting: number;
  pending: number;
}

interface PendingCentre {
  nodalCentreCode: string;
  examCentreCode: string;
  examCentre: string | null;
}

interface CopiesRow {
  examDate: string | null;
  nodalCentreCode: string;
  nodalCentre: string | null;
  examCentreCode: string;
  examCentre: string | null;
  type: CampusType;
  online: number;
  present: number;
  received: number;
}

interface CopiesTableRow extends CopiesRow {
  key: string;
  gap: number;
  receivedPct: number;
}

interface ReportResponse {
  loadedAt: string;
  sessionId: number;
  examDates: string[];
  nodalCentres: { code: string; name: string | null }[];
  totals: Metrics;
  rows: ReportRow[];
  result: ResultRow[];
  colleges: CollegeRow[];
  copiesReceived: CopiesRow[];
  centresReporting: {
    mappedTotal: number;
    mappedReporting: number;
    unmappedTotal: number;
    unmappedReporting: number;
    nodals: NodalReporting[];
    pendingCentres: PendingCentre[];
  };
}

interface TableRow {
  key: string;
  label: string;
  sub: string | null;
  type: CampusType;
  typeLabel: string;
  metrics: Metrics;
  checkedPct: number | null;
  awardPct?: number | null;
}

interface EvalGroup {
  key: string;
  title: string;
  totalLabel: string;
  rows: TableRow[];
  totals: Metrics;
  checkedPct: number | null;
}

interface Kpi {
  key: string;
  label: string;
  value: number;
  pct: number | null;
  tone: string;
  note: string;
}

/** One course and semester: students who passed, failed, were absent, and have no marks yet. */
interface RaSummaryRow {
  courseId: number;
  course: string;
  type: string;
  semNo: string;
  total: number;
  pass: number;
  fail: number;
  absent: number;
  pending: number;
  passPct: number | null;
}

interface RaSummaryResponse {
  loadedAt: string;
  rows: RaSummaryRow[];
}

interface RaCourse {
  courseId: number;
  course: string;
  type: string;
}

/** One paper: its students in each band. Band order: Absent / UFM is separate; then pass line to 50, 50-60, 60-75, 75 and above. */
interface RaPaper {
  code: string;
  title: string;
  subject: string;
  absent: number;
  pending: number;
  bands: number[];
  total: number;
  minTh: number | null;
}

interface RaAnalysis {
  loadedAt: string;
  courseId: number;
  semNo: string;
  papers: RaPaper[];
  aggregate: { absent: number; pending: number; bands: number[]; total: number; minPct: number | null };
}

/** One college row of the portal's College Wise Result. A null code is students not in Student_Data. */
interface RaCollege {
  collegeCode: string | null;
  collegeName: string;
  students: number;
  pass: number;
  fail: number;
  absent: number;
}

/** One student in a college list, with the marks of each paper by paper code. */
interface RaStudent {
  rollNo: string;
  name: string;
  copyCodes: string;
  result: string;
  papers: Record<string, number | string>;
}

type RaBand = 'all' | 'pass' | 'fail' | 'absent';

const RA_BAND_LABEL: Record<RaBand, string> = { all: 'All students', pass: 'Pass', fail: 'Fail', absent: 'Absent / UFM' };

/** One student of a paper in one marks band, as the portal's list shows it. */
interface RaPaperStudent {
  rollNo: string;
  copyCode: string;
  name: string;
  collegeCode: string | null;
  collegeName: string;
  marks: number | null;
  marksText: string;
}

const METRIC_KEYS: (keyof Metrics)[] =['received', 'flapScanned', 'allotted', 'checked', 'awardScanned'];

const ZERO: Metrics = { received: 0, flapScanned: 0, allotted: 0, checked: 0, awardScanned: 0 };

const SERIES: { key: keyof Metrics; label: string; color: string }[] = [
  { key: 'received', label: 'Copies Coded', color: '#2685b7' },
  { key: 'flapScanned', label: 'Flap Scanned', color: '#7a4fd6' },
  { key: 'allotted', label: 'Allotted', color: '#ff8500' },
  { key: 'checked', label: 'Checked', color: '#379f8f' },
  { key: 'awardScanned', label: 'Award Scanned', color: '#e0a800' },
];

const TYPE_RANK: Record<CampusType, number> = { campus: 0, college: 1, unmapped: 2 };

const sumMetrics = (rows: Metrics[]): Metrics => {
  const out = { ...ZERO };
  for (const r of rows) for (const k of METRIC_KEYS) out[k] += r[k];
  return out;
};

const pct = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

const shortDate = (iso: string): string => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

/** Match the text on screen, and also a date typed with / or as yyyy-mm-dd. */
const matchesSearch = (haystack: string, raw: string): boolean => {
  const q = raw.trim().toLowerCase();
  if (!q) return true;
  const text = haystack.toLowerCase();
  if (text.includes(q)) return true;
  const iso = q.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) {
    const shown = `${iso[3].padStart(2, '0')}-${iso[2].padStart(2, '0')}-${iso[1]}`;
    if (text.includes(shown)) return true;
  }
  if (/^[\d./\-\s]+$/.test(q)) {
    const digits = (s: string) => s.replace(/\D/g, '');
    const qd = digits(q);
    return qd.length >= 2 && digits(text).includes(qd);
  }
  return false;
};

const typeLabel = (type: CampusType): string =>
  type === 'campus' ? 'Campus' : type === 'college' ? 'College' : 'Not mapped';

/** Short chart label: "CODE · Name", cut to `max` characters. The full name is in the tooltip. */
const chartName = (code: string, name: string, max: number): string => {
  const label = name ? `${code} · ${name}` : code;
  return label.length > max ? `${label.slice(0, max - 1)}…` : label;
};

const fmt = (n: number): string => n.toLocaleString('en-IN');

/** Chart tooltips otherwise print 158,521. Indian grouping is 1,58,521. */
const indianTooltipValue = (value: unknown): string => fmt(Number(value) || 0);

const UNIVERSITY_NAME = 'Veer Bahadur Singh Purvanchal University, Jaunpur';

/** A value in an exported sheet: text, or a number that can be totalled. */
type Cell = string | number;

/** One line of a sheet: a group title, a data row, a subtotal, or the Total. */
interface SheetLine {
  kind: 'group' | 'row' | 'sub' | 'total';
  cells: Cell[];
}

/** Everything the Excel file and the print sheet need for the active tab. */
interface SheetDoc {
  title: string;
  filters: string;
  asOf: string;
  header: Cell[];
  span: number;
  numCols: number[];
  lines: SheetLine[];
}

const TAB_TITLE: Record<TabKey, string> = {
  evaluation: 'Evaluation Status',
  result: 'Result Analysis',
  college: 'College Wise Students at Exam Centre',
  centres: 'Centres Reporting at Nodal Centre',
  copies: 'Copies Received at Nodal Centre',
};

/** File name stem for the Excel download, as the portal names its exports. */
const TAB_FILE: Record<TabKey, string> = {
  evaluation: 'EvaluationStatus',
  result: 'ResultAnalysis',
  college: 'CollegeWiseStudentsatExamCentre',
  centres: 'CentresReportingatNodalCentre',
  copies: 'CopiesReceivedatNodalCentre',
};

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Columns that hold the label: everything before the first number column. */
const spanOf = (header: Cell[], numCols: number[]): number =>
  numCols.length ? Math.min(...numCols) : header.length;

/** Group titles, data rows, subtotals and the Total line, in the portal's order. */
const buildLines = (header: Cell[], groups: SheetGroup[], numCols: number[]): SheetLine[] => {
  const span = spanOf(header, numCols);
  const sums = (rows: Cell[][]): Cell[] =>
    header.slice(span).map((_, k) => {
      const j = span + k;
      if (!numCols.includes(j)) return '';
      return rows.reduce<number>((t, r) => t + (typeof r[j] === 'number' ? (r[j] as number) : 0), 0);
    });
  const lines: SheetLine[] = [];
  for (const g of groups) {
    if (g.title) lines.push({ kind: 'group', cells: [g.title] });
    for (const r of g.rows) lines.push({ kind: 'row', cells: r });
    if (g.label) lines.push({ kind: 'sub', cells: [g.label, ...sums(g.rows)] });
  }
  lines.push({ kind: 'total', cells: ['Total', ...sums(groups.flatMap((g) => g.rows))] });
  return lines;
};

/** Print styles for the sheet. Only the sheet is shown while printing. */
const PRINT_CSS = `
@page { size: A4 landscape; margin: 10mm; }
#er-print-host { display: none; }
@media print {
  body > *:not(#er-print-host) { display: none !important; }
  #er-print-host { display: block !important; color: #000; font-family: Arial, Helvetica, sans-serif; }
  #er-print-host table { width: 100%; border-collapse: collapse; font-size: 10px; }
  #er-print-host .sheet-title { margin-bottom: 8px; }
  #er-print-host .sheet-title td { border: 0; padding: 0 0 4px; }
  #er-print-host .sheet td, #er-print-host .sheet th { border: 1px solid #666; padding: 3px 5px; text-align: left; vertical-align: top; }
  #er-print-host .sheet th { background: #eaf3fa; }
  #er-print-host .sheet .num { text-align: right; }
  html, body { height: auto !important; overflow: visible !important; }
  #er-print-host * { max-height: none !important; overflow: visible !important; }
  #er-print-host div, #er-print-host section, #er-print-host article { height: auto !important; min-height: 0 !important; }
  #er-print-host .ra-modal { display: none !important; }
  #er-print-host img { max-width: 100%; height: auto; page-break-inside: avoid; }
  #er-print-host .kpi, #er-print-host .pf-stat { page-break-inside: avoid; }
  #er-print-host h2, #er-print-host h3, #er-print-host h4 { page-break-after: avoid; }
  #er-print-host thead { display: table-header-group; }
  #er-print-host tr { page-break-inside: avoid; }
}`;

/** "dd-MM-yyyy hh:mm AM/PM", as the portal prints it. */
const reportStamp = (iso: string): string => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  const h = d.getHours();
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(h % 12 || 12)}:${p(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
};

/** The name from the database often starts with the code ("601 - TILAKDHARI..."). Drop that copy so the code shows once. */
const bareName = (code: string, name: string): string => {
  let n = (name ?? '').trim();
  if (code && n.startsWith(code)) n = n.slice(code.length).replace(/^\s*[-·:]\s*/, '');
  return n;
};

const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch);

/** Icon for each KPI card, by KPI key. */
const KPI_ICONS: Record<string, IconName> = {
  students: 'users',
  colleges: 'graduation-cap',
  campus: 'landmark',
  centres: 'map-pin',
  total: 'map-pin',
  received: 'clipboard-check',
  flapScanned: 'file-text',
  allotted: 'network',
  checked: 'square-check',
  awardScanned: 'circle-check',
  stillToCheck: 'clock',
  nodals: 'grid-squares',
  reporting: 'circle-check',
  pending: 'clock',
  online: 'messages',
  present: 'users',
};

/** Donut slices from the theme's blue / teal tokens. Others is the pale panel colour. */
const CENTRE_PALETTE = ['#174999', '#2685b7', '#379f8f', '#5078b7', '#28465d', '#0049c7', '#8ea9c4', '#107eff', '#3f5474', '#a8bbc9'];
const OTHERS_COLOR = '#dce6ee';

/** One clearly different colour per paper in Result Analysis. */
const PAPER_PALETTE = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#4f46e5', '#0d9488', '#a16207'];

/** Choices for how many bars a chart shows. 0 means all. */
const CHART_LIMITS = [
  { value: 10, label: 'Top 10' },
  { value: 15, label: 'Top 15' },
  { value: 25, label: 'Top 25' },
  { value: 0, label: 'All' },
];

/** Portal group titles when Campus / College are shown separately. */
const groupTitle = (type: CampusType): string =>
  type === 'campus' ? 'Campus' : type === 'college' ? 'Colleges' : 'Student not found';

const groupTotalLabel = (type: CampusType): string => `Total ${groupTitle(type)}`;

const campusCaption = (mode: CampusMode): string => {
  switch (mode) {
    case 'separate':
      return 'campus and colleges separate';
    case 'together':
      return 'campus and colleges together';
    case 'campus':
      return 'campus only';
    default:
      return 'colleges only';
  }
};

const passesCampus = (type: CampusType, mode: CampusMode): boolean => {
  if (mode === 'campus') return type === 'campus';
  if (mode === 'college') return type === 'college';
  return true;
};

const CAMPUS_OPTIONS: { value: CampusMode; label: string }[] = [
  { value: 'separate', label: 'Both, separate' },
  { value: 'together', label: 'Both, together' },
  { value: 'campus', label: 'Campus only' },
  { value: 'college', label: 'College only' },
];

/** Evaluation Report — copy status, results, college students, centre reporting and copies received (read-only). */
@Component({
  selector: 'app-evaluation-report',
  imports: [RouterLink, FormsModule, DecimalPipe, DatePipe, EchartDirective, PagerComponent, IconComponent],
  templateUrl: './evaluation-report.component.html',
  styleUrl: './evaluation-report.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EvaluationReportComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);

  protected readonly data = signal<ReportResponse | null>(null);
  protected readonly loading = signal(true);
  /** True while a fresh database read is replacing the counts already on screen. */
  protected readonly updating = signal(false);
  private loadSeq = 0;
  protected readonly error = signal('');
  protected readonly campusOptions = CAMPUS_OPTIONS;

  protected readonly tabs: { key: TabKey; label: string }[] = [
    { key: 'evaluation', label: 'Evaluation Status' },
    { key: 'result', label: 'Result Status' },
    { key: 'college', label: 'College Wise Students at Exam Centre' },
    { key: 'centres', label: 'Centres Reporting at Nodal Centre' },
    { key: 'copies', label: 'Copies Received at Nodal Centre' },
  ];
  protected readonly activeTab = signal<TabKey>('evaluation');

  // Evaluation Status filters
  protected readonly examDate = signal('');
  protected readonly nodal = signal('');
  protected readonly campusMode = signal<CampusMode>('separate');
  protected readonly view = signal<ViewMode>('date');

  // Result Status filters
  protected readonly resultProgram = signal('');
  protected readonly resultSemester = signal('');
  protected readonly resultCampus = signal<CampusMode>('separate');
  protected readonly resultView = signal<ResultView>('program');

  // College Wise filters
  protected readonly collegeNodal = signal('');
  protected readonly collegeCampus = signal<CampusMode>('separate');

  // Centres Reporting filter
  protected readonly centresNodal = signal('');

  // Copies Received filters. Default view is exam centre wise, matching the report.
  protected readonly copiesDate = signal('');
  protected readonly copiesNodal = signal('');
  protected readonly copiesCampus = signal<CampusMode>('separate');
  protected readonly copiesView = signal<ViewMode>('centre');
  protected readonly copiesSearch = signal('');

  // Chart size controls
  protected readonly chartLimits = CHART_LIMITS;
  protected readonly centreTop = signal(15);
  protected readonly centreChartType = signal<ChartType>('bar');
  protected readonly resultChartType = signal<ChartType>('bar');
  protected readonly resultTop = signal(10);

  // ---------- Result Analysis: the portal's report, bands per paper and the student aggregate ----------

  protected readonly raCourses = signal<RaCourse[]>([]);
  protected readonly raCourseId = signal<number | null>(null);
  protected readonly raSemesters = signal<string[]>([]);
  protected readonly raSem = signal('');
  protected readonly ra = signal<RaAnalysis | null>(null);
  protected readonly raLoading = signal(false);
  protected readonly raError = signal('');
  /** Typed text that narrows the course list. */
  protected readonly raCourseQuery = signal('');
  private raSeq = 0;

  /** Courses matching the typed text. The selected course always stays in the list. */
  protected readonly raCourseOptions = computed(() => {
    const q = this.raCourseQuery().trim();
    const selected = this.raCourseId();
    return this.raCourses().filter((c) => c.courseId === selected || !q || matchesSearch(`${c.course} ${c.type}`, q));
  });

  /** Course dropdown: a button that opens a panel with its own search box. */
  protected readonly raCourseOpen = signal(false);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);

  protected readonly raCourseLabel = computed(() => {
    const c = this.raCourses().find((x) => x.courseId === this.raCourseId());
    return c ? `${c.course}${c.type ? ` (${c.type})` : ''}` : 'Choose a course';
  });

  protected toggleRaCourse(): void {
    this.raCourseOpen.update((open) => !open);
  }

  protected pickRaCourse(courseId: number): void {
    this.raCourseOpen.set(false);
    this.raCourseQuery.set('');
    this.selectRaCourse(courseId);
  }

  /** Clicking anywhere outside the course dropdown closes it. */
  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: Event): void {
    if (this.raCourseOpen() && !this.host.nativeElement.contains(event.target as Node)) {
      this.raCourseOpen.set(false);
    }
  }

  /** Opening the Result Status tab loads the course list once. */
  protected selectTab(key: TabKey): void {
    this.activeTab.set(key);
    if (key === 'result') {
      if (!this.raCourses().length && !this.raLoading()) this.loadRaCourses();
      // The course-wise pass and fail table loads by itself when the tab opens.
      if (!this.raSummary() && !this.raSummaryBuilding()) this.loadRaSummary();
    }
  }

  private raUrl(params: Record<string, string>): string {
    const query = new URLSearchParams(params).toString();
    return `${environment.apiUrl}/dashboard/result-analysis${query ? `?${query}` : ''}`;
  }

  private raFail(message: string): void {
    this.raError.set(message);
    this.raLoading.set(false);
  }

  private loadRaCourses(): void {
    this.raLoading.set(true);
    this.raError.set('');
    this.http.get<{ courses: RaCourse[] }>(this.raUrl({})).subscribe({
      next: (res) => {
        this.raCourses.set(res.courses);
        const first = res.courses[0];
        if (first) this.selectRaCourse(first.courseId);
        else this.raLoading.set(false);
      },
      error: () => this.raFail('Result analysis is not available right now. Please try again.'),
    });
  }

  protected selectRaCourse(courseId: number): void {
    this.raCourseId.set(courseId);
    this.raSem.set('');
    this.raSemesters.set([]);
    this.ra.set(null);
    this.raLoading.set(true);
    this.raError.set('');
    this.http.get<{ semesters: string[] }>(this.raUrl({ courseId: String(courseId) })).subscribe({
      next: (res) => {
        this.raSemesters.set(res.semesters);
        const sem = res.semesters.includes('3') ? '3' : (res.semesters[0] ?? '');
        if (sem) this.selectRaSem(sem);
        else this.raLoading.set(false);
      },
      error: () => this.raFail('Result analysis is not available right now. Please try again.'),
    });
  }

  protected selectRaSem(sem: string): void {
    this.raSem.set(sem);
    this.loadRa();
  }

  /** Search: loads the paper bands and the aggregate for the chosen course and semester. */
  protected loadRa(fresh = false): void {
    const courseId = this.raCourseId();
    const sem = this.raSem();
    if (!courseId || !sem) return;
    const seq = ++this.raSeq;
    this.raLoading.set(true);
    this.raError.set('');
    const params: Record<string, string> = { courseId: String(courseId), sem };
    if (fresh) params['fresh'] = '1';
    // Search also refreshes the pass and fail table, so both show the same numbers.
    if (fresh && !this.raSummaryBuilding()) this.loadRaSummary(true);
    this.loadRaColleges(courseId, sem);
    this.http.get<RaAnalysis>(this.raUrl(params)).subscribe({
      next: (res) => {
        if (seq !== this.raSeq) return;
        this.ra.set(res);
        this.raLoading.set(false);
      },
      error: () => {
        if (seq === this.raSeq) this.raFail('Result analysis is not available right now. Please try again.');
      },
    });
  }

  /** Pass line for the paper bands: MIN_TH in semester 1 and 3, otherwise 40. */
  protected readonly raPass = computed(() => this.ra()?.papers.find((p) => (p.minTh ?? 0) > 0)?.minTh ?? 40);

  protected readonly raPaperLabels = computed(() => {
    const p = this.raPass();
    return ['Absent / UFM', `0 – ${p}`, `${p} – 50`, '50 – 60', '60 – 75', '75 & above'];
  });

  /** Aggregate bands are percentages of full marks; the pass line is 40% unless MIN_TH applies. */
  protected readonly raAggLabels = computed(() => {
    const p = Math.round((this.ra()?.aggregate.minPct ?? 40) * 10) / 10;
    return ['Absent / UFM', `0 – ${p}%`, `${p} – 50%`, '50 – 60%', '60 – 75%', '75 & above'];
  });

  // ---------- Course-wise pass and fail, from the student aggregate of every course and semester ----------

  protected readonly raSummary = signal<RaSummaryRow[] | null>(null);
  protected readonly raSummaryBuilding = signal(false);
  protected readonly raSummaryProgress = signal({ done: 0, total: 0 });
  protected readonly raSummaryError = signal('');

  /** Rows of the course selected above, one per semester. */
  protected readonly raSummaryForCourse = computed(() => {
    const id = this.raCourseId();
    const sem = this.raSem();
    return (this.raSummary() ?? []).filter((r) => r.courseId === id && (!sem || r.semNo === sem));
  });

  protected readonly raSummaryTotals = computed(() => {
    const rows = this.raSummaryForCourse();
    const sum = (f: (r: RaSummaryRow) => number) => rows.reduce((t, r) => t + f(r), 0);
    const total = sum((r) => r.total);
    const pass = sum((r) => r.pass);
    return {
      total,
      pass,
      fail: sum((r) => r.fail),
      absent: sum((r) => r.absent),
      pending: sum((r) => r.pending),
      passPct: total ? Math.round((pass / total) * 1000) / 10 : null,
    };
  });

  // ---------- College wise result: the portal's table, and the roll numbers behind each count ----------

  protected readonly raColleges = signal<RaCollege[] | null>(null);
  protected readonly raCollegesLoading = signal(false);
  protected readonly raCollegesError = signal('');
  private raCollegeSeq = 0;
  private raStudentSeq = 0;
  /** The college and band whose roll numbers are open, or null when closed. */
  protected readonly raStudentsOpen = signal<{ kind: 'college' | 'paper'; title: string; label: string } | null>(null);
  protected readonly raPaperStudents = signal<RaPaperStudent[]>([]);
  protected readonly raPaperStudentRows = computed(() => {
    const q = this.raStudentQuery().trim();
    return this.raPaperStudents().filter((s) => !q || matchesSearch(`${s.rollNo} ${s.copyCode} ${s.name}`, q));
  });
  protected readonly raStudents = signal<RaStudent[]>([]);
  protected readonly raStudentsLoading = signal(false);
  protected readonly raStudentsError = signal('');
  protected readonly raStudentQuery = signal('');

  protected readonly raCollegeTotals = computed(() => {
    const rows = this.raCollegeFiltered();
    const sum = (f: (r: RaCollege) => number) => rows.reduce((t, r) => t + f(r), 0);
    return {
      students: sum((r) => r.students),
      pass: sum((r) => r.pass),
      fail: sum((r) => r.fail),
      absent: sum((r) => r.absent),
    };
  });

  /** The college table is paged, 25 rows at a time by default, like the other tables of the report. */
  protected readonly raCollegeSearch = signal('');
  /** College rows matching the search box (college code or name). */
  protected readonly raCollegeFiltered = computed(() => {
    const q = this.raCollegeSearch().trim();
    return (this.raColleges() ?? []).filter((c) => !q || matchesSearch(`${c.collegeCode ?? ''} ${c.collegeName}`, q));
  });
  /** Whether the suggestion list under the college box is open. */
  protected readonly raCollegeSuggestOpen = signal(false);
  /** Colleges whose code or name matches the typed text, at most eight. */
  protected readonly raCollegeSuggestions = computed(() => {
    const q = this.raCollegeSearch().trim();
    if (!q) return [];
    return (this.raColleges() ?? []).filter((c) => matchesSearch(`${c.collegeCode ?? ''} ${c.collegeName}`, q)).slice(0, 8);
  });

  protected onCollegeTyped(text: string): void {
    this.raCollegeSearch.set(text);
    this.raCollegeSuggestOpen.set(true);
  }

  /** Picks a suggestion: its code goes into the box and the table follows it. */
  protected pickCollege(event: MouseEvent, c: RaCollege): void {
    event.preventDefault();
    this.raCollegeSearch.set(c.collegeCode ?? c.collegeName);
    this.raCollegeSuggestOpen.set(false);
  }

  /** Enter picks the first suggestion. */
  protected onCollegeEnter(event: Event): void {
    const first = this.raCollegeSuggestions()[0];
    if (!first) return;
    event.preventDefault();
    this.raCollegeSearch.set(first.collegeCode ?? first.collegeName);
    this.raCollegeSuggestOpen.set(false);
  }

  protected readonly raCollegePage = linkedSignal({ source: () => this.raCollegeFiltered(), computation: () => 0 });
  protected readonly raCollegePageRows = computed(() => {
    const rows = this.raCollegeFiltered();
    const size = this.pageSize();
    const start = this.raCollegePage() * size;
    return rows.slice(start, start + size);
  });

  /** Rows of the open list, narrowed by the search box. */
  protected readonly raStudentRows = computed(() => {
    const q = this.raStudentQuery().trim();
    return this.raStudents().filter((s) => !q || matchesSearch(`${s.rollNo} ${s.copyCodes} ${s.name}`, q));
  });

  private loadRaColleges(courseId: number, sem: string): void {
    const seq = ++this.raCollegeSeq;
    this.raCollegesLoading.set(true);
    this.raCollegesError.set('');
    this.http
      .get<{ rows: RaCollege[] }>(`${environment.apiUrl}/dashboard/result-analysis/colleges`, { params: { courseId: String(courseId), sem } })
      .subscribe({
        next: (res) => {
          if (seq !== this.raCollegeSeq) return;
          this.raColleges.set(res.rows);
          this.raCollegesLoading.set(false);
        },
        error: () => {
          if (seq !== this.raCollegeSeq) return;
          this.raCollegesError.set('College wise result is not available right now. Please try again.');
          this.raCollegesLoading.set(false);
        },
      });
  }

  /** Opens the roll numbers behind one count of the college table. */
  protected openStudents(row: RaCollege, band: RaBand): void {
    const college = row.collegeCode ?? 'NONE';
    this.raStudentsOpen.set({ kind: 'college', title: row.collegeName, label: RA_BAND_LABEL[band] });
    this.raStudents.set([]);
    this.raStudentQuery.set('');
    this.raStudentsError.set('');
    const courseId = this.raCourseId();
    const sem = this.raSem();
    if (!courseId || !sem) return;
    const seq = ++this.raStudentSeq;
    this.raStudentsLoading.set(true);
    this.http
      .get<{ students: RaStudent[] }>(`${environment.apiUrl}/dashboard/result-analysis/college-students`, {
        params: { courseId: String(courseId), sem, college, band },
      })
      .subscribe({
        next: (res) => {
          if (seq !== this.raStudentSeq) return;
          this.raStudents.set(res.students);
          this.raStudentsLoading.set(false);
        },
        error: () => {
          if (seq !== this.raStudentSeq) return;
          this.raStudentsError.set('The roll numbers are not available right now. Please try again.');
          this.raStudentsLoading.set(false);
        },
      });
  }

  /** Opens the students of one paper in one marks band: 0 = absent / UFM, 1..5 = the ranges of the table, 6 = all. */
  protected openPaperStudents(paper: RaPaper, band: number): void {
    const label = band === 6 ? 'All students' : (this.raPaperLabels()[band] ?? '');
    this.raStudentsOpen.set({ kind: 'paper', title: `${paper.code} · ${paper.title}`, label });
    this.raPaperStudents.set([]);
    this.raStudentQuery.set('');
    this.raStudentsError.set('');
    const courseId = this.raCourseId();
    const sem = this.raSem();
    if (!courseId || !sem) return;
    const seq = ++this.raStudentSeq;
    this.raStudentsLoading.set(true);
    this.http
      .get<{ students: RaPaperStudent[] }>(`${environment.apiUrl}/dashboard/result-analysis/paper-students`, {
        params: { courseId: String(courseId), sem, paper: paper.code, band: String(band) },
      })
      .subscribe({
        next: (res) => {
          if (seq !== this.raStudentSeq) return;
          this.raPaperStudents.set(res.students);
          this.raStudentsLoading.set(false);
        },
        error: () => {
          if (seq !== this.raStudentSeq) return;
          this.raStudentsError.set('The students are not available right now. Please try again.');
          this.raStudentsLoading.set(false);
        },
      });
  }

  protected closeStudents(): void {
    this.raStudentsOpen.set(null);
  }

  protected passPctText(p: number | null): string {
    return p === null ? '—' : `${p.toFixed(1)}%`;
  }

  /** The first load builds the table in the background; the page checks back until it is ready. */
  protected loadRaSummary(fresh = false): void {
    this.raSummaryBuilding.set(true);
    this.raSummaryError.set('');
    const url = `${environment.apiUrl}/dashboard/result-analysis/summary${fresh ? '?fresh=1' : ''}`;
    this.http
      .get<RaSummaryResponse & { building?: boolean; done?: number; total?: number }>(url, { observe: 'response' })
      .subscribe({
        next: (res) => {
          const body = res.body;
          if (res.status === 202 || !body?.rows) {
            this.raSummaryProgress.set({ done: body?.done ?? 0, total: body?.total ?? 0 });
            setTimeout(() => this.loadRaSummary(), 4000);
            return;
          }
          this.raSummary.set(body.rows);
          this.raSummaryBuilding.set(false);
        },
        error: (err: { status?: number }) => {
          // The server may be restarting; try again shortly instead of failing.
          const status = err?.status ?? 0;
          if (status === 0 || status === 502 || status === 503 || status === 504) {
            setTimeout(() => this.loadRaSummary(), 5000);
            return;
          }
          this.raSummaryBuilding.set(false);
          this.raSummaryError.set('Course-wise table is not available right now. Please try again.');
        },
      });
  }

  protected raSubtitle(): string {
    const a = this.ra();
    const course = this.raCourses().find((c) => c.courseId === this.raCourseId());
    if (!a || !course) return 'Marks bands for each paper, and the student aggregate, for one course and semester.';
    return `${course.course} · Semester ${a.semNo} · Data as on ${reportStamp(a.loadedAt)}`;
  }

  protected raColor(index: number): string {
    return PAPER_PALETTE[index % PAPER_PALETTE.length];
  }

  protected paperCells(p: RaPaper): number[] {
    return [p.absent, ...p.bands];
  }

  /** Students per band for each paper, one line per paper. */
  protected readonly raPaperChartOptions = computed<EChartsOption>(() => {
    const papers = this.ra()?.papers ?? [];
    const labels = this.raPaperLabels();
    return {
      tooltip: { trigger: 'axis', confine: true, axisPointer: { type: 'line' } },
      legend: { type: 'scroll', top: 0, textStyle: { fontSize: 11 } },
      grid: { left: 8, right: 16, top: 56, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: labels, axisLabel: { fontSize: 11, color: '#627486' } },
      yAxis: {
        type: 'value',
        name: 'No. of students',
        nameTextStyle: { fontSize: 11, color: '#627486' },
        axisLabel: { fontSize: 11, color: '#627486', formatter: (v: number) => fmt(v) },
        splitLine: { lineStyle: { color: '#e2eaf0' } },
      },
      series: papers.map((p, i) => {
        const color = PAPER_PALETTE[i % PAPER_PALETTE.length];
        return {
          name: `${p.code} · ${p.title}`,
          type: 'line' as const,
          smooth: false,
          symbolSize: 7,
          itemStyle: { color },
          lineStyle: { color, width: 2 },
          data: this.paperCells(p),
        };
      }),
    };
  });

  /** Student count vs total aggregate percentage: students per aggregate band, with their share. */
  protected readonly raAggChartOptions = computed<EChartsOption>(() => {
    const agg = this.ra()?.aggregate;
    const total = agg?.total ?? 0;
    const values = agg ? [agg.absent, ...agg.bands] : [0, 0, 0, 0, 0, 0];
    return {
      tooltip: { trigger: 'axis', confine: true, axisPointer: { type: 'shadow' } },
      grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: this.raAggLabels(), axisLabel: { fontSize: 11, color: '#627486' } },
      yAxis: {
        type: 'value',
        name: 'No. of students',
        nameTextStyle: { fontSize: 11, color: '#627486' },
        axisLabel: { fontSize: 11, color: '#627486', formatter: (v: number) => fmt(v) },
        splitLine: { lineStyle: { color: '#e2eaf0' } },
      },
      series: [
        {
          name: 'Students',
          type: 'bar',
          barMaxWidth: 64,
          itemStyle: { color: '#2685b7', borderRadius: [4, 4, 0, 0] },
          label: {
            show: true,
            position: 'top',
            fontSize: 11,
            formatter: (p: { value: unknown }) => {
              const v = Number(p.value);
              return total ? `${fmt(v)} (${((v / total) * 100).toFixed(1)}%)` : fmt(v);
            },
          },
          data: values,
        },
      ],
    };
  });
  protected readonly copiesTop = signal(10);

  protected kpiIcon(key: string): IconName {
    return KPI_ICONS[key] ?? 'bar-chart';
  }
  /** Phones get short chart labels. */
  protected readonly narrow = signal(typeof window !== 'undefined' && window.innerWidth < 640);

  @HostListener('window:resize')
  protected onResize(): void {
    this.narrow.set(window.innerWidth < 640);
  }

  // ---------- Evaluation Status ----------

  private readonly filtered = computed<ReportRow[]>(() => {
    const report = this.data();
    if (!report) return [];
    const date = this.examDate();
    const nodal = this.nodal();
    const mode = this.campusMode();
    return report.rows.filter((r) => {
      if (date && r.examDate !== date) return false;
      if (nodal && r.nodalCentreCode !== nodal) return false;
      return passesCampus(r.type, mode);
    });
  });

  protected readonly totals = computed<Metrics>(() => sumMetrics(this.filtered()));

  protected readonly evalTableTotals = computed<Metrics>(() =>
    sumMetrics(this.evalGroups().flatMap((g) => g.rows.map((r) => r.metrics)))
  );

  protected readonly evalTableCheckedPct = computed<number | null>(() =>
    pct(this.evalTableTotals().checked, this.evalTableTotals().received)
  );

  protected readonly kpis = computed<Kpi[]>(() => {
    const t = this.totals();
    const coded = t.received;
    return [
      { key: 'received', label: 'Copies Coded', value: t.received, pct: null, tone: 'blue', note: 'coded with a lot no' },
      { key: 'flapScanned', label: 'Flap Scanned', value: t.flapScanned, pct: pct(t.flapScanned, coded), tone: 'violet', note: '% of coded' },
      { key: 'allotted', label: 'Allotted', value: t.allotted, pct: pct(t.allotted, coded), tone: 'orange', note: '% of coded' },
      { key: 'checked', label: 'Checked', value: t.checked, pct: pct(t.checked, coded), tone: 'teal', note: '% of coded' },
      { key: 'awardScanned', label: 'Award Scanned', value: t.awardScanned, pct: pct(t.awardScanned, coded), tone: 'gold', note: '% of coded' },
    ];
  });

  /** Copies by exam date: rows without an exam date are left out of the chart, as in the portal. */
  protected readonly chartOptions = computed<EChartsOption>(() => {
    const rows = this.filtered().filter((r) => r.examDate);
    const dates = [...new Set(rows.map((r) => r.examDate as string))].sort();
    const byDate = new Map<string, Metrics>(dates.map((d) => [d, { ...ZERO }]));
    for (const r of rows) {
      const bucket = byDate.get(r.examDate as string);
      if (!bucket) continue;
      for (const k of METRIC_KEYS) bucket[k] += r[k];
    }
    return {
      tooltip: { trigger: 'axis', confine: true, valueFormatter: indianTooltipValue },
      legend: { top: 0, itemHeight: 10, textStyle: { fontSize: 11 } },
      grid: { left: 64, right: 16, top: 40, bottom: 36 },
      xAxis: { type: 'category', data: dates.map(shortDate), axisLabel: { fontSize: 10, hideOverlap: true } },
      yAxis: {
        type: 'value',
        axisLabel: { fontSize: 10, formatter: (v: number) => v.toLocaleString('en-IN') },
        splitLine: { lineStyle: { color: '#e2eaf0' } },
      },
      series: SERIES.map((s) => ({
        name: s.label,
        type: 'line',
        symbolSize: 5,
        lineStyle: { width: 2 },
        itemStyle: { color: s.color },
        data: dates.map((d) => byDate.get(d)?.[s.key] ?? 0),
      })),
    };
  });

  /** Date-wise or exam-centre-wise rows of the table. */
  protected readonly tableRows = computed<TableRow[]>(() => {
    const mode = this.campusMode();
    const separate = mode === 'separate';
    const byDate = this.view() === 'date';
    const groups = new Map<string, { sort: string; label: string; sub: string | null; type: CampusType; rows: ReportRow[] }>();

    for (const r of this.filtered()) {
      const base = byDate ? `d:${r.examDate ?? ''}` : `c:${r.nodalCentreCode}|${r.examCentreCode}`;
      const key = separate ? `${base}|${r.type}` : base;
      let group = groups.get(key);
      if (!group) {
        group = byDate
          ? {
              sort: `${r.examDate ?? '9999-99-99'}|${TYPE_RANK[r.type]}`,
              label: r.examDate ? shortDate(r.examDate) : 'No exam data',
              sub: null,
              type: r.type,
              rows: [],
            }
          : {
              sort: `${r.nodalCentreCode ? '0' : '1'}|${r.nodalCentreCode}|${r.examCentreCode}|${TYPE_RANK[r.type]}`,
              label: r.examCentre ?? (r.examCentreCode || 'Not in nodal centre list'),
              sub: r.nodalCentre,
              type: r.type,
              rows: [],
            };
        groups.set(key, group);
      }
      group.rows.push(r);
    }

    return [...groups.entries()]
      .sort((a, b) => a[1].sort.localeCompare(b[1].sort, undefined, { numeric: true }))
      .map(([key, g]) => {
        const metrics = sumMetrics(g.rows);
        return {
          key,
          label: g.label,
          sub: g.sub,
          type: g.type,
          typeLabel: mode === 'together' ? 'All' : typeLabel(g.type),
          metrics,
          checkedPct: pct(metrics.checked, metrics.received),
        };
      });
  });

  protected readonly tableSearch = signal('');
  protected readonly collapsedGroups = signal<Record<string, boolean>>({});
  protected readonly resultSearch = signal('');
  protected readonly collegeSearch = signal('');
  protected readonly centresSearch = signal('');
  protected readonly pendingSearch = signal('');

  /** Date-wise / centre-wise rows grouped like the portal: Campus, Colleges, Student not found. */
  protected readonly evalGroups = computed<EvalGroup[]>(() => {
    const q = this.tableSearch();
    const rows = this.tableRows().filter((r) => matchesSearch(`${r.label} ${r.sub ?? ''} ${r.typeLabel}`, q));
    if (this.campusMode() !== 'separate') {
      const totals = sumMetrics(rows.map((r) => r.metrics));
      return [
        {
          key: 'all',
          title: '',
          totalLabel: 'Total',
          rows,
          totals,
          checkedPct: pct(totals.checked, totals.received),
        },
      ];
    }
    const order: CampusType[] = ['campus', 'college', 'unmapped'];
    return order
      .map((type) => {
        const groupRows = rows.filter((r) => r.type === type);
        const totals = sumMetrics(groupRows.map((r) => r.metrics));
        return {
          key: type,
          title: groupTitle(type),
          totalLabel: groupTotalLabel(type),
          rows: groupRows,
          totals,
          checkedPct: pct(totals.checked, totals.received),
        };
      })
      .filter((g) => g.rows.length);
  });

  protected readonly evalVisibleCount = computed(() =>
    this.evalGroups().reduce((n, g) => n + g.rows.length, 0)
  );

  protected isGroupOpen(key: string): boolean {
    return !this.collapsedGroups()[key];
  }

  protected toggleGroup(key: string): void {
    this.collapsedGroups.update((open) => ({ ...open, [key]: !open[key] }));
  }

  protected jumpToGroup(key: string): void {
    this.collapsedGroups.update((open) => ({ ...open, [key]: false }));
    queueMicrotask(() => document.getElementById(`eval-group-${key}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }

  protected checkedBarTone(pctValue: number | null): string {
    if (pctValue == null || pctValue < 10) return 'low';
    if (pctValue >= 70) return 'high';
    return 'mid';
  }

  /** Portal title: Campus and colleges separate. */
  protected evalTableCaption(): string {
    const scope = this.view() === 'date' ? 'All exam dates' : 'exam centre wise';
    const campus =
      this.campusMode() === 'separate'
        ? 'Campus and colleges separate'
        : this.campusMode() === 'together'
          ? 'Campus and colleges together'
          : this.campusMode() === 'campus'
            ? 'Campus only'
            : 'Colleges only';
    return `${scope}, ${campus}`;
  }

  // ---------- Result Status ----------

  protected readonly programOptions = computed<string[]>(() =>
    [...new Set((this.data()?.result ?? []).map((r) => r.program))].sort((a, b) => a.localeCompare(b))
  );

  protected readonly semesterOptions = computed<string[]>(() =>
    [...new Set((this.data()?.result ?? []).map((r) => r.semester).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true })
    )
  );

  private readonly resultFiltered = computed<ResultRow[]>(() => {
    const program = this.resultProgram();
    const semester = this.resultSemester();
    const mode = this.resultCampus();
    return (this.data()?.result ?? []).filter(
      (r) => (!program || r.program === program) && (!semester || r.semester === semester) && passesCampus(r.type, mode)
    );
  });

  protected readonly resultTotals = computed<Metrics>(() => sumMetrics(this.resultFiltered()));

  protected readonly resultKpis = computed<Kpi[]>(() => {
    const t = this.resultTotals();
    const coded = t.received;
    return [
      { key: 'received', label: 'Copies Coded', value: t.received, pct: null, tone: 'blue', note: 'coded with a lot no' },
      { key: 'flapScanned', label: 'Flap Scanned', value: t.flapScanned, pct: pct(t.flapScanned, coded), tone: 'violet', note: '% of coded' },
      { key: 'checked', label: 'Checked', value: t.checked, pct: pct(t.checked, coded), tone: 'teal', note: '% of coded' },
      { key: 'awardScanned', label: 'Award Scanned', value: t.awardScanned, pct: pct(t.awardScanned, coded), tone: 'gold', note: '% of coded' },
      { key: 'stillToCheck', label: 'Still To Check', value: Math.max(coded - t.checked, 0), pct: pct(Math.max(coded - t.checked, 0), coded), tone: 'orange', note: '% of coded' },
    ];
  });

  /** Programs for the chart and donut: the biggest by copies coded, cut to the number chosen in "Show". */
  private readonly resultPrograms = computed(() => {
    const all = this.groupResult(this.resultFiltered(), 'program').sort((a, b) => b.metrics.received - a.metrics.received);
    const limit = this.resultTop();
    return { all, top: limit ? all.slice(0, limit) : all };
  });

  /** Copies by program: the four counts for the chosen programs, as bars or columns. */
  protected readonly resultChartOptions = computed<EChartsOption>(() => {
    const column = this.resultChartType() === 'column';
    const narrow = this.narrow();
    const top = this.resultPrograms().top;
    const ordered = column ? top : top.slice().reverse();
    const names = ordered.map((p) => p.label);
    const values = {
      type: 'value' as const,
      axisLabel: { fontSize: 11, color: '#627486', formatter: (v: number) => fmt(v) },
      splitLine: { lineStyle: { color: '#e2eaf0' } },
    };
    const series = [
      { key: 'received', label: 'Copies Coded', color: '#2685b7' },
      { key: 'flapScanned', label: 'Flap Scanned', color: '#7a4fd6' },
      { key: 'checked', label: 'Checked', color: '#379f8f' },
      { key: 'awardScanned', label: 'Award Scanned', color: '#e0a800' },
    ].map((s) => ({
      name: s.label,
      type: 'bar' as const,
      barMaxWidth: column ? 22 : 14,
      itemStyle: { color: s.color, borderRadius: column ? [4, 4, 0, 0] : [0, 3, 3, 0] },
      data: ordered.map((p) => p.metrics[s.key as keyof Metrics]),
    }));
    const tooltip = { trigger: 'axis' as const, axisPointer: { type: 'shadow' as const }, confine: true, valueFormatter: indianTooltipValue };
    const legend = { top: 0, right: 0, itemWidth: 14, itemHeight: 10, textStyle: { fontSize: 12 } };
    if (column) {
      return {
        tooltip,
        legend,
        grid: { left: 8, right: 16, top: 40, bottom: 90, containLabel: true },
        xAxis: { type: 'category', data: names, axisLabel: { fontSize: 10, interval: 0, rotate: 35, width: 130, overflow: 'truncate' } },
        yAxis: values,
        series,
      };
    }
    return {
      tooltip,
      legend,
      grid: { left: 8, right: 56, top: 40, bottom: 8, containLabel: true },
      xAxis: values,
      yAxis: {
        type: 'category',
        data: names,
        axisLabel: { fontSize: 11, width: narrow ? 110 : 240, overflow: 'truncate', ellipsis: '…' },
      },
      series,
    };
  });

  /** Chart height: enough room for every bar, or a fixed height for columns. */
  protected resultChartHeight(): string {
    if (this.resultChartType() === 'column') return '360px';
    return `${Math.max(300, this.resultPrograms().top.length * 44 + 60)}px`;
  }

  protected resultChartNote(): string {
    const { all, top } = this.resultPrograms();
    if (top.length === all.length) return `${all.length} program${all.length === 1 ? '' : 's'}, all in the chart`;
    return `Top ${top.length} of ${all.length} programs. The table below has every program`;
  }

  /** Donut: copies coded by the chosen programs. The rest are "Others". */
  protected readonly resultDistribution = computed(() => {
    const { all, top } = this.resultPrograms();
    const total = all.reduce((t, p) => t + p.metrics.received, 0);
    const topSum = top.reduce((t, p) => t + p.metrics.received, 0);
    const items = top.map((p, i) => ({
      key: p.key,
      label: p.label,
      value: p.metrics.received,
      color: CENTRE_PALETTE[i % CENTRE_PALETTE.length],
    }));
    const others = total - topSum;
    if (others > 0) {
      items.push({ key: 'others', label: `Others (${all.length - top.length} programs)`, value: others, color: OTHERS_COLOR });
    }
    return {
      items: items.map((i) => ({ ...i, share: total ? (i.value / total) * 100 : 0 })),
      topSum,
      scope: this.resultTop() ? `Top ${top.length}` : 'All programs',
    };
  });

  protected readonly resultDistributionOptions = computed<EChartsOption>(() => ({
    tooltip: {
      trigger: 'item',
      confine: true,
      formatter: (params: unknown) => {
        const p = params as { name: string; value: number; percent: number };
        return `<b>${escapeHtml(p.name)}</b><br/>${fmt(p.value)} copies (${p.percent.toFixed(1)}%)`;
      },
    },
    series: [
      {
        type: 'pie',
        radius: ['60%', '84%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: false,
        label: { show: false },
        labelLine: { show: false },
        itemStyle: { borderColor: '#fff', borderWidth: 2 },
        data: this.resultDistribution().items.map((i) => ({ name: i.label, value: i.value, itemStyle: { color: i.color } })),
      },
    ],
  }));

  /** Rows of the Result Status table: program-wise or subject list. */
  protected readonly resultRows = computed<TableRow[]>(() => {
    const mode = this.resultCampus();
    const separate = mode === 'separate';
    const byProgram = this.resultView() === 'program';
    const rows = this.resultFiltered();
    const grouped = this.groupResult(rows, byProgram ? 'program' : 'subject', separate);
    return grouped
      .sort((a, b) => b.metrics.received - a.metrics.received)
      .map((g) => ({
        ...g,
        typeLabel: mode === 'together' ? 'All' : g.typeLabel,
      }));
  });

  protected readonly resultVisibleRows = computed<TableRow[]>(() => {
    const q = this.resultSearch();
    const rows = this.resultRows();
    return rows.filter((r) => matchesSearch(`${r.label} ${r.sub ?? ''} ${r.typeLabel}`, q));
  });

  protected readonly resultVisibleTotals = computed<Metrics>(() =>
    sumMetrics(this.resultVisibleRows().map((r) => r.metrics))
  );

  private groupResult(
    rows: ResultRow[],
    by: 'program' | 'subject',
    separate = true
  ): (TableRow & { metrics: Metrics })[] {
    const groups = new Map<string, { label: string; sub: string | null; type: CampusType; rows: ResultRow[] }>();
    for (const r of rows) {
      const base = by === 'program' ? `p:${r.program}` : `s:${r.program}|${r.semester}|${r.paperCode}`;
      const key = separate ? `${base}|${r.type}` : base;
      let group = groups.get(key);
      if (!group) {
        group =
          by === 'program'
            ? { label: r.program, sub: r.level || null, type: r.type, rows: [] }
            : {
                label: r.subject ?? r.paperName ?? r.paperCode,
                sub: `${r.program} · Sem ${r.semester || '—'} · ${r.paperCode || '—'}`,
                type: r.type,
                rows: [],
              };
        groups.set(key, group);
      }
      group.rows.push(r);
    }
    return [...groups.entries()].map(([key, g]) => {
      const metrics = sumMetrics(g.rows);
      return {
        key,
        label: g.label,
        sub: g.sub,
        type: g.type,
        typeLabel: typeLabel(g.type),
        metrics,
        checkedPct: pct(metrics.checked, metrics.received),
        awardPct: pct(metrics.awardScanned, metrics.received),
      };
    });
  }

  // ---------- College Wise Students ----------

  private readonly collegeFiltered = computed<CollegeRow[]>(() => {
    const nodal = this.collegeNodal();
    const mode = this.collegeCampus();
    return (this.data()?.colleges ?? []).filter((c) => (!nodal || c.nodalCentreCode === nodal) && passesCampus(c.type, mode));
  });

  protected readonly collegeKpis = computed<Kpi[]>(() => {
    const rows = this.collegeFiltered();
    const total = rows.reduce((t, c) => t + c.students, 0);
    const campusRows = rows.filter((c) => c.type === 'campus');
    // Colleges counts affiliated colleges. Campus has its own card.
    const affiliated = rows.filter((c) => c.type !== 'campus');
    const centres = new Set(rows.filter((c) => c.examCentreCode).map((c) => c.examCentreCode));
    const noCentre = rows.filter((c) => !c.examCentreCode).reduce((t, c) => t + c.students, 0);
    return [
      { key: 'students', label: 'Students', value: total, pct: null, tone: 'blue', note: `${noCentre.toLocaleString('en-IN')} without exam centre` },
      { key: 'colleges', label: 'Colleges', value: new Set(affiliated.map((c) => c.collegeCode)).size, pct: null, tone: 'violet', note: 'affiliated colleges' },
      { key: 'campus', label: 'Campus', value: new Set(campusRows.map((c) => c.collegeCode)).size, pct: null, tone: 'orange', note: `${campusRows.reduce((t, c) => t + c.students, 0).toLocaleString('en-IN')} students` },
      { key: 'centres', label: 'Exam Centres', value: centres.size, pct: null, tone: 'teal', note: 'with students' },
    ];
  });

  /** Students per exam centre, biggest first. The chart shows the top N chosen in the control. */
  protected readonly centreChartRows = computed(() => {
    const byCentre = new Map<string, { code: string; name: string; students: number }>();
    for (const c of this.collegeFiltered()) {
      if (!c.examCentreCode) continue;
      const bucket = byCentre.get(c.examCentreCode) ?? { code: c.examCentreCode, name: bareName(c.examCentreCode, c.examCentre ?? ''), students: 0 };
      bucket.students += c.students;
      byCentre.set(c.examCentreCode, bucket);
    }
    const all = [...byCentre.values()].sort((a, b) => b.students - a.students);
    return { all, total: all.reduce((t, r) => t + r.students, 0) };
  });

  /** Top centres in the order the chart shows them: biggest first. Column charts read left to right. */
  private readonly shownCentres = computed(() => {
    const { all } = this.centreChartRows();
    const limit = this.centreTop();
    const top = limit ? all.slice(0, limit) : all;
    return this.centreChartType() === 'column' ? top : top.slice().reverse();
  });

  protected readonly collegeChartOptions = computed<EChartsOption>(() => {
    const { total } = this.centreChartRows();
    const shown = this.shownCentres();
    const narrow = this.narrow();
    const column = this.centreChartType() === 'column';
    const tooltip = {
      trigger: 'axis' as const,
      axisPointer: { type: 'shadow' as const },
      confine: true,
      formatter: (params: unknown) => {
        const p = (Array.isArray(params) ? params[0] : params) as { dataIndex: number };
        const r = shown[p.dataIndex];
        const share = total ? ((r.students / total) * 100).toFixed(1) : '0.0';
        return `<b>${escapeHtml(r.code)} · ${escapeHtml(r.name)}</b><br/>Students: ${fmt(r.students)} (${share}% of all)`;
      },
    };
    const values = {
      type: 'value' as const,
      axisLabel: { fontSize: 11, color: '#627486', formatter: (v: number) => fmt(v) },
      splitLine: { lineStyle: { color: '#e2eaf0' } },
    };
    const series = [
      {
        name: 'Students',
        type: 'bar' as const,
        barMaxWidth: column ? 28 : 20,
        itemStyle: { color: '#2685b7', borderRadius: column ? [4, 4, 0, 0] : [0, 4, 4, 0] },
        label: { show: true, position: column ? ('top' as const) : ('right' as const), fontSize: 11, formatter: (p: { value: unknown }) => fmt(Number(p.value)) },
        data: shown.map((r) => r.students),
      },
    ];
    if (column) {
      return {
        tooltip,
        grid: { left: 8, right: 16, top: 24, bottom: 8, containLabel: true },
        xAxis: { type: 'category', data: shown.map((r) => r.code), axisLabel: { fontSize: 11, interval: 0 } },
        yAxis: values,
        series,
      };
    }
    return {
      tooltip,
      grid: { left: 8, right: 56, top: 8, bottom: 8, containLabel: true },
      xAxis: values,
      yAxis: {
        type: 'category',
        data: shown.map((r) => (narrow ? r.code : chartName(r.code, r.name, 34))),
        axisLabel: { fontSize: 11, width: narrow ? 64 : 230, overflow: 'truncate', ellipsis: '…' },
      },
      series,
    };
  });

  /** Donut: top centres as slices, the rest as "Others". The centre total is the top centres together. */
  protected readonly centreDistribution = computed(() => {
    const { all, total } = this.centreChartRows();
    const limit = this.centreTop();
    const top = limit ? all.slice(0, limit) : all;
    const topSum = top.reduce((t, r) => t + r.students, 0);
    const others = total - topSum;
    const items = top.map((r, i) => ({
      key: r.code,
      name: r.name ? `${r.code} · ${r.name}` : r.code,
      label: r.name ? `${r.code} · ${r.name}` : r.code,
      students: r.students,
      color: CENTRE_PALETTE[i % CENTRE_PALETTE.length],
    }));
    if (others > 0) {
      items.push({ key: 'others', name: `Others (${all.length - top.length} centres)`, label: `Others (${all.length - top.length} centres)`, students: others, color: OTHERS_COLOR });
    }
    return {
      items: items.map((i) => ({ ...i, share: total ? (i.students / total) * 100 : 0 })),
      topSum,
      scope: limit ? `Top ${top.length}` : 'All centres',
    };
  });

  protected readonly distributionOptions = computed<EChartsOption>(() => ({
    tooltip: {
      trigger: 'item',
      confine: true,
      formatter: (params: unknown) => {
        const p = params as { name: string; value: number; percent: number };
        return `<b>${escapeHtml(p.name)}</b><br/>${fmt(p.value)} students (${p.percent.toFixed(1)}%)`;
      },
    },
    series: [
      {
        type: 'pie',
        radius: ['60%', '84%'],
        center: ['50%', '50%'],
        avoidLabelOverlap: false,
        label: { show: false },
        labelLine: { show: false },
        itemStyle: { borderColor: '#fff', borderWidth: 2 },
        data: this.centreDistribution().items.map((i) => ({ name: i.name, value: i.students, itemStyle: { color: i.color } })),
      },
    ],
  }));

  protected centreChartNote(): string {
    const count = this.centreChartRows().all.length;
    const limit = this.centreTop();
    if (!limit || count <= limit) return `${count} exam centre${count === 1 ? '' : 's'}, all in the chart`;
    return `Top ${limit} of ${count} exam centres. The table below has every centre`;
  }

  protected readonly collegeTable = computed(() => {
    const q = this.collegeSearch().trim().toLowerCase();
    const rows = [...this.collegeFiltered()]
      .filter((c) => {
        if (!q) return true;
        return matchesSearch(
          `${c.collegeCode} ${c.collegeName} ${c.examCentre ?? ''} ${c.examCentreCode} ${c.nodalCentreCode} ${c.type}`,
          q
        );
      })
      .sort(
        (a, b) =>
          (a.examCentreCode ? 0 : 1) - (b.examCentreCode ? 0 : 1) ||
          a.examCentreCode.localeCompare(b.examCentreCode, undefined, { numeric: true }) ||
          a.collegeCode.localeCompare(b.collegeCode, undefined, { numeric: true })
      );
    return {
      rows,
      totals: {
        students: rows.reduce((t, c) => t + c.students, 0),
        male: rows.reduce((t, c) => t + c.male, 0),
        female: rows.reduce((t, c) => t + c.female, 0),
      },
    };
  });

  // ---------- Centres Reporting ----------

  protected readonly centresKpis = computed<Kpi[]>(() => {
    const cr = this.data()?.centresReporting;
    if (!cr) return [];
    const total = cr.mappedTotal + cr.unmappedTotal;
    const reporting = cr.mappedReporting + cr.unmappedReporting;
    return [
      { key: 'nodals', label: 'Nodal Centres', value: cr.nodals.length, pct: null, tone: 'blue', note: 'in this report' },
      { key: 'total', label: 'Exam Centres', value: total, pct: null, tone: 'violet', note: 'in the nodal centre list' },
      { key: 'reporting', label: 'Reporting', value: reporting, pct: pct(reporting, total), tone: 'teal', note: '% of exam centres' },
      { key: 'pending', label: 'Not Reporting', value: total - reporting, pct: null, tone: 'orange', note: 'no copy received yet' },
    ];
  });

  protected readonly nodalReportingRows = computed(() => {
    const cr = this.data()?.centresReporting;
    if (!cr) return [];
    const rows = cr.nodals.filter((n) => !this.centresNodal() || n.nodalCentreCode === this.centresNodal());
    const unmapped = cr.unmappedTotal && (!this.centresNodal())
      ? [{ nodalCentreCode: '', total: cr.unmappedTotal, reporting: cr.unmappedReporting, pending: cr.unmappedTotal - cr.unmappedReporting }]
      : [];
    const q = this.centresSearch().trim().toLowerCase();
    return [...rows, ...unmapped]
      .map((n) => ({ ...n, progress: pct(n.reporting, n.total) ?? 0 }))
      .filter((n) => matchesSearch(n.nodalCentreCode || 'not in nodal centre list', q));
  });

  protected readonly pendingCentres = computed<PendingCentre[]>(() => {
    const cr = this.data()?.centresReporting;
    if (!cr) return [];
    const nodal = this.centresNodal();
    const q = this.pendingSearch().trim().toLowerCase();
    return cr.pendingCentres.filter((c) => {
      if (nodal && c.nodalCentreCode !== nodal) return false;
      if (!q) return true;
      return matchesSearch(`${c.examCentreCode} ${c.examCentre ?? ''} ${c.nodalCentreCode}`, q);
    });
  });

  // ---------- Copies Received ----------

  private readonly copiesFiltered = computed<CopiesRow[]>(() => {
    const report = this.data();
    if (!report) return [];
    const date = this.copiesDate();
    const nodal = this.copiesNodal();
    const mode = this.copiesCampus();
    return (report.copiesReceived ?? []).filter((r) => {
      if (date && r.examDate !== date) return false;
      if (nodal && r.nodalCentreCode !== nodal) return false;
      return passesCampus(r.type, mode);
    });
  });

  protected readonly copiesTotals = computed(() => {
    const rows = this.copiesFiltered();
    const centres = new Set<string>();
    let online = 0;
    let present = 0;
    let received = 0;
    for (const r of rows) {
      online += r.online;
      present += r.present;
      received += r.received;
      if (r.received > 0 && r.examCentreCode) centres.add(r.examCentreCode);
    }
    return { online, present, received, centres: centres.size };
  });

  protected readonly copiesKpis = computed<Kpi[]>(() => {
    const t = this.copiesTotals();
    const receivedPct = pct(t.received, t.present);
    return [
      { key: 'online', label: 'Online Copies', value: t.online, pct: null, tone: 'blue', note: 'students × papers · exam forms' },
      { key: 'present', label: 'Present', value: t.present, pct: null, tone: 'violet', note: 'from exam attendance' },
      {
        key: 'received',
        label: 'Copies Received',
        value: t.received,
        pct: receivedPct,
        tone: 'teal',
        note: '% of present',
      },
      {
        key: 'centres',
        label: 'Exam Centres',
        value: t.centres,
        pct: null,
        tone: 'orange',
        note: 'with copies received',
      },
    ];
  });

  protected readonly copiesTableRows = computed<CopiesTableRow[]>(() => {
    const separate = this.copiesCampus() === 'separate';
    const byDate = this.copiesView() === 'date';
    const groups = new Map<string, CopiesTableRow>();
    for (const r of this.copiesFiltered()) {
      const base = byDate
        ? `d:${r.examDate ?? ''}|${r.nodalCentreCode}|${r.examCentreCode}`
        : `c:${r.nodalCentreCode}|${r.examCentreCode}`;
      const key = separate ? `${base}|${r.type}` : base;
      const existing = groups.get(key);
      if (existing) {
        existing.online += r.online;
        existing.present += r.present;
        existing.received += r.received;
        continue;
      }
      groups.set(key, {
        ...r,
        key,
        examDate: byDate ? r.examDate : null,
        type: r.type,
        gap: 0,
        receivedPct: 0,
      });
    }
    const q = this.copiesSearch();
    return [...groups.values()]
      .map((r) => ({
        ...r,
        gap: r.present - r.received,
        receivedPct: r.present > 0 ? Math.round((r.received / r.present) * 1000) / 10 : 0,
      }))
      .filter((r) =>
        matchesSearch(
          `${r.examDate ? shortDate(r.examDate) : ''} ${r.nodalCentreCode} ${r.nodalCentre ?? ''} ${r.examCentreCode} ${r.examCentre ?? ''} ${typeLabel(r.type)}`,
          q
        )
      )
      .sort(
        (a, b) =>
          (a.nodalCentreCode ? 0 : 1) - (b.nodalCentreCode ? 0 : 1) ||
          a.nodalCentreCode.localeCompare(b.nodalCentreCode, undefined, { numeric: true }) ||
          a.examCentreCode.localeCompare(b.examCentreCode, undefined, { numeric: true }) ||
          (a.examDate ?? '').localeCompare(b.examDate ?? '') ||
          TYPE_RANK[a.type] - TYPE_RANK[b.type]
      );
  });

  protected readonly copiesTableTotals = computed(() => {
    const rows = this.copiesTableRows();
    const online = rows.reduce((t, r) => t + r.online, 0);
    const present = rows.reduce((t, r) => t + r.present, 0);
    const received = rows.reduce((t, r) => t + r.received, 0);
    return {
      online,
      present,
      received,
      gap: present - received,
      receivedPct: present > 0 ? Math.round((received / present) * 1000) / 10 : 0,
    };
  });

  /** Present and received per nodal centre, biggest first. Centres not in the nodal list are kept out of the chart. */
  protected readonly copiesByNodal = computed(() => {
    const byNodal = new Map<string, { code: string; name: string; present: number; received: number }>();
    for (const r of this.copiesFiltered()) {
      const code = r.nodalCentreCode;
      const bucket = byNodal.get(code) ?? { code, name: bareName(code, r.nodalCentre ?? ''), present: 0, received: 0 };
      bucket.present += r.present;
      bucket.received += r.received;
      byNodal.set(code, bucket);
    }
    const mapped = [...byNodal.values()]
      .filter((r) => r.code)
      .sort((a, b) => b.present - a.present || b.received - a.received);
    const unmapped = byNodal.get('') ?? null;
    return { mapped, unmapped: unmapped && (unmapped.present || unmapped.received) ? unmapped : null };
  });

  protected readonly copiesChartOptions = computed<EChartsOption>(() => {
    const { mapped } = this.copiesByNodal();
    const limit = this.copiesTop();
    const shown = (limit ? mapped.slice(0, limit) : mapped).slice().reverse();
    const narrow = this.narrow();
    return {
      tooltip: {
        trigger: 'axis',
        confine: true,
        axisPointer: { type: 'shadow' },
        formatter: (params: unknown) => {
          const p = (Array.isArray(params) ? params[0] : params) as { dataIndex: number };
          const r = shown[p.dataIndex];
          const rate = r.present ? ((r.received / r.present) * 100).toFixed(1) : '0.0';
          return `<b>${escapeHtml(r.code)} · ${escapeHtml(r.name)}</b><br/>Present: ${fmt(r.present)}<br/>Received: ${fmt(r.received)} (${rate}%)`;
        },
      },
      legend: { top: 0, right: 0, itemWidth: 14, itemHeight: 10, textStyle: { fontSize: 12 } },
      grid: { left: 8, right: 64, top: 36, bottom: 8, containLabel: true },
      xAxis: {
        type: 'value',
        axisLabel: { fontSize: 11, formatter: (v: number) => fmt(v) },
        splitLine: { lineStyle: { color: '#e2eaf0' } },
      },
      yAxis: {
        type: 'category',
        data: shown.map((r) => (narrow ? r.code : chartName(r.code, r.name, 34))),
        axisLabel: { fontSize: 11, width: narrow ? 64 : 240, overflow: 'truncate', ellipsis: '…' },
      },
      series: [
        {
          name: 'Present',
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#a8bbc9', borderRadius: [0, 3, 3, 0] },
          label: { show: true, position: 'right', fontSize: 11, formatter: (p) => fmt(Number(p.value)) },
          data: shown.map((r) => r.present),
        },
        {
          name: 'Received',
          type: 'bar',
          barMaxWidth: 12,
          itemStyle: { color: '#1f4b7a', borderRadius: [0, 3, 3, 0] },
          label: { show: true, position: 'right', fontSize: 11, formatter: (p) => fmt(Number(p.value)) },
          data: shown.map((r) => r.received),
        },
      ],
    };
  });

  protected copiesChartNote(): string {
    const { mapped, unmapped } = this.copiesByNodal();
    const count = mapped.length;
    const limit = this.copiesTop();
    const head =
      !limit || count <= limit
        ? `${count} nodal centre${count === 1 ? '' : 's'}`
        : `Top ${limit} of ${count} nodal centres`;
    const extra = unmapped
      ? `. Centres not in the nodal list (${fmt(unmapped.present)} present, ${fmt(unmapped.received)} received) are only in the table`
      : '';
    return head + extra;
  }

  protected copiesChartHeight(): string {
    const count = this.copiesByNodal().mapped.length;
    const limit = this.copiesTop();
    const shown = limit ? Math.min(count, limit) : count;
    return `${Math.max(260, shown * (this.narrow() ? 46 : 40) + 60)}px`;
  }

  protected signed(value: number): string {
    const abs = Math.abs(value).toLocaleString('en-IN');
    if (value > 0) return `+${abs}`;
    if (value < 0) return `−${abs}`;
    return '0';
  }

  protected copiesShowType(): boolean {
    return this.copiesCampus() === 'separate';
  }

  // ---------- Pagination (one page size for all tables; a table goes back to page 1 when its rows change) ----------

  protected readonly pageSize = signal(25);

  protected readonly evalPage = linkedSignal({ source: () => this.tableRows(), computation: () => 0 });
  protected readonly pagedTableRows = computed(() => {
    const start = this.evalPage() * this.pageSize();
    return this.tableRows().slice(start, start + this.pageSize());
  });

  protected readonly resultPage = linkedSignal({ source: () => this.resultVisibleRows(), computation: () => 0 });
  protected readonly pagedResultRows = computed(() => {
    const start = this.resultPage() * this.pageSize();
    return this.resultVisibleRows().slice(start, start + this.pageSize());
  });

  protected readonly collegePage = linkedSignal({ source: () => this.collegeTable().rows, computation: () => 0 });
  protected readonly pagedCollegeRows = computed(() => {
    const start = this.collegePage() * this.pageSize();
    return this.collegeTable().rows.slice(start, start + this.pageSize());
  });

  /** Row number across pages (1-based). */
  protected rowNo(page: number, index: number): number {
    return page * this.pageSize() + index + 1;
  }

  protected readonly copiesPage = linkedSignal({ source: () => this.copiesTableRows(), computation: () => 0 });
  protected readonly pagedCopiesRows = computed(() => {
    const start = this.copiesPage() * this.pageSize();
    return this.copiesTableRows().slice(start, start + this.pageSize());
  });

  protected readonly pendingPage = linkedSignal({ source: () => this.pendingCentres(), computation: () => 0 });
  protected readonly pagedPendingCentres = computed(() => {
    const start = this.pendingPage() * this.pageSize();
    return this.pendingCentres().slice(start, start + this.pageSize());
  });

  // ---------- Shared ----------

  ngOnInit(): void {
    this.load();
    // Dashboard tiles link here with ?tab=result or ?tab=college to open that tab.
    const tab = this.route.snapshot.queryParamMap.get('tab');
    const tabs: TabKey[] = ['evaluation', 'result', 'college', 'centres', 'copies'];
    if (tab && (tabs as string[]).includes(tab)) this.selectTab(tab as TabKey);
  }

  protected load(fresh = false): void {
    this.fetchReport(fresh, ++this.loadSeq, 0);
  }

  private fetchReport(fresh: boolean, seq: number, attempt: number): void {
    this.error.set('');
    if (!this.data()) this.loading.set(true);
    else this.updating.set(true);
    const url = `${environment.apiUrl}/dashboard/evaluation-report${fresh ? '?fresh=1' : ''}`;
    this.http.get<ReportResponse & { building?: boolean }>(url, { observe: 'response' }).subscribe({
      next: (res) => {
        if (seq !== this.loadSeq) return;
        const report = res.body;
        // 202 means the rebuild is still running. A gateway timeout can also cut the first wait.
        if (res.status === 202 || report?.building || !report?.loadedAt) {
          this.retryReport(fresh, seq, attempt);
          return;
        }
        this.data.set(report);
        this.loading.set(false);
        // Cached counts can be a few minutes behind live checking. Read the databases again.
        if (!fresh) {
          this.load(true);
          return;
        }
        this.updating.set(false);
      },
      error: (err: { status?: number }) => {
        if (seq !== this.loadSeq) return;
        const status = err?.status ?? 0;
        if (status === 0 || status === 502 || status === 503 || status === 504) {
          this.retryReport(fresh, seq, attempt);
          return;
        }
        this.failReport();
      },
    });
  }

  private retryReport(fresh: boolean, seq: number, attempt: number): void {
    if (attempt >= 48) {
      this.failReport();
      return;
    }
    setTimeout(() => {
      if (seq !== this.loadSeq) return;
      this.fetchReport(fresh, seq, attempt + 1);
    }, 2500);
  }

  private failReport(): void {
    if (!this.data()) this.error.set('Evaluation report is not available right now. Please try again.');
    this.loading.set(false);
    this.updating.set(false);
  }

  protected campusCaption(mode: CampusMode): string {
    return campusCaption(mode);
  }

  protected evalColCount(): number {
    return (this.view() === 'date' ? 8 : 9) + (this.campusMode() === 'separate' ? 0 : 1);
  }

  protected evalLabelSpan(): number {
    return (this.view() === 'date' ? 2 : 3) + (this.campusMode() === 'separate' ? 0 : 1);
  }

  protected collegeChartHeight(): string {
    if (this.centreChartType() === 'column') return '340px';
    const count = this.centreChartRows().all.length;
    const shown = this.centreTop() ? Math.min(count, this.centreTop()) : count;
    return `${Math.max(260, shown * (this.narrow() ? 26 : 32) + 24)}px`;
  }

  // ---------- Excel and print: one layout for every tab, as the portal exports it ----------

  /** Columns, groups and number columns for the active tab. Same data as the on-screen table. */
  private tabSpec(tab: TabKey): { header: Cell[]; numCols: number[]; groups: SheetGroup[] } {
    const one = (rows: Cell[][]): SheetGroup[] => [{ title: null, label: null, rows }];
    switch (tab) {
      case 'evaluation': {
        const byDate = this.view() === 'date';
        return {
          header: ['#', 'Exam date', 'Nodal centre', 'Exam centre', 'Type', 'Copies coded', 'Flap scanned', 'Allotted', 'Checked', 'Award scanned', 'Checked %'],
          numCols: [5, 6, 7, 8, 9],
          groups: one(
            this.tableRows().map((r, i) => [
              i + 1,
              byDate ? r.label : '',
              byDate ? '' : (r.sub ?? ''),
              byDate ? '' : r.label,
              r.typeLabel,
              r.metrics.received,
              r.metrics.flapScanned,
              r.metrics.allotted,
              r.metrics.checked,
              r.metrics.awardScanned,
              r.checkedPct ?? '',
            ])
          ),
        };
      }
      case 'result':
        return {
          header: ['Paper code', 'Paper title', ...this.raPaperLabels(), 'Total students'],
          numCols: [2, 3, 4, 5, 6, 7, 8],
          groups: one((this.ra()?.papers ?? []).map((p) => [p.code, p.title, ...this.paperCells(p), p.total])),
        };
      case 'college': {
        const rows = this.collegeTable().rows;
        const line = (c: CollegeRow, i: number): Cell[] => [
          i + 1,
          c.collegeCode,
          c.collegeName,
          c.examCentreCode || '-',
          c.examCentreCode ? (c.examCentre ?? '') : 'Exam centre not found',
          c.nodalCentreCode || '-',
          c.students,
          c.male,
          c.female,
        ];
        // Campus and colleges as two blocks, as the portal shows them, when they are separate.
        const groups: SheetGroup[] =
          this.collegeCampus() === 'separate'
            ? [
                { title: 'Campus', label: 'Total Campus', rows: rows.filter((c) => c.type === 'campus').map(line) },
                { title: 'Colleges', label: 'Total Colleges', rows: rows.filter((c) => c.type !== 'campus').map(line) },
              ].filter((g) => g.rows.length > 0)
            : one(rows.map(line));
        return {
          header: ['#', 'College Code', 'College Name', 'Centre Code', 'Exam Centre', 'Nodal Centre', 'Students', 'Male', 'Female'],
          numCols: [6, 7, 8],
          groups,
        };
      }
      case 'centres':
        return {
          header: ['Nodal centre', 'Exam centres', 'Reporting', 'Pending', 'Progress %'],
          numCols: [1, 2, 3],
          groups: one(this.nodalReportingRows().map((n) => [n.nodalCentreCode || 'Not in nodal centre list', n.total, n.reporting, n.pending, n.progress])),
        };
      case 'copies':
        return {
          header: ['#', 'Exam date', 'Nodal code', 'Nodal centre', 'Centre code', 'Exam centre', 'Type', 'Online copies', 'Present', 'Received', 'Present − received', 'Received %'],
          numCols: [7, 8, 9, 10],
          groups: one(
            this.copiesTableRows().map((r, i) => [
              i + 1,
              r.examDate ? shortDate(r.examDate) : '',
              r.nodalCentreCode,
              r.nodalCentre ?? '',
              r.examCentreCode,
              r.examCentre ?? '',
              typeLabel(r.type),
              r.online,
              r.present,
              r.received,
              r.gap,
              r.receivedPct,
            ])
          ),
        };
    }
  }

  /** Filters in force for the active tab, written the way the portal writes them under the title. */
  private sheetFilters(tab: TabKey): string {
    const parts: string[] = [];
    const campus =
      tab === 'evaluation' ? this.campusMode() : tab === 'college' ? this.collegeCampus() : tab === 'copies' ? this.copiesCampus() : null;
    if (campus) parts.push(capitalize(campusCaption(campus)));
    const nodal =
      tab === 'evaluation' ? this.nodal() : tab === 'college' ? this.collegeNodal() : tab === 'centres' ? this.centresNodal() : tab === 'copies' ? this.copiesNodal() : '';
    if (nodal) {
      const name = this.data()?.nodalCentres.find((n) => n.code === nodal)?.name;
      parts.push(`Nodal centre ${nodal}${name ? ` · ${name}` : ''}`);
    }
    const date = tab === 'evaluation' ? this.examDate() : tab === 'copies' ? this.copiesDate() : '';
    if (date) parts.push(`Exam date ${shortDate(date)}`);
    if (tab === 'result') {
      const course = this.raCourses().find((c) => c.courseId === this.raCourseId());
      if (course) parts.push(course.course);
      if (this.raSem()) parts.push(`Semester ${this.raSem()}`);
    }
    return parts.join(' - ');
  }

  private buildSheet(): SheetDoc {
    const tab = this.activeTab();
    const spec = this.tabSpec(tab);
    const report = this.data();
    return {
      title: TAB_TITLE[tab],
      filters: this.sheetFilters(tab),
      asOf: report ? reportStamp(report.loadedAt) : '',
      header: spec.header,
      span: spanOf(spec.header, spec.numCols),
      numCols: spec.numCols,
      lines: buildLines(spec.header, spec.groups, spec.numCols),
    };
  }

  /** University name, then the report title with its filters and the "Report as on" time. */
  private sheetTitleHtml(doc: SheetDoc): string {
    const n = doc.header.length;
    const filters = doc.filters ? ` - ${escapeHtml(doc.filters)}` : '';
    return (
      `<table class="sheet-title">` +
      `<tr><td colspan="${n}" align="center" style="font-size:16px;font-weight:bold">${escapeHtml(UNIVERSITY_NAME)}</td></tr>` +
      `<tr><td colspan="${n}" style="font-size:12px"><b>${escapeHtml(doc.title)}</b>${filters} - Report as on ${escapeHtml(doc.asOf)}</td></tr>` +
      `</table>`
    );
  }

  /** The data table: header, group rows, subtotals and the Total. Used by both the Excel file and the print. */
  private sheetTableHtml(doc: SheetDoc): string {
    const isNum = (j: number) => doc.numCols.includes(j);
    const cell = (v: Cell, j: number, tag = 'td', extra = '') => {
      const num = isNum(j);
      const cls = num ? 'num' : 'txt';
      const align = num ? ' align="right"' : '';
      return `<${tag} class="${cls}"${align}${extra}>${escapeHtml(String(v))}</${tag}>`;
    };
    const head = doc.header.map((h, j) => cell(h, j, 'th')).join('');
    const body = doc.lines
      .map((line) => {
        if (line.kind === 'group') {
          return `<tr style="font-weight:bold;background:#eaf3fa"><td colspan="${doc.header.length}">${escapeHtml(String(line.cells[0]))}</td></tr>`;
        }
        if (line.kind === 'row') {
          return `<tr>${line.cells.map((v, j) => cell(v, j)).join('')}</tr>`;
        }
        const style = line.kind === 'total' ? 'font-weight:bold;background:#eaf3fa' : 'font-weight:bold;background:#f4f9fc';
        const label = `<td colspan="${doc.span}">${escapeHtml(String(line.cells[0]))}</td>`;
        const values = line.cells.slice(1).map((v, k) => cell(v, doc.span + k)).join('');
        return `<tr style="${style}">${label}${values}</tr>`;
      })
      .join('');
    return `<table class="sheet" border="1"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
  }

  /** Excel file: the portal's layout as an HTML table that Excel opens as .xls. */
  protected exportExcel(): void {
    const doc = this.buildSheet();
    const html =
      '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8">' +
      '<style>.txt{mso-number-format:"\\@";}</style></head><body>' +
      this.sheetTitleHtml(doc) +
      this.sheetTableHtml(doc) +
      '</body></html>';
    const blob = new Blob(['\uFEFF' + html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${TAB_FILE[this.activeTab()]}_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.xls`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** Shows every row of every paged table, for the printed copy. Returns the function that puts the pages back. */
  private showAllRowsForPrint(): () => void {
    const pages = [this.evalPage, this.resultPage, this.collegePage, this.copiesPage, this.pendingPage, this.raCollegePage];
    const savedPages = pages.map((p) => p());
    const savedSize = this.pageSize();
    pages.forEach((p) => p.set(0));
    this.pageSize.set(1000000);
    this.cdr.detectChanges();
    return () => {
      pages.forEach((p, k) => p.set(savedPages[k]));
      this.pageSize.set(savedSize);
      this.cdr.detectChanges();
    };
  }

  /** Heading of a chart: the nearest heading above it in its card. */
  private chartHeading(el: HTMLElement): string {
    let n = el.previousElementSibling;
    while (n) {
      if (n.tagName === 'H3') return n.textContent?.trim() ?? '';
      n = n.previousElementSibling;
    }
    return el.closest('.card')?.querySelector('h2, h3')?.textContent?.trim() ?? '';
  }

  /**
   * Print / PDF: the content of the open tab as it is on screen (cards, charts, graphs and tables), with the
   * title block. Charts are copied as images, since a copied canvas is blank. Buttons, filters and tabs are left out.
   */
  /** The Result Analysis as the portal's PDF lays it out: the data for the print and for the PDF. */
  private async resultPrintData(): Promise<ResultPrintData | null> {
    const echarts = await import('echarts');
    const a = this.ra();
    if (!a) return null;
    const chartUrl = (selector: string, size?: RenderSize): string => {
      const el = this.host.nativeElement.querySelector<HTMLElement>(selector);
      const inst = el ? echarts.getInstanceByDom(el) : undefined;
      return inst ? renderChartForPrint(echarts, inst, size) : '';
    };
    return {
        courseLabel: this.raCourseLabel(),
        semNo: a.semNo,
        loadedAt: a.loadedAt,
        papers: a.papers.map((p, i) => ({ code: p.code, title: p.title, absent: p.absent, bands: p.bands, total: p.total, color: PAPER_PALETTE[i % PAPER_PALETTE.length] })),
        paperLabels: this.raPaperLabels(),
        aggregate: { absent: a.aggregate.absent, bands: a.aggregate.bands, total: a.aggregate.total },
        aggLabels: this.raAggLabels(),
        colleges: this.raCollegeFiltered(),
        passFail: {
          label: `${this.raCourseLabel()} · ${this.raSem() ? `Semester ${this.raSem()}` : 'all semesters'}`,
          totals: this.raSummaryTotals(),
          rows: this.raSummaryForCourse(),
        },
        paperChartUrl: chartUrl('.chart--tall', { width: 620, height: 460, legend: false }),
        aggChartUrl: chartUrl('.chart:not(.chart--tall)'),
    };
  }

  /** PDF download of the Result tab: the same content as the print. */
  protected async downloadPdf(): Promise<void> {
    const d = await this.resultPrintData();
    if (!d) return;
    const { saveResultPdf } = await import('../../components/result-pdf');
    saveResultPdf(d);
  }

  /** Print: the Result tab as the portal's PDF lays it out; the other tabs print as they are. */
  protected async print(): Promise<void> {
    if (this.activeTab() === 'result' && this.ra()) {
      const d = await this.resultPrintData();
      if (d) printResultDocument(resultPrintHtml(d));
      return;
    }
    const doc = this.buildSheet();
    const echarts = await import('echarts');
    const restore = this.showAllRowsForPrint();
    const source = this.host.nativeElement;
    const copy = source.cloneNode(true) as HTMLElement;
    restore();
    const liveCharts = Array.from(source.querySelectorAll<HTMLElement>('.chart'));
    const copyCharts = Array.from(copy.querySelectorAll<HTMLElement>('.chart'));
    liveCharts.forEach((el, k) => {
      const inst = echarts.getInstanceByDom(el);
      const target = copyCharts[k];
      if (!inst || !target) return;
      const img = document.createElement('img');
      img.src = inst.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' });
      img.alt = this.chartHeading(el);
      target.replaceWith(img);
    });
    copy.querySelectorAll<HTMLElement>('button.ra-link').forEach((b) => b.replaceWith(...Array.from(b.childNodes)));
    copy
      .querySelectorAll('button, input, app-pager, .page__link, .page__header, .toolbar, .tabs, .filters, .ra-modal, .group-jumps, .eval-search')
      .forEach((el) => el.remove());
    const host = document.createElement('div');
    host.id = 'er-print-host';
    host.innerHTML = this.sheetTitleHtml(doc);
    host.appendChild(copy);
    const style = document.createElement('style');
    style.textContent = PRINT_CSS;
    document.head.appendChild(style);
    document.body.appendChild(host);
    // The first print can open before the chart images are decoded; wait for them and for one screen refresh.
    await Promise.all(Array.from(host.querySelectorAll('img')).map((img) => img.decode().catch(() => undefined)));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const cleanup = () => {
      style.remove();
      host.remove();
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
  }
}
