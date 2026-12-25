import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { environment } from '../../../../environments/environment';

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

/** VC dashboard panel: pass and fail for one course, semester by semester. */
@Component({
  selector: 'app-vc-result-status',
  imports: [DecimalPipe, FormsModule, RouterLink],
  templateUrl: './vc-result-status.component.html',
  styleUrls: ['./vc-section.scss', './vc-result-status.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcResultStatusComponent implements OnInit {
  private readonly http = inject(HttpClient);
  /** Stops the background check once the panel is closed. */
  private closed = false;

  protected readonly courses = signal<ResultCourse[]>([]);
  protected readonly courseId = signal<number | null>(null);
  protected readonly summary = signal<ResultSummaryRow[] | null>(null);
  protected readonly building = signal(false);
  protected readonly progress = signal({ done: 0, total: 0 });
  protected readonly error = signal('');

  protected readonly rows = computed(() => {
    const id = this.courseId();
    return (this.summary() ?? []).filter((r) => r.courseId === id);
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

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.closed = true));
  }

  ngOnInit(): void {
    this.http.get<{ courses: ResultCourse[] }>(`${environment.apiUrl}/dashboard/result-analysis`).subscribe({
      next: (res) => {
        this.courses.set(res.courses);
        this.courseId.set(res.courses[0]?.courseId ?? null);
      },
      error: () => this.error.set('Courses are not available right now.'),
    });
    this.loadSummary();
  }

  protected passPctText(p: number | null): string {
    return p === null ? '—' : `${p.toFixed(1)}%`;
  }

  /** The first load builds the table in the background; the panel checks back until it is ready. */
  protected loadSummary(): void {
    this.building.set(true);
    this.error.set('');
    this.http
      .get<{ rows: ResultSummaryRow[]; done?: number; total?: number }>(`${environment.apiUrl}/dashboard/result-analysis/summary`, {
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
