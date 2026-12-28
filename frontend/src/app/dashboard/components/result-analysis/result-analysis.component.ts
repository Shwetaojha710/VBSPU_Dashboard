import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  HostListener,
  inject,
  linkedSignal,
  OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { EChartsOption } from 'echarts';
import { environment } from '../../../../environments/environment';
import { EchartDirective } from '../echart/echart.directive';
import { PagerComponent } from '../pager/pager.component';
import { printResultDocument, renderChartForPrint, resultPrintHtml, type RenderSize, type ResultPrintData } from '../result-print';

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

/** One college row of the College Wise Result. A null code is students not in Student_Data. */
interface RaCollege {
  collegeCode: string | null;
  collegeName: string;
  students: number;
  pass: number;
  fail: number;
  absent: number;
}

/** One student of a college list, with the marks of each paper by paper code. */
interface RaStudent {
  rollNo: string;
  name: string;
  copyCodes: string;
  result: string;
  papers: Record<string, number | string>;
  /** The copy code of each paper, by paper code. */
  copies: Record<string, string>;
}

/** One student of a paper list. */
interface RaPaperStudent {
  rollNo: string;
  copyCode: string;
  name: string;
  collegeCode: string | null;
  collegeName: string;
  marks: number | null;
  marksText: string;
}

type RaBand = 'all' | 'pass' | 'fail' | 'absent';

const RA_BAND_LABEL: Record<RaBand, string> = { all: 'All students', pass: 'Pass', fail: 'Fail', absent: 'Absent / UFM' };

/** Same colours as the Evaluation Report, so a paper has the same colour on both screens. */
const PAPER_PALETTE = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#65a30d', '#ea580c', '#4f46e5', '#0d9488', '#a16207'];

const UNIVERSITY_NAME = 'Veer Bahadur Singh Purvanchal University, Jaunpur';

const fmt = (n: number): string => n.toLocaleString('en-IN');

