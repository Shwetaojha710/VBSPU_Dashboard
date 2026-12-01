import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { environment } from '../../../../environments/environment';

interface CollegeTypeOption {
  collegeType: string;
  collegeCount: number;
}

interface MeetingCell {
  meeting: string | null;
  studentCount: number;
  isPeak: boolean;
}

interface CentreGroup {
  rank: number;
  centerCode: string;
  centerName: string | null;
  collegeType: string | null;
  district: string | null;
  maxMeetingCount: number;
  totalStudents: number;
  meetings: MeetingCell[];
}

interface FlatRow {
  rank: number;
  centerCode: string;
  centerName: string | null;
  collegeType: string | null;
  district: string | null;
  meeting: string | null;
  studentCount: number;
  maxMeetingCount: number;
  isPeak: boolean;
  isFirstMeeting: boolean;
  meetingRowSpan: number;
}

interface ReportSummary {
  centres: number;
  totalStudents: number;
  highestMeetingCount: number;
}

interface FiltersResponse {
  dates: string[];
  collegeTypes: CollegeTypeOption[];
  defaultCollegeType: string;
  defaultTop: number;
  defaultSessionId: number;
}

interface ReportResponse {
  examDate: string;
  collegeType: string;
  top: number;
  sessionId: number;
  summary: ReportSummary;
  centres: CentreGroup[];
  rows: FlatRow[];
}

interface ReportFilters {
  examDate: string;
  collegeType: string;
  top: number;
}

