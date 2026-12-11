import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { environment } from '../../../../environments/environment';
import { EchartDirective, EChartClick } from '../../components/echart/echart.directive';
import { DashboardStore } from '../../data/dashboard-store.service';

interface PipelineStages {
  barcodeCoded: number;
  allotted: number;
  receivedAfterEval: number;
  flap: { scannedImported: number; available: boolean };
  omr: { scannedImported: number };
  award: { scannedImported: number };
}

interface BreakdownRow {
  label: string;
  lots?: number;
  coded: number;
  allotted: number;
  received: number;
  lotNo?: string | null;
  paperCode?: string | null;
  paperName?: string | null;
  evaluatorCode?: string | null;
  evaluatorName?: string | null;
  dateAllot?: string | null;
  dateRece?: string | null;
}

interface BreakdownResponse {
  drill: 'course' | 'subject' | 'lot';
  totals: { coded: number; allotted: number; received: number };
  rows: BreakdownRow[];
}

interface TrendResponse {
  days: { date: string; coded: number; checked: number; codedCum: number; checkedCum: number }[];
}

interface AttendanceSummary {
  totalAttendance: number;
  totalPresent: number;
  totalAbsent: number;
  totalVerified: number;
  totalDeclined: number;
  totalCentres: number;
}

interface Kpi {
  label: string;
  value: number;
  hint: string;
  tone: 'blue' | 'green' | 'amber' | 'red' | 'violet';
  link?: string;
}

const COLORS = {
  received: '#16a34a',
  pending: '#f59e0b',
  notAllotted: '#ef4444',
  blue: '#1f4b7a'
};

const TOP_BARS = 15;