const stamp = (iso: string): string => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  const h = d.getHours();
  return `${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(h % 12 || 12)}:${p(d.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
};

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const matches = (haystack: string, q: string): boolean => haystack.toLowerCase().includes(q.toLowerCase());

/** VC dashboard panel: the Result Analysis of the Evaluation Report, with its college table, print and Excel. */
@Component({
  selector: 'app-result-analysis',
  imports: [DecimalPipe, FormsModule, EchartDirective, PagerComponent],
  templateUrl: './result-analysis.component.html',
  styleUrls: ['../../pages/vc-drilldown/vc-section.scss', './result-analysis.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResultAnalysisComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** Stops the background check once the panel is closed. */
  private closed = false;
  private raSeq = 0;
  private raCollegeSeq = 0;
  private raStudentSeq = 0;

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

  // College wise result and the lists behind its counts
  protected readonly raColleges = signal<RaCollege[] | null>(null);
  protected readonly raCollegesLoading = signal(false);
  protected readonly raCollegesError = signal('');
  protected readonly collegePageSize = signal(10);
  /** The course box: a button that opens a list with a search inside it, as on the Evaluation Report. */
  protected readonly courseOpen = signal(false);
  protected readonly courseQuery = signal('');
  protected readonly courseOptions = computed(() => {
    const q = this.courseQuery().trim();
    const selected = this.courseId();
    return this.courses().filter((c) => c.courseId === selected || !q || matches(`${c.course} ${c.type}`, q));
  });

  protected toggleCourse(): void {
    this.courseOpen.update((open) => !open);
  }

  protected pickCourse(courseId: number): void {
    this.courseOpen.set(false);
    this.courseQuery.set('');
    this.selectCourse(courseId);
  }

  /** Clicking anywhere outside the course list closes it. */
  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: Event): void {
    if (this.courseOpen() && !this.host.nativeElement.contains(event.target as Node)) {
      this.courseOpen.set(false);
    }
  }

  /** Marks below the course's pass line (25 for B. A. semester 3, 27 where the pass line is 27) show in red. */
  protected isBelowPass(value: unknown): boolean {
    return typeof value === 'number' && value < this.raPass();
  }

  protected readonly raCollegeSearch = signal('');
  /** College rows matching the search box (college code or name). */
  protected readonly raCollegeFiltered = computed(() => {
    const q = this.raCollegeSearch().trim();
    const code = this.collegeCode();
    return (this.raColleges() ?? []).filter(
      (c) => (!code || c.collegeCode === code) && (!q || matches(`${c.collegeCode ?? ''} ${c.collegeName}`, q)),
    );
  });
  /** Whether the suggestion list under the college box is open. */
  protected readonly raCollegeSuggestOpen = signal(false);
  /** The college picked in the top box (its code), or null for all colleges. */
  protected readonly collegeCode = signal<string | null>(null);
  protected readonly collegeName = signal('');
  /** What is typed in the top box. */
  protected readonly collegeText = signal('');
  /** Colleges whose code or name matches the typed text, at most eight. Only colleges with a code can be picked. */
  protected readonly raCollegeSuggestions = computed(() => {
    const q = this.collegeText().trim();
    if (!q) return [];
    return (this.raColleges() ?? []).filter((c) => c.collegeCode !== null && matches(`${c.collegeCode} ${c.collegeName}`, q)).slice(0, 8);
  });

  protected onCollegeTyped(text: string): void {
    this.collegeText.set(text);
    this.raCollegeSuggestOpen.set(true);
    if (!text.trim()) this.clearCollege();
  }

  /** Picks a college: the whole panel follows it. */
  protected pickCollege(event: MouseEvent, c: RaCollege): void {
    event.preventDefault();
    this.applyCollege(c);
  }

  /** Enter picks the first suggestion. */
  protected onCollegeEnter(event: Event): void {
    const first = this.raCollegeSuggestions()[0];
    if (!first) return;
    event.preventDefault();
    this.applyCollege(first);
  }

  /** Leaving the box without picking puts back the college that is chosen. */
  protected onCollegeBlur(): void {
    this.raCollegeSuggestOpen.set(false);
    this.collegeText.set(this.collegeCode() ?? '');
  }

  private applyCollege(c: RaCollege): void {
    this.collegeCode.set(c.collegeCode);
    this.collegeName.set(c.collegeName);
    this.collegeText.set(c.collegeCode ?? '');
    this.raCollegeSuggestOpen.set(false);
    this.loadRa();
  }

  /** All colleges again. */
  private clearCollege(): void {
    if (!this.collegeCode()) return;
    this.collegeCode.set(null);
    this.collegeName.set('');
    this.loadRa();
  }

  protected readonly raCollegePage = linkedSignal({ source: () => this.raCollegeFiltered(), computation: () => 0 });
  protected readonly raCollegePageRows = computed(() => {
    const rows = this.raCollegeFiltered();
    const size = this.collegePageSize();
    const start = this.raCollegePage() * size;
    return rows.slice(start, start + size);
  });
  /** The list opened from a count: a college, or one paper and marks band. */
  protected readonly raStudentsOpen = signal<{ kind: 'college' | 'paper'; title: string; label: string } | null>(null);
  protected readonly raStudents = signal<RaStudent[]>([]);
  protected readonly raPaperStudents = signal<RaPaperStudent[]>([]);
  protected readonly raStudentsLoading = signal(false);
  protected readonly raStudentsError = signal('');
  protected readonly raStudentQuery = signal('');

  /** Rows of the course and semester chosen above. The pass and fail cards and table use these. */
  protected readonly rows = computed<ResultSummaryRow[]>(() => {
    const id = this.courseId();
    const sem = this.semNo();
    if (this.collegeCode()) {
      // One college: its own numbers for the chosen semester, from the same analysis as the paper table.
      const a = this.ra();
      if (!a || a.courseId !== id) return [];
      const g = a.aggregate;
      const pass = g.bands.slice(1).reduce((t, v) => t + v, 0);
      return [
        {
          courseId: id ?? 0,
          course: this.courseLabel(),
          type: '',
          semNo: a.semNo,
          total: g.total,
          pass,
          fail: g.bands[0] ?? 0,
          absent: g.absent,
          pending: g.pending,
          passPct: g.total ? Math.round((pass / g.total) * 1000) / 10 : null,
        },
      ];
    }
    return (this.summary() ?? []).filter((r) => r.courseId === id && (!sem || r.semNo === sem));
  });

  protected readonly cardScope = computed(() => {
    const sem = this.semNo() ? `Semester ${this.semNo()}` : 'All semesters';
    return this.collegeCode() ? `${this.collegeName()} · ${sem}` : sem;
  });

  protected readonly courseLabel = computed(() => {
    const c = this.courses().find((x) => x.courseId === this.courseId());
    return c ? `${c.course}${c.type ? ` (${c.type})` : ''}` : '';
  });

  protected readonly totals = computed(() => {
    const rows = this.rows();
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

  /** Rows of the open college list, narrowed by the search box. */
  protected readonly raStudentRows = computed(() => {
    const q = this.raStudentQuery().trim();
    return this.raStudents().filter((s) => !q || matches(`${s.rollNo} ${s.copyCodes} ${s.name}`, q));
  });

  /** Rows of the open paper list, narrowed by the search box. */
  /** How many students of the open college list passed, failed, or are absent / UFM. */
  protected readonly studentCounts = computed(() => {
    const rows = this.raStudentRows();
    const count = (result: string) => rows.filter((s) => s.result === result).length;
    return { pass: count('Pass'), fail: count('Fail'), absent: count('Absent / UFM') };
  });

  protected readonly raPaperStudentRows = computed(() => {
    const q = this.raStudentQuery().trim();
    return this.raPaperStudents().filter((s) => !q || matches(`${s.rollNo} ${s.copyCode} ${s.name}`, q));
  });

  /** Pass line for the paper bands: MIN_TH in semester 1 and 3, otherwise 40. */
  protected readonly raPass = computed(() => this.ra()?.papers.find((p) => (p.minTh ?? 0) > 0)?.minTh ?? 40);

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
    const college = this.collegeCode() ? ` · ${this.collegeCode()} ${this.collegeName()}` : '';
    return `${this.courseLabel()} · Semester ${a.semNo}${college} · Data as on ${stamp(a.loadedAt)}`;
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
    this.collegeCode.set(null);
    this.collegeName.set('');
    this.collegeText.set('');
    this.semNo.set('');
    this.semesters.set([]);
    this.ra.set(null);
    this.raColleges.set(null);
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

  /** Loads the paper bands, the aggregate and the college table. Search also refreshes the pass and fail table. */
  protected loadRa(fresh = false): void {
    const courseId = this.courseId();
    const sem = this.semNo();
    if (!courseId || !sem) return;
    if (fresh && !this.building()) this.loadSummary(true);
    this.loadRaColleges(courseId, sem);
    const seq = ++this.raSeq;
    this.raLoading.set(true);
    this.raError.set('');
    const params: Record<string, string> = { courseId: String(courseId), sem };
    const college = this.collegeCode();
    if (college) params['college'] = college;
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
    const courseId = this.courseId();
    const sem = this.semNo();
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
    const label = band === 6 ? 'All students' : (this.paperLabels()[band] ?? '');
    this.raStudentsOpen.set({ kind: 'paper', title: `${paper.code} · ${paper.title}`, label });
    this.raPaperStudents.set([]);
    this.raStudentQuery.set('');
    this.raStudentsError.set('');
    const courseId = this.courseId();
    const sem = this.semNo();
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
      .get<{ rows: ResultSummaryRow[]; done?: number; total?: number }>(url, { observe: 'response' })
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

  /** Heading of a table or chart: the nearest heading above it in its card. */
  private headingOf(el: HTMLElement): string {
    let n = el.previousElementSibling;
    while (n) {
      if (/^H[2-4]$/.test(n.tagName)) return n.textContent?.trim() ?? '';
      n = n.previousElementSibling;
    }
    return el.closest('.rs, .ra')?.querySelector('h2, h3')?.textContent?.trim() ?? '';
  }

  /** The Result Analysis as the portal's PDF lays it out: the data for the print and for the PDF. */
  private async resultPrintData(): Promise<ResultPrintData | null> {
    const a = this.ra();
    if (!a) return null;
    const echarts = await import('echarts');
    const chartUrl = (index: number, size?: RenderSize): string => {
      const el = Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('.ra__chart'))[index];
      const inst = el ? echarts.getInstanceByDom(el) : undefined;
      return inst ? renderChartForPrint(echarts, inst, size) : '';
    };
    return {
        courseLabel: this.courseLabel(),
        semNo: a.semNo,
        loadedAt: a.loadedAt,
        papers: a.papers.map((p, i) => ({ code: p.code, title: p.title, absent: p.absent, bands: p.bands, total: p.total, color: PAPER_PALETTE[i % PAPER_PALETTE.length] })),
        paperLabels: this.paperLabels(),
        aggregate: { absent: a.aggregate.absent, bands: a.aggregate.bands, total: a.aggregate.total },
        aggLabels: this.aggLabels(),
        colleges: this.raCollegeFiltered(),
        passFail: { label: `${this.courseLabel()} · ${this.cardScope()}`, totals: this.totals(), rows: this.rows() },
        paperChartUrl: chartUrl(0, { width: 620, height: 460, legend: false }),
        aggChartUrl: chartUrl(1),
    };
  }

  /** PDF download: the same content as the print. */
  protected async downloadPdf(): Promise<void> {
    const d = await this.resultPrintData();
    if (!d) return;
    const { saveResultPdf } = await import('../result-pdf');
    saveResultPdf(d);
  }

  /** Print: the Result Analysis as the portal's PDF lays it out. */
  protected async print(): Promise<void> {
    const d = await this.resultPrintData();
    if (d) printResultDocument(resultPrintHtml(d));
  }

  /** Excel: every table of the panel (paper, college and pass and fail), each under its heading, as an .xls file. */
  protected exportExcel(): void {
    const source = this.host.nativeElement;
    const tables = Array.from(source.querySelectorAll<HTMLTableElement>('table')).filter((t) => !t.closest('.ra-modal'));
    const sections = tables
      .map((t) => {
        const copy = t.cloneNode(true) as HTMLTableElement;
        copy.querySelectorAll<HTMLElement>('button.ra-link').forEach((b) => b.replaceWith(...Array.from(b.childNodes)));
        copy.setAttribute('border', '1');
        return `<h3>${escapeHtml(this.headingOf(t))}</h3>${copy.outerHTML}`;
      })
      .join('<br/>');
    const html =
      '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><meta charset="utf-8"></head><body>' +
      `<p><b>${escapeHtml(UNIVERSITY_NAME)}</b></p>` +
      `<p>Result status · ${escapeHtml(this.courseLabel())} · Semester ${escapeHtml(this.semNo() || 'all')}</p>` +
      sections +
      '</body></html>';
    const blob = new Blob(['\uFEFF' + html], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `result_status_${(this.semNo() || 'all')}_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.xls`;
    a.click();
    URL.revokeObjectURL(url);
  }
}
