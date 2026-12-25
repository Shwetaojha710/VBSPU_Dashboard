import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { environment } from '../../../../environments/environment';
import { EchartDirective } from '../../components/echart/echart.directive';

interface ResultCourse {
  courseId: number;
  course: string;
  type: string;
}

interface ResultSummaryRow {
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

/** One paper: its students in each band (same shape as the Evaluation Report). */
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

/** Same colours as the Evaluation Report, so a paper has the same colour on both screens. */
const PAPER_PALETTE = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#4f46e5', '#0d9488', '#a16207'];

const fmt = (n: number): string => n.toLocaleString('en-IN');

const stamp = (iso: string): string => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  const h = d.getHours();
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(h % 12 || 12)}:${p(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
};

/** VC dashboard panel: the Result Analysis of the Evaluation Report, plus pass and fail by semester. */
@Component({
  selector: 'app-vc-result-status',
  imports: [DecimalPipe, FormsModule, RouterLink, EchartDirective],
  templateUrl: './vc-result-status.component.html',
  styleUrls: ['./vc-section.scss', './vc-result-status.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcResultStatusComponent implements OnInit {
  private readonly http = inject(HttpClient);
  /** Stops the background check once the panel is closed. */
  private closed = false;
  private raSeq = 0;

  protected readonly courses = signal<ResultCourse[]>([]);
  protected readonly courseId = signal<number | null>(null);
  protected readonly summary = signal<ResultSummaryRow[] | null>(null);
  protected readonly building = signal(false);
  protected readonly progress = signal({ done: 0, total: 0 });
  protected readonly error = signal('');

  // Result Analysis (paper-wise bands and the student aggregate) for the chosen course and semester
  protected readonly semesters = signal<string[]>([]);
  protected readonly semNo = signal('');
  protected readonly ra = signal<RaAnalysis | null>(null);
  protected readonly raLoading = signal(false);
  protected readonly raError = signal('');

  protected readonly rows = computed(() => {
    const id = this.courseId();
    return (this.summary() ?? []).filter((r) => r.courseId === id);
  });

  protected readonly courseLabel = computed(() => {
    const c = this.courses().find((x) => x.courseId === this.courseId());
    return c ? `${c.course}${c.type ? ` (${c.type})` : ''}` : '';
  });

  /** The semester chosen above, or every semester when none is chosen. The cards use these rows. */
  protected readonly focusRows = computed(() => {
    const sem = this.semNo();
    return sem ? this.rows().filter((r) => r.semNo === sem) : this.rows();
  });

  protected readonly cardScope = computed(() => (this.semNo() ? `Semester ${this.semNo()}` : 'All semesters'));

  protected readonly totals = computed(() => {
    const rows = this.focusRows();
    const sum = (f: (r: ResultSummaryRow) => number) => rows.reduce((t, r) => t + f(r), 0);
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

  /** Pass line for the paper bands: MIN_TH in semester 1 and 3, otherwise 40. */
  private readonly raPass = computed(() => this.ra()?.papers.find((p) => (p.minTh ?? 0) > 0)?.minTh ?? 40);

  protected readonly paperLabels = computed(() => {
    const p = this.raPass();
    return ['Absent / UFM', `0 – ${p}`, `${p} – 50`, '50 – 60', '60 – 75', '75 & above'];
  });

  /** Aggregate bands are percentages of full marks; the pass line is 40% unless MIN_TH applies. */
  protected readonly aggLabels = computed(() => {
    const p = Math.round((this.ra()?.aggregate.minPct ?? 40) * 10) / 10;
    return ['Absent / UFM', `0 – ${p}%`, `${p} – 50%`, '50 – 60%', '60 – 75%', '75 & above'];
  });

  protected readonly raSubtitle = computed(() => {
    const a = this.ra();
    if (!a || !this.courseLabel()) return 'Marks bands for each paper, and the student aggregate, for one course and semester.';
    return `${this.courseLabel()} · Semester ${a.semNo} · Data as on ${stamp(a.loadedAt)}`;
  });

  /** Students per band for each paper, one line per paper. */
  protected readonly paperChartOptions = computed<EChartsOption>(() => {
    const papers = this.ra()?.papers ?? [];
    return {
      tooltip: { trigger: 'axis', confine: true, axisPointer: { type: 'line' } },
      legend: { type: 'scroll', top: 0, textStyle: { fontSize: 11 } },
      grid: { left: 8, right: 16, top: 56, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: this.paperLabels(), axisLabel: { fontSize: 11, color: '#627486' } },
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

  /** Student count per aggregate band, with the share of all counted students. */
  protected readonly aggChartOptions = computed<EChartsOption>(() => {
    const agg = this.ra()?.aggregate;
    const total = agg?.total ?? 0;
    const values = agg ? [agg.absent, ...agg.bands] : [0, 0, 0, 0, 0, 0];
    return {
      tooltip: { trigger: 'axis', confine: true, axisPointer: { type: 'shadow' } },
      grid: { left: 8, right: 16, top: 56, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: this.aggLabels(), axisLabel: { fontSize: 11, color: '#627486' } },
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

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.closed = true));
  }

  ngOnInit(): void {
    this.http.get<{ courses: ResultCourse[] }>(`${environment.apiUrl}/dashboard/result-analysis`).subscribe({
      next: (res) => {
        this.courses.set(res.courses);
        const first = res.courses[0];
        if (first) this.selectCourse(first.courseId);
      },
      error: () => this.error.set('Courses are not available right now.'),
    });
    this.loadSummary();
  }

  /** Choosing a course lists its semesters and loads the first one (semester 3 when it exists). */
  protected selectCourse(courseId: number): void {
    const seq = ++this.raSeq;
    this.courseId.set(courseId);
    this.semNo.set('');
    this.semesters.set([]);
    this.ra.set(null);
    this.raLoading.set(true);
    this.raError.set('');
    this.http
      .get<{ semesters: string[] }>(`${environment.apiUrl}/dashboard/result-analysis`, { params: { courseId: String(courseId) } })
      .subscribe({
        next: (res) => {
          if (seq !== this.raSeq) return;
          this.semesters.set(res.semesters);
          const sem = res.semesters.includes('3') ? '3' : (res.semesters[0] ?? '');
          if (sem) this.selectSem(sem);
          else this.raLoading.set(false);
        },
        error: () => {
          if (seq === this.raSeq) this.raFail();
        },
      });
  }

  protected selectSem(sem: string): void {
    this.semNo.set(sem);
    this.loadRa();
  }

  /** Loads the paper bands and the aggregate. The Search button asks the server for fresh numbers. */
  protected loadRa(fresh = false): void {
    const courseId = this.courseId();
    const sem = this.semNo();
    if (!courseId || !sem) return;
    // Search also refreshes the pass and fail table, so both show the same numbers.
    if (fresh && !this.building()) this.loadSummary(true);
    const seq = ++this.raSeq;
    this.raLoading.set(true);
    this.raError.set('');
    const params: Record<string, string> = { courseId: String(courseId), sem };
    if (fresh) params['fresh'] = '1';
    this.http.get<RaAnalysis>(`${environment.apiUrl}/dashboard/result-analysis`, { params }).subscribe({
      next: (res) => {
        if (seq !== this.raSeq) return;
        this.ra.set(res);
        this.raLoading.set(false);
      },
      error: () => {
        if (seq === this.raSeq) this.raFail();
      },
    });
  }

  private raFail(): void {
    this.raError.set('Result analysis is not available right now. Please try again.');
    this.raLoading.set(false);
  }

  protected paperCells(p: RaPaper): number[] {
    return [p.absent, ...p.bands];
  }

  protected paperColor(index: number): string {
    return PAPER_PALETTE[index % PAPER_PALETTE.length];
  }

  protected passPctText(p: number | null): string {
    return p === null ? '—' : `${p.toFixed(1)}%`;
  }

  /** The first load builds the table in the background; the panel checks back until it is ready. */
  protected loadSummary(fresh = false): void {
    this.building.set(true);
    this.error.set('');
    const url = `${environment.apiUrl}/dashboard/result-analysis/summary${fresh ? '?fresh=1' : ''}`;
    this.http
      .get<{ rows: ResultSummaryRow[]; done?: number; total?: number }>(url, {
        observe: 'response',
      })
      .subscribe({
        next: (res) => {
          const body = res.body;
          if (res.status === 202 || !body?.rows) {
            this.progress.set({ done: body?.done ?? 0, total: body?.total ?? 0 });
            if (!this.closed) setTimeout(() => this.loadSummary(), 4000);
            return;
          }
          this.summary.set(body.rows);
          this.building.set(false);
        },
        error: (err: { status?: number }) => {
          // The server may be restarting; try again shortly instead of failing.
          const status = err?.status ?? 0;
          if (status === 0 || status === 502 || status === 503 || status === 504) {
            if (!this.closed) setTimeout(() => this.loadSummary(), 5000);
            return;
          }
          this.building.set(false);
          this.error.set('Pass and fail table is not available right now. Please try again.');
        },
      });
  }
}