/** VC drill-down: university KPIs → evaluation by course → subject → lots, plus attendance. */
@Component({
  selector: 'app-vc-drilldown',
  imports: [RouterLink, FormsModule, DecimalPipe, EchartDirective],
  templateUrl: './vc-drilldown.component.html',
  styleUrl: './vc-drilldown.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcDrilldownComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly store = inject(DashboardStore);

  protected readonly years = signal<string[]>([]);
  protected readonly year = signal('');
  protected readonly level = signal<'all' | 'ug' | 'pg'>('all');

  protected readonly stages = signal<PipelineStages | null>(null);
  protected readonly attendance = signal<AttendanceSummary | null>(null);
  protected readonly courseBreakdown = signal<BreakdownResponse | null>(null);
  protected readonly subjectBreakdown = signal<BreakdownResponse | null>(null);
  protected readonly lotBreakdown = signal<BreakdownResponse | null>(null);
  protected readonly trend = signal<TrendResponse | null>(null);
  protected readonly trendMode = signal<'cumulative' | 'daily'>('cumulative');

  protected readonly course = signal<string | null>(null);
  protected readonly subject = signal<string | null>(null);

  protected readonly loading = signal(true);
  protected readonly courseLoading = signal(false);
  protected readonly subjectLoading = signal(false);
  protected readonly lotLoading = signal(false);
  protected readonly trendLoading = signal(false);
  protected readonly error = signal('');

  protected readonly summary = this.store.summary;

  protected readonly kpis = computed((): Kpi[] => {
    const s = this.stages();
    const live = this.summary();
    const a = this.attendance();
    const coded = s?.barcodeCoded ?? 0;
    const allotted = s?.allotted ?? 0;
    const received = s?.receivedAfterEval ?? 0;
    return [
      {
        label: 'Total students',
        value: live?.stats.totalStudents ?? 0,
        hint: 'Student_Data',
        tone: 'blue',
        link: '/student-academic'
      },
      {
        label: 'Affiliated colleges',
        value: live?.stats.affiliatedColleges ?? 0,
        hint: `${live?.stats.collegeDistricts ?? 0} districts`,
        tone: 'violet',
        link: '/affiliation-colleges'
      },
      { label: 'Copies coded', value: coded, hint: 'barcode lots', tone: 'blue', link: '/copy-scan-status' },
      {
        label: 'Allotted',
        value: allotted,
        hint: `${pct(allotted, coded)} of coded`,
        tone: 'green',
        link: '/copy-scan-status'
      },
      {
        label: 'Evaluated (received)',
        value: received,
        hint: `${pct(received, allotted)} of allotted`,
        tone: 'green',
        link: '/copy-scan-status'
      },
      {
        label: 'Pending with evaluator',
        value: Math.max(allotted - received, 0),
        hint: 'allotted, not received',
        tone: 'amber',
        link: '/copy-scan-status'
      },
      {
        label: 'Not yet allotted',
        value: Math.max(coded - allotted, 0),
        hint: 'coded, no evaluator',
        tone: 'red',
        link: '/copy-scan-status'
      },
      {
        label: 'Attendance present',
        value: a?.totalPresent ?? 0,
        hint: a ? `${pct(a.totalPresent, a.totalAttendance)} of ${fmt(a.totalAttendance)}` : '—',
        tone: 'violet',
        link: '/attendance-verification-summary'
      }
    ];
  });

  protected readonly funnelOptions = computed((): EChartsOption => {
    const s = this.stages();
    const data = s
      ? [
          { name: 'Barcode coded', value: s.barcodeCoded },
          { name: 'Allotted', value: s.allotted },
          { name: 'Received', value: s.receivedAfterEval },
          { name: 'Flap scanned', value: s.flap.available ? s.flap.scannedImported : 0 },
          { name: 'OMR scanned', value: s.omr.scannedImported },
          { name: 'Award scanned', value: s.award.scannedImported }
        ]
      : [];
    return {
      tooltip: { trigger: 'item', formatter: (p: any) => `${p.name}<br/><b>${fmt(p.value)}</b>` },
      color: ['#1f4b7a', '#2563eb', '#16a34a', '#ea580c', '#f59e0b', '#dc2626'],
      series: [
        {
          type: 'funnel',
          sort: 'none',
          left: '8%',
          width: '84%',
          minSize: '18%',
          gap: 3,
          label: { show: true, position: 'inside', formatter: (p: any) => `${p.name}\n${fmt(p.value)}`, fontSize: 12 },
          data
        }
      ]
    };
  });

  protected readonly attendanceOptions = computed((): EChartsOption => {
    const a = this.attendance();
    return donut('Attendance', [
      { name: 'Present', value: a?.totalPresent ?? 0, itemStyle: { color: COLORS.received } },
      { name: 'Absent', value: a?.totalAbsent ?? 0, itemStyle: { color: COLORS.notAllotted } }
    ]);
  });

  protected readonly verificationOptions = computed((): EChartsOption => {
    const a = this.attendance();
    const pending = a ? Math.max(a.totalAttendance - a.totalVerified - a.totalDeclined, 0) : 0;
    return donut('Verification', [
      { name: 'Verified', value: a?.totalVerified ?? 0, itemStyle: { color: COLORS.blue } },
      { name: 'Declined', value: a?.totalDeclined ?? 0, itemStyle: { color: COLORS.notAllotted } },
      { name: 'Not verified', value: pending, itemStyle: { color: '#cbd5e1' } }
    ]);
  });

  protected readonly districtOptions = computed((): EChartsOption => {
    const rows = [...(this.summary()?.collegesByDistrict ?? [])].sort((a, b) => b.colleges - a.colleges).slice(0, 10);
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 110, right: 30, top: 10, bottom: 20 },
      xAxis: { type: 'value' },
      yAxis: { type: 'category', inverse: true, data: rows.map((r) => r.name) },
      series: [
        {
          type: 'bar',
          data: rows.map((r) => r.colleges),
          itemStyle: { color: '#6d28d9', borderRadius: [0, 4, 4, 0] },
          label: { show: true, position: 'right' }
        }
      ]
    };
  });

  /** Course whose subjects are charted: the clicked course, else the course with most copies. */
  protected readonly subjectScope = computed(() => this.course() ?? this.courseBreakdown()?.rows[0]?.label ?? null);

  protected readonly scopeLabel = computed(() => {
    if (this.subject()) return `${this.course()} › ${this.subject()}`;
    return this.course() ?? 'University';
  });

  protected readonly trendOptions = computed((): EChartsOption => {
    const days = this.trend()?.days ?? [];
    const cumulative = this.trendMode() === 'cumulative';
    const zoom = days.length > 31;
    return {
      tooltip: { trigger: 'axis', valueFormatter: (v: any) => fmt(Number(v)) },
      legend: { top: 0, data: ['Code', 'Copy checked'] },
      grid: { left: 70, right: 30, top: 40, bottom: zoom ? 70 : 40 },
      xAxis: { type: 'category', boundaryGap: !cumulative, data: days.map((d) => d.date), name: 'Date', nameLocation: 'middle', nameGap: 28 },
      yAxis: { type: 'value', name: 'Copies', axisLabel: { formatter: (v: number) => shortNum(v) } },
      dataZoom: zoom ? [{ type: 'inside' }, { type: 'slider', height: 18, bottom: 12 }] : [],
      series: [
        {
          name: 'Code',
          type: cumulative ? 'line' : 'bar',
          smooth: true,
          symbolSize: 6,
          data: days.map((d) => (cumulative ? d.codedCum : d.coded)),
          itemStyle: { color: COLORS.blue },
          areaStyle: cumulative ? { opacity: 0.08 } : undefined
        },
        {
          name: 'Copy checked',
          type: cumulative ? 'line' : 'bar',
          smooth: true,
          symbolSize: 6,
          data: days.map((d) => (cumulative ? d.checkedCum : d.checked)),
          itemStyle: { color: COLORS.received },
          areaStyle: cumulative ? { opacity: 0.12 } : undefined
        }
      ]
    };
  });

  protected readonly courseOptions = computed((): EChartsOption =>
    tcChOptions((this.courseBreakdown()?.rows ?? []).slice(0, TOP_BARS), this.course(), 'Course')
  );

  protected readonly subjectOptions = computed((): EChartsOption =>
    tcChOptions((this.subjectBreakdown()?.rows ?? []).slice(0, TOP_BARS), this.subject(), 'Subject')
  );

  protected readonly hiddenCourses = computed(() => Math.max((this.courseBreakdown()?.rows.length ?? 0) - TOP_BARS, 0));
  protected readonly hiddenSubjects = computed(() => Math.max((this.subjectBreakdown()?.rows.length ?? 0) - TOP_BARS, 0));

  ngOnInit(): void {
    this.http
      .get<{ years: string[]; defaultYear: string }>(`${environment.apiUrl}/dashboard/copy-scan-status/filters`)
      .subscribe({
        next: (res) => {
          this.years.set(res.years ?? []);
          this.year.set(res.defaultYear || res.years?.[0] || '');
          this.loadAll();
        },
        error: () => {
          this.loading.set(false);
          this.error.set('Could not load filters.');
        }
      });
    this.loadAttendance();
  }

  protected onYearChange(value: string): void {
    this.year.set(value);
    this.resetDrill();
    this.loadAll();
  }

  protected onLevelChange(value: 'all' | 'ug' | 'pg'): void {
    this.level.set(value);
    this.resetDrill();
    this.loadAll();
  }

  protected onCourseClick(e: EChartClick): void {
    if (!e.name || e.name === this.course()) return;
    this.course.set(e.name);
    this.subject.set(null);
    this.lotBreakdown.set(null);
    this.loadSubjects();
    this.loadTrend();
  }

  protected onSubjectClick(e: EChartClick): void {
    if (!e.name) return;
    const scope = this.subjectScope();
    if (!scope) return;
    if (!this.course()) this.course.set(scope);
    this.subject.set(e.name);
    this.loadLots();
    this.loadTrend();
  }

  protected setTrendMode(mode: 'cumulative' | 'daily'): void {
    this.trendMode.set(mode);
  }

  protected onFunnelClick(): void {
    this.router.navigate(['/copy-scan-status']);
  }

  protected goToUniversity(): void {
    if (!this.course()) return;
    this.resetDrill();
    this.loadSubjects();
    this.loadTrend();
  }

  protected goToCourse(): void {
    if (!this.subject()) return;
    this.subject.set(null);
    this.lotBreakdown.set(null);
    this.loadTrend();
  }

  protected pct(part: number, whole: number): string {
    return pct(part, whole);
  }

  private resetDrill(): void {
    this.course.set(null);
    this.subject.set(null);
    this.lotBreakdown.set(null);
  }

  private params(): HttpParams {
    return new HttpParams().set('year', this.year()).set('level', this.level());
  }

  private loadAll(): void {
    this.loading.set(true);
    this.error.set('');
    this.http.get<{ stages: PipelineStages }>(`${environment.apiUrl}/dashboard/copy-scan-status`, { params: this.params() }).subscribe({
      next: (res) => {
        this.stages.set(res.stages ?? null);
        this.loading.set(false);
      },
      error: () => {
        this.stages.set(null);
        this.loading.set(false);
        this.error.set('Could not load evaluation pipeline.');
      }
    });
    this.loadTrend();
    this.courseLoading.set(true);
    this.fetchBreakdown(null, null).subscribe({
      next: (res) => {
        this.courseBreakdown.set(res);
        this.courseLoading.set(false);
        this.loadSubjects();
      },
      error: () => {
        this.courseBreakdown.set(null);
        this.courseLoading.set(false);
        this.error.set('Could not load course-wise data.');
      }
    });
  }

  private loadSubjects(): void {
    const scope = this.subjectScope();
    if (!scope) {
      this.subjectBreakdown.set(null);
      return;
    }
    this.subjectLoading.set(true);
    this.fetchBreakdown(scope, null).subscribe({
      next: (res) => {
        this.subjectBreakdown.set(res);
        this.subjectLoading.set(false);
      },
      error: () => {
        this.subjectBreakdown.set(null);
        this.subjectLoading.set(false);
      }
    });
  }

  private loadLots(): void {
    this.lotLoading.set(true);
    this.fetchBreakdown(this.course(), this.subject()).subscribe({
      next: (res) => {
        this.lotBreakdown.set(res);
        this.lotLoading.set(false);
      },
      error: () => {
        this.lotBreakdown.set(null);
        this.lotLoading.set(false);
      }
    });
  }

  private loadTrend(): void {
    this.trendLoading.set(true);
    this.http
      .get<TrendResponse>(`${environment.apiUrl}/dashboard/copy-scan-status/trend`, {
        params: this.drillParams(this.course(), this.subject())
      })
      .subscribe({
        next: (res) => {
          this.trend.set(res);
          this.trendLoading.set(false);
        },
        error: () => {
          this.trend.set(null);
          this.trendLoading.set(false);
        }
      });
  }

  private fetchBreakdown(course: string | null, subject: string | null) {
    return this.http.get<BreakdownResponse>(`${environment.apiUrl}/dashboard/copy-scan-status/breakdown`, {
      params: this.drillParams(course, subject)
    });
  }

  private drillParams(course: string | null, subject: string | null): HttpParams {
    let params = this.params();
    if (course) params = params.set('course', course);
    if (course && subject) params = params.set('subject', subject);
    return params;
  }

  private loadAttendance(): void {
    const params = new HttpParams().set('page', '1').set('pageSize', '25');
    this.http
      .get<{ summary: AttendanceSummary }>(`${environment.apiUrl}/dashboard/attendance-verification-summary`, { params })
      .subscribe({
        next: (res) => this.attendance.set(res.summary ?? null),
        error: () => this.attendance.set(null)
      });
  }
}

