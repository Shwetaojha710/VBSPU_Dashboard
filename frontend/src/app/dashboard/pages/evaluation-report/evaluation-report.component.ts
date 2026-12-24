import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, HostListener, inject, linkedSignal, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { environment } from '../../../../environments/environment';
import { EchartDirective } from '../../components/echart/echart.directive';
import { IconComponent } from '../../components/icon/icon.component';
import { PagerComponent } from '../../components/pager/pager.component';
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

/** One block of the College Wise report: "Campus", "Colleges", or the whole list when not split. */
interface SheetGroup {
  title: string | null;
  label: string | null;
  rows: CollegeRow[];
  totals: { students: number; male: number; female: number };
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

const METRIC_KEYS: (keyof Metrics)[] = ['received', 'flapScanned', 'allotted', 'checked', 'awardScanned'];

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

const UNIVERSITY_NAME = 'Veer Bahadur Singh Purvanchal University, Jaunpur';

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
  nodals: 'grid-squares',
  reporting: 'circle-check',
  pending: 'clock',
  online: 'messages',
  present: 'users',
};

/** Donut slices from the theme's blue / teal tokens. Others is the pale panel colour. */
const CENTRE_PALETTE = ['#174999', '#2685b7', '#379f8f', '#5078b7', '#28465d', '#0049c7', '#8ea9c4', '#107eff', '#3f5474', '#a8bbc9'];
const OTHERS_COLOR = '#dce6ee';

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
      tooltip: { trigger: 'axis', confine: true },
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

  /** Copies by program: the 10 biggest programs, as in the portal. */
  protected readonly resultChartOptions = computed<EChartsOption>(() => {
    const programs = this.groupResult(this.resultFiltered(), 'program')
      .sort((a, b) => b.metrics.received - a.metrics.received)
      .slice(0, 10);
    const names = programs.map((p) => p.label).reverse();
    const ordered = [...programs].reverse();
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, confine: true },
      legend: { top: 0, itemHeight: 10, textStyle: { fontSize: 11 } },
      grid: { left: 150, right: 60, top: 40, bottom: 24 },
      xAxis: { type: 'value', axisLabel: { fontSize: 10, formatter: (v: number) => v.toLocaleString('en-IN') } },
      yAxis: { type: 'category', data: names, axisLabel: { fontSize: 11 } },
      series: [
        { key: 'received', label: 'Copies Coded', color: '#2685b7' },
        { key: 'flapScanned', label: 'Flap Scanned', color: '#7a4fd6' },
        { key: 'checked', label: 'Checked', color: '#379f8f' },
        { key: 'awardScanned', label: 'Award Scanned', color: '#e0a800' },
      ].map((s) => ({
        name: s.label,
        type: 'bar',
        itemStyle: { color: s.color },
        data: ordered.map((p) => p.metrics[s.key as keyof Metrics]),
      })),
    };
  });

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

  /** Layout of the College Wise report as the portal exports it: campus block, colleges block, totals. */
  protected readonly sheet = computed(() => {
    const table = this.collegeTable();
    const report = this.data();
    const sum = (rows: CollegeRow[]) => ({
      students: rows.reduce((t, r) => t + r.students, 0),
      male: rows.reduce((t, r) => t + r.male, 0),
      female: rows.reduce((t, r) => t + r.female, 0),
    });
    const groups: SheetGroup[] =
      this.collegeCampus() === 'separate'
        ? [
            { title: 'Campus', label: 'Total Campus', rows: table.rows.filter((r) => r.type === 'campus') },
            { title: 'Colleges', label: 'Total Colleges', rows: table.rows.filter((r) => r.type !== 'campus') },
          ]
            .filter((g) => g.rows.length > 0)
            .map((g) => ({ ...g, totals: sum(g.rows) }))
        : [{ title: null, label: null, rows: table.rows, totals: sum(table.rows) }];
    const caption = campusCaption(this.collegeCampus());
    return {
      groups,
      totals: table.totals,
      caption: caption.charAt(0).toUpperCase() + caption.slice(1),
      asOf: report ? reportStamp(report.loadedAt) : '',
    };
  });

  /** Excel file in the same layout as the portal's export (an HTML table that Excel opens as .xls). */
  private exportCollegeExcel(): void {
    const s = this.sheet();
    const esc = escapeHtml;
    const num = (n: number) => `<td class="num">${n}</td>`;
    const totalCells = (t: SheetGroup['totals']) => `${num(t.students)}${num(t.male)}${num(t.female)}`;
    const body = s.groups
      .map((g) => {
        const head = g.title
          ? `<tr style="font-weight:bold;background:#eaf3fa"><td colspan="9">${esc(g.title)}</td></tr>`
          : '';
        const rows = g.rows
          .map(
            (r, i) =>
              `<tr><td class="sno">${i + 1}</td><td class="txt">${esc(r.collegeCode)}</td><td class="wide">${esc(r.collegeName)}</td>` +
              `<td class="txt">${esc(r.examCentreCode || '-')}</td>` +
              `<td class="wide">${esc(r.examCentreCode ? (r.examCentre ?? '') : 'Exam centre not found')}</td>` +
              `<td class="txt">${esc(r.nodalCentreCode || '-')}</td>${num(r.students)}${num(r.male)}${num(r.female)}</tr>`
          )
          .join('');
        const sub = g.label
          ? `<tr style="font-weight:bold"><td colspan="6">${esc(g.label)}</td>${totalCells(g.totals)}</tr>`
          : '';
        return head + rows + sub;
      })
      .join('');
    const headers = ['#', 'College Code', 'College Name', 'Centre Code', 'Exam Centre', 'Nodal Centre']
      .map((h) => `<th>${h}</th>`)
      .join('');
    const html =
      `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8">` +
      `<style>.txt,.wide{mso-number-format:"\\@";}</style></head><body>` +
      `<table border="1"><tr><td colspan="9" align="center"><h3>${esc(UNIVERSITY_NAME)}</h3></td></tr>` +
      `<tr><td colspan="9"><b>College Wise Students at Exam Centre</b> - ${esc(s.caption)} - Report as on ${esc(s.asOf)}</td></tr></table>` +
      `<table border="1"><thead><tr>${headers}<th>Students</th><th>Male</th><th>Female</th></tr></thead>` +
      `<tbody>${body}</tbody>` +
      `<tfoot><tr style="font-weight:bold;background:#eaf3fa"><td colspan="6">Total</td>${totalCells(s.totals)}</tr></tfoot>` +
      `</table></body></html>`;
    const blob = new Blob(['\uFEFF' + html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `CollegeWiseStudentsatExamCentre_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.xls`;
    a.click();
    URL.revokeObjectURL(url);
  }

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

  protected exportCsv(): void {
    if (this.activeTab() === 'college') {
      this.exportCollegeExcel();
      return;
    }
    const tab = this.activeTab();
    let header: string[];
    let body: (string | number)[][];
    if (tab === 'result') {
      header = ['#', 'Program', 'Level', 'Semester', 'Paper code', 'Subject', 'Type', 'Copies coded', 'Flap scanned', 'Checked', 'Award scanned', 'Checked %', 'Award %'];
      body = this.resultRows().map((r, i) => [i + 1, r.label, r.sub ?? '', '', '', '', r.typeLabel, r.metrics.received, r.metrics.flapScanned, r.metrics.checked, r.metrics.awardScanned, r.checkedPct ?? '', r.awardPct ?? '']);
    } else if (tab === 'college') {
      header = ['#', 'College code', 'College', 'Type', 'Exam centre', 'Nodal centre', 'Students', 'Male', 'Female'];
      body = this.collegeTable().rows.map((c, i) => [i + 1, c.collegeCode, c.collegeName, typeLabel(c.type), c.examCentre ?? c.examCentreCode, c.nodalCentreCode, c.students, c.male, c.female]);
    } else if (tab === 'centres') {
      header = ['Nodal centre', 'Exam centres', 'Reporting', 'Pending', 'Progress %'];
      body = this.nodalReportingRows().map((n) => [n.nodalCentreCode || 'Not in nodal centre list', n.total, n.reporting, n.pending, n.progress]);
    } else if (tab === 'copies') {
      header = ['#', 'Exam date', 'Nodal code', 'Nodal centre', 'Centre code', 'Exam centre', 'Type', 'Online copies', 'Present', 'Received', 'Present − received', 'Received %'];
      body = this.copiesTableRows().map((r, i) => [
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
      ]);
    } else {
      header = ['#', 'Exam date', 'Nodal centre', 'Exam centre', 'Type', 'Copies coded', 'Flap scanned', 'Allotted', 'Checked', 'Award scanned', 'Checked %'];
      body = this.tableRows().map((r, i) => [
        i + 1,
        this.view() === 'date' ? r.label : '',
        this.view() === 'centre' ? (r.sub ?? '') : '',
        this.view() === 'centre' ? r.label : '',
        r.typeLabel,
        r.metrics.received,
        r.metrics.flapScanned,
        r.metrics.allotted,
        r.metrics.checked,
        r.metrics.awardScanned,
        r.checkedPct ?? '',
      ]);
    }
    const lines = [header, ...body].map((cells) => cells.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','));
    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `evaluation-report-${tab}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** College Wise prints the portal layout (the hidden sheet); other tabs print the page as shown. */
  protected print(): void {
    if (this.activeTab() !== 'college') {
      window.print();
      return;
    }
    const style = document.createElement('style');
    style.textContent =
      '@page { size: A4 landscape; margin: 10mm; }' +
      '@media print { body * { visibility: hidden !important; } ' +
      '#college-print-sheet, #college-print-sheet * { visibility: visible !important; } ' +
      '#college-print-sheet { display: block !important; position: absolute; left: 0; top: 0; width: 100%; } }';
    document.head.appendChild(style);
    const cleanup = () => {
      style.remove();
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
  }
}
