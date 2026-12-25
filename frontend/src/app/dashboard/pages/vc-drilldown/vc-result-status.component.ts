import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  linkedSignal,
  OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { environment } from '../../../../environments/environment';
import { EchartDirective } from '../../components/echart/echart.directive';
import { PagerComponent } from '../../components/pager/pager.component';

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

const PRINT_CSS = `
@page { size: A4 landscape; margin: 10mm; }
#vc-print-host { display: none; }
@media print {
  body > *:not(#vc-print-host) { display: none !important; }
  html, body { height: auto !important; overflow: visible !important; }
  #vc-print-host { display: block !important; color: #000; font-family: Arial, Helvetica, sans-serif; }
  #vc-print-host * { max-height: none !important; overflow: visible !important; }
  #vc-print-host div, #vc-print-host section, #vc-print-host article { height: auto !important; min-height: 0 !important; }
  #vc-print-host table { width: 100%; border-collapse: collapse; font-size: 10px; }
  #vc-print-host img { max-width: 100%; height: auto; page-break-inside: avoid; }
  #vc-print-host .ra-modal { display: none !important; }
  #vc-print-host h2, #vc-print-host h3, #vc-print-host h4 { page-break-after: avoid; }
  #vc-print-host td, #vc-print-host th { border: 1px solid #666; padding: 3px 5px; }
  #vc-print-host tr { page-break-inside: avoid; }
  #vc-print-host thead { display: table-header-group; }
}`;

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
  selector: 'app-vc-result-status',
  imports: [DecimalPipe, FormsModule, RouterLink, EchartDirective, PagerComponent],
  templateUrl: './vc-result-status.component.html',
  styleUrls: ['./vc-section.scss', './vc-result-status.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VcResultStatusComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly cdr = inject(ChangeDetectorRef);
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
  protected readonly raCollegePage = linkedSignal({ source: () => this.raColleges(), computation: () => 0 });
  protected readonly raCollegePageRows = computed(() => {
    const rows = this.raColleges() ?? [];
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
  protected readonly rows = computed(() => {
    const id = this.courseId();
    const sem = this.semNo();
    return (this.summary() ?? []).filter((r) => r.courseId === id && (!sem || r.semNo === sem));
  });

  protected readonly cardScope = computed(() => (this.semNo() ? `Semester ${this.semNo()}` : 'All semesters'));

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
    const rows = this.raColleges() ?? [];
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

  /** Shows every row of the paged college table, for the printed copy. Returns the function that puts the page back. */
  private showAllRowsForPrint(): () => void {
    const savedPage = this.raCollegePage();
    const savedSize = this.collegePageSize();
    this.raCollegePage.set(0);
    this.collegePageSize.set(1000000);
    this.cdr.detectChanges();
    return () => {
      this.raCollegePage.set(savedPage);
      this.collegePageSize.set(savedSize);
      this.cdr.detectChanges();
    };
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

  /** Print: the panel as it is on screen (cards, charts, tables, every row), without buttons, filters and inputs. */
  protected async print(): Promise<void> {
    const echarts = await import('echarts');
    const restore = this.showAllRowsForPrint();
    const source = this.host.nativeElement;
    const copy = source.cloneNode(true) as HTMLElement;
    restore();
    const liveCharts = Array.from(source.querySelectorAll<HTMLElement>('.ra__chart'));
    const copyCharts = Array.from(copy.querySelectorAll<HTMLElement>('.ra__chart'));
    liveCharts.forEach((el, k) => {
      const inst = echarts.getInstanceByDom(el);
      const target = copyCharts[k];
      if (!inst || !target) return;
      const img = document.createElement('img');
      img.src = inst.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' });
      img.alt = this.headingOf(el);
      target.replaceWith(img);
    });
    copy.querySelectorAll<HTMLElement>('button.ra-link').forEach((b) => b.replaceWith(...Array.from(b.childNodes)));
    copy
      .querySelectorAll('button, input, select, app-pager, a, .rs__filters, .rs__actions, .ra-modal, .rs__link')
      .forEach((el) => el.remove());
    const host = document.createElement('div');
    host.id = 'vc-print-host';
    const title = `Result status · ${this.courseLabel()} · Semester ${this.semNo() || 'all'} · Report as on ${stamp(new Date().toISOString())}`;
    host.innerHTML = `<p style="text-align:center;font-weight:bold;font-size:16px;margin:0 0 4px">${escapeHtml(UNIVERSITY_NAME)}</p><p style="font-size:12px;margin:0 0 8px">${escapeHtml(title)}</p>`;
    host.appendChild(copy);
    const style = document.createElement('style');
    style.textContent = PRINT_CSS;
    document.head.appendChild(style);
    document.body.appendChild(host);
    // The print can open before the chart images are decoded; wait for them and for one screen refresh.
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