/** Top Centres Meeting Wise — Proc_TopCentreMeetingWise (read-only mirror of portal report). */
@Component({
  selector: 'app-top-centre-meeting-wise',
  imports: [RouterLink, FormsModule, DecimalPipe],
  templateUrl: './top-centre-meeting-wise.component.html',
  styleUrl: './top-centre-meeting-wise.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TopCentreMeetingWiseComponent implements OnInit {
  private readonly http = inject(HttpClient);

  protected readonly dates = signal<string[]>([]);
  protected readonly collegeTypes = signal<CollegeTypeOption[]>([]);
  protected readonly centres = signal<CentreGroup[]>([]);
  protected readonly rows = signal<FlatRow[]>([]);
  protected readonly summary = signal<ReportSummary>({
    centres: 0,
    totalStudents: 0,
    highestMeetingCount: 0
  });
  protected readonly loadingMeta = signal(true);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly searched = signal(false);
  protected readonly searchQuery = signal('');
  protected readonly appliedLabel = signal('');

  protected filters: ReportFilters = {
    examDate: '',
    collegeType: 'SELF FINANCE',
    top: 10
  };

  protected readonly filteredCentres = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const list = this.centres();
    if (!q) return list;
    return list.filter((c) => centreMatches(c, q));
  });

  protected readonly filteredRows = computed(() => {
    const allowed = new Set(this.filteredCentres().map((c) => c.centerCode));
    return this.rows().filter((r) => allowed.has(r.centerCode));
  });

  protected readonly filteredSummary = computed(() => {
    const list = this.filteredCentres();
    return {
      centres: list.length,
      totalStudents: list.reduce((n, c) => n + c.totalStudents, 0),
      highestMeetingCount: list.reduce((n, c) => Math.max(n, c.maxMeetingCount), 0)
    };
  });

  ngOnInit(): void {
    this.loadFilters();
  }

  protected search(): void {
    this.loadReport();
  }

  protected reset(): void {
    const types = this.collegeTypes();
    const dates = this.dates();
    this.filters = {
      examDate: dates[0] || '',
      collegeType: types.find((t) => t.collegeType === 'SELF FINANCE')?.collegeType || types[0]?.collegeType || 'SELF FINANCE',
      top: 10
    };
    this.searchQuery.set('');
    this.error.set('');
    if (this.filters.examDate) {
      this.loadReport();
    } else {
      this.centres.set([]);
      this.rows.set([]);
      this.summary.set({ centres: 0, totalStudents: 0, highestMeetingCount: 0 });
      this.searched.set(false);
      this.appliedLabel.set('');
    }
  }

  protected onSearchChange(value: string): void {
    this.searchQuery.set(value);
  }

  protected exportExcel(): void {
    const list = this.filteredRows();
    if (!list.length) {
      this.error.set('No rows to export.');
      return;
    }
    const headers = [
      'Rank',
      'Center Code',
      'Center Name',
      'College Type',
      'District',
      'Meeting',
      'Student Count',
      'Max Meeting Count'
    ];
    const lines = [
      headers.join(','),
      ...list.map((r) =>
        [
          r.rank,
          csv(r.centerCode),
          csv(r.centerName),
          csv(r.collegeType),
          csv(r.district),
          csv(r.meeting),
          r.studentCount,
          r.maxMeetingCount
        ].join(',')
      )
    ];
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `top-centre-meeting-wise-${this.filters.examDate || 'report'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  protected print(): void {
    window.print();
  }

  protected displayDate(iso: string): string {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '—';
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }

  private loadFilters(): void {
    this.loadingMeta.set(true);
    this.http.get<FiltersResponse>(`${environment.apiUrl}/dashboard/top-centre-meeting-wise/filters`).subscribe({
      next: (res) => {
        const dates = res.dates ?? [];
        const types = res.collegeTypes ?? [];
        this.dates.set(dates);
        this.collegeTypes.set(types);
        this.filters.examDate = dates[0] || '';
        this.filters.collegeType =
          res.defaultCollegeType ||
          types.find((t) => t.collegeType === 'SELF FINANCE')?.collegeType ||
          types[0]?.collegeType ||
          'SELF FINANCE';
        this.filters.top = res.defaultTop || 10;
        this.loadingMeta.set(false);
        if (this.filters.examDate) this.loadReport();
      },
      error: () => {
        this.loadingMeta.set(false);
        this.error.set('Could not load filters. Is the API running?');
      }
    });
  }

  private loadReport(): void {
    if (!this.filters.examDate) {
      this.error.set('Please select an exam date.');
      return;
    }
    const top = Number(this.filters.top);
    if (!Number.isFinite(top) || top <= 0) {
      this.error.set('Top Centres must be a positive number.');
      return;
    }

    this.loading.set(true);
    this.error.set('');
    const params = new HttpParams()
      .set('examDate', this.filters.examDate)
      .set('collegeType', this.filters.collegeType || 'SELF FINANCE')
      .set('top', String(Math.min(Math.max(Math.floor(top), 1), 200)));

    this.http
      .get<ReportResponse>(`${environment.apiUrl}/dashboard/top-centre-meeting-wise`, { params })
      .subscribe({
        next: (res) => {
          this.centres.set(res.centres ?? []);
          this.rows.set(res.rows ?? []);
          this.summary.set(
            res.summary ?? { centres: 0, totalStudents: 0, highestMeetingCount: 0 }
          );
          this.appliedLabel.set(
            `Exam Date: ${this.displayDate(res.examDate)} | College Type: ${res.collegeType}`
          );
          this.searched.set(true);
          this.loading.set(false);
        },
        error: (err) => {
          this.centres.set([]);
          this.rows.set([]);
          this.summary.set({ centres: 0, totalStudents: 0, highestMeetingCount: 0 });
          this.searched.set(true);
          this.loading.set(false);
          this.error.set(err?.error?.message || 'Could not load Top Centres Meeting Wise report.');
        }
      });
  }
}

function centreMatches(c: CentreGroup, q: string): boolean {
  const hay = [
    c.rank,
    c.centerCode,
    c.centerName,
    c.collegeType,
    c.district,
    c.maxMeetingCount,
    ...c.meetings.map((m) => `${m.meeting} ${m.studentCount}`)
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

function csv(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