function donut(name: string, data: { name: string; value: number; itemStyle: { color: string } }[]): EChartsOption {
  const total = data.reduce((n, d) => n + d.value, 0);
  return {
    tooltip: { trigger: 'item', formatter: (p: any) => `${p.name}: <b>${fmt(p.value)}</b> (${p.percent}%)` },
    legend: { bottom: 0 },
    title: {
      text: fmt(total),
      subtext: name,
      left: 'center',
      top: '36%',
      textStyle: { fontSize: 18, fontWeight: 700, color: '#1d2939' },
      subtextStyle: { fontSize: 12, color: '#667085' }
    },
    series: [
      {
        type: 'pie',
        radius: ['52%', '74%'],
        center: ['50%', '45%'],
        label: { show: false },
        data
      }
    ]
  };
}

/** Grouped columns: total copies (TC) vs checked (Ch); the selected category stays bright. */
function tcChOptions(rows: BreakdownRow[], selected: string | null, axisName: string): EChartsOption {
  const fade = (label: string) => (selected && label !== selected ? 0.35 : 1);
  return {
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: any) => {
        const r = rows[params[0]?.dataIndex];
        if (!r) return '';
        return [
          `<b>${r.label}</b>`,
          `Total copies (TC): ${fmt(r.coded)}`,
          `Checked (Ch): ${fmt(r.received)} (${pct(r.received, r.coded)})`,
          `With evaluator: ${fmt(Math.max(r.allotted - r.received, 0))}`,
          `Not allotted: ${fmt(Math.max(r.coded - r.allotted, 0))}`
        ].join('<br/>');
      }
    },
    legend: { top: 0, data: ['Total copies (TC)', 'Checked (Ch)'] },
    grid: { left: 60, right: 20, top: 40, bottom: 90 },
    xAxis: {
      type: 'category',
      data: rows.map((r) => r.label),
      name: axisName,
      nameLocation: 'middle',
      nameGap: 76,
      axisLabel: { rotate: 35, interval: 0, width: 110, overflow: 'truncate' }
    },
    yAxis: { type: 'value', axisLabel: { formatter: (v: number) => shortNum(v) } },
    series: [
      {
        name: 'Total copies (TC)',
        type: 'bar',
        barMaxWidth: 26,
        data: rows.map((r) => ({ value: r.coded, itemStyle: { color: COLORS.blue, opacity: fade(r.label) } })),
        itemStyle: { color: COLORS.blue, borderRadius: [4, 4, 0, 0] }
      },
      {
        name: 'Checked (Ch)',
        type: 'bar',
        barMaxWidth: 26,
        data: rows.map((r) => ({ value: r.received, itemStyle: { color: COLORS.received, opacity: fade(r.label) } })),
        itemStyle: { color: COLORS.received, borderRadius: [4, 4, 0, 0] },
        label: {
          show: rows.length <= 12,
          position: 'top',
          fontSize: 10,
          formatter: (p: any) => pct(rows[p.dataIndex]?.received ?? 0, rows[p.dataIndex]?.coded ?? 0)
        }
      }
    ]
  };
}

function shortNum(v: number): string {
  if (v >= 100000) return `${Math.round(v / 10000) / 10}L`;
  if (v >= 1000) return `${Math.round(v / 100) / 10}K`;
  return String(v);
}

function pct(part: number, whole: number): string {
  if (!whole) return '—';
  return `${Math.round((part / whole) * 1000) / 10}%`;
}

function fmt(n: number): string {
  return new Intl.NumberFormat('en-IN').format(n || 0);
}
