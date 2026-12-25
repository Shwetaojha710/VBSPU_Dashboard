import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, linkedSignal, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { environment } from '../../../../environments/environment';
import { PagerComponent } from '../../components/pager/pager.component';

interface ReportCollege {
  collegeCode: string;
  collegeName: string;
  type: string;
  examCentreCode: string;
  examCentre: string | null;
  nodalCentreCode: string;
  students: number;
}

interface EvaluationReport {
  loadedAt: string;
  colleges: ReportCollege[];
}

interface CentreRow {
  code: string;
  name: string;
  nodal: string;
  colleges: number;
  students: number;
}

const RETRY_MS = 3000;
const MAX_TRIES = 60;

/** VC dashboard panel: students of every college, grouped by the exam centre they sit in. */
@Component({
  selector: 'app-vc-college-students',
  imports: [DatePipe, DecimalPipe, FormsModule, PagerComponent, RouterLink],
  templateUrl: './vc-college-students.component.html',
  styleUrls: ['./vc-section.scss', '../../components/result-analysis/result-analysis.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcCollegeStudentsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private closed = false;

  protected readonly report = signal<EvaluationReport | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly search = signal('');

  protected readonly stats = computed(() => {
    const rows = this.report()?.colleges ?? [];
    const students = rows.reduce((t, r) => t + r.students, 0);
    const campus = rows.filter((r) => r.type === 'campus');
    const colleges = new Set(rows.filter((r) => r.type !== 'campus').map((r) => r.collegeCode));
    const withCentre = rows.filter((r) => r.examCentreCode);
    return {
      students,
      withoutCentre: students - withCentre.reduce((t, r) => t + r.students, 0),
      colleges: colleges.size,
      campusColleges: new Set(campus.map((r) => r.collegeCode)).size,
      campusStudents: campus.reduce((t, r) => t + r.students, 0),
      centres: new Set(withCentre.map((r) => r.examCentreCode)).size,
    };
  });

  /** One row per exam centre, biggest first. */
  protected readonly centres = computed<CentreRow[]>(() => {
    const map = new Map<string, { code: string; name: string; nodal: string; colleges: Set<string>; students: number }>();
    for (const r of this.report()?.colleges ?? []) {
      if (!r.examCentreCode) continue;
      const row = map.get(r.examCentreCode) ?? {
        code: r.examCentreCode,
        name: r.examCentre ?? '',
        nodal: r.nodalCentreCode,
        colleges: new Set<string>(),
        students: 0,
      };
      row.colleges.add(r.collegeCode);
      row.students += r.students;
      map.set(r.examCentreCode, row);
    }
    return [...map.values()]
      .map((r) => ({ code: r.code, name: r.name, nodal: r.nodal, colleges: r.colleges.size, students: r.students }))
      .sort((a, b) => b.students - a.students);
  });

  /** Exam centres after the search text is applied. */
  protected readonly filteredCentres = computed(() => {
    const q = this.search().trim().toLowerCase();
    return q
      ? this.centres().filter((c) => `${c.code} ${c.name} ${c.nodal}`.toLowerCase().includes(q))
      : this.centres();
  });

  protected readonly pageSize = signal(20);
  /** Back to the first page whenever the search or the list changes. */
  protected readonly page = linkedSignal({ source: () => this.filteredCentres(), computation: () => 0 });
  protected readonly pagedCentres = computed(() => {
    const start = this.page() * this.pageSize();
    return this.filteredCentres().slice(start, start + this.pageSize());
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.closed = true));
  }

  ngOnInit(): void {
    this.load(0);
  }

  /** The Evaluation Report is built on the server; wait for it, then show it. */
  private load(attempt: number): void {
    this.loading.set(true);
    this.http.get<EvaluationReport>(`${environment.apiUrl}/dashboard/evaluation-report`, { observe: 'response' }).subscribe({
      next: (res) => {
        if (this.closed) return;
        if (res.status === 202 || !res.body?.loadedAt) {
          if (attempt >= MAX_TRIES) {
            this.loading.set(false);
            this.error.set('The college report is taking too long. Please try again later.');
            return;
          }
          setTimeout(() => this.load(attempt + 1), RETRY_MS);
          return;
        }
        this.report.set(res.body);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.error.set('The college report is not available right now.');
      },
    });
  }
}
