import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { environment } from '../../../../environments/environment';

interface SubjectCopyRow {
  sno: number;
  examinerCode: string | null;
  examinerName: string | null;
  subjectName: string | null;
  lotCount: number;
  subjectCopyCount: number;
  receivedCopies: number;
  subjectCount: number;
  totalCopyCount: number;
}

interface Summary {
  examiners: number;
  subjects: number;
  totalCopies: number;
  totalLots: number;
  rows: number;
}

interface ReportResponse {
  summary: Summary;
  rows: SubjectCopyRow[];
}

interface FiltersResponse {
  subjects: string[];
}

interface BillDetails {
  billDate?: string;
  profile: {
    evaluatorCode: string | null;
    name: string | null;
    designation: string | null;
    college: string | null;
    subject: string | null;
    natureOfAppointment?: string | null;
    panNo: string | null;
    mobileNo: string | null;
    bankName: string | null;
    bankBranch: string | null;
    bankAccNo: string | null;
    ifsc: string | null;
  };
  summary?: {
    remunerationUg: number;
    remunerationPg: number;
    da: number;
    ta: number;
    paperSetter: number;
    grandTotal: number;
    twf?: number;
    tds?: number;
    grossAmount?: number;
    netAmount?: number;
  };
  totalAmount: number;
}

const EMPTY_SUMMARY: Summary = { examiners: 0, subjects: 0, totalCopies: 0, totalLots: 0, rows: 0 };

/** Examiner Subject wise Copy Count — portal /Admin/ExaminerSubjectCopyReport (SELECT-only). */
@Component({
  selector: 'app-examiner-subject-copy',
  imports: [RouterLink, FormsModule, DecimalPipe],
  templateUrl: './examiner-subject-copy.component.html',
  styleUrl: './examiner-subject-copy.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ExaminerSubjectCopyComponent implements OnInit {
  private readonly http = inject(HttpClient);

  protected readonly subjects = signal<string[]>([]);
  protected readonly rows = signal<SubjectCopyRow[]>([]);
  protected readonly summary = signal<Summary>(EMPTY_SUMMARY);
  protected readonly searchQuery = signal('');
  protected readonly loadingFilters = signal(true);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly page = signal(1);
  protected readonly pageSize = signal(25);
  protected readonly pageSizeOptions: Array<number | 'all'> = [25, 50, 100, 'all'];

  protected readonly bill = signal<BillDetails | null>(null);
  protected readonly billLoading = signal(false);
  protected readonly billError = signal('');

  protected filters = {
    subject: '',
    examinerCode: '',
    fromDate: '',
    toDate: ''
  };

  protected readonly filteredRows = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const list = this.rows();
    if (!q) return list;
    return list.filter((r) => rowMatches(r, q));
  });

  protected readonly displaySummary = computed(() => {
    const q = this.searchQuery().trim();
    if (!q) return this.summary();
    return buildSummary(this.filteredRows());
  });

  protected readonly effectivePageSize = computed(() => {
    const size = this.pageSize();
    if (size === 0) return Math.max(this.filteredRows().length, 1);
    return size;
  });

  protected readonly totalPages = computed(() => {
    const total = this.filteredRows().length;
    const size = this.effectivePageSize();
    return total === 0 ? 1 : Math.ceil(total / size);
  });

  protected readonly pagedRows = computed(() => {
    const size = this.effectivePageSize();
    const current = Math.min(this.page(), this.totalPages());
    const start = (current - 1) * size;
    return this.filteredRows().slice(start, start + size);
  });

  protected readonly pageStart = computed(() => {
    if (!this.filteredRows().length) return 0;
    return (Math.min(this.page(), this.totalPages()) - 1) * this.effectivePageSize() + 1;
  });

  protected readonly pageEnd = computed(() => {
    if (!this.filteredRows().length) return 0;
    return Math.min(this.pageStart() + this.effectivePageSize() - 1, this.filteredRows().length);
  });

  ngOnInit(): void {
    this.loadFilters();
  }

  protected search(): void {
    this.page.set(1);
    this.loadReport();
  }

  protected reset(): void {
    this.filters = { subject: '', examinerCode: '', fromDate: '', toDate: '' };
    this.searchQuery.set('');
    this.page.set(1);
    this.pageSize.set(25);
    this.loadReport();
  }

  protected onSearchChange(value: string): void {
    this.searchQuery.set(value);
    this.page.set(1);
  }

  protected onPageSizeChange(value: number | 'all' | string): void {
    if (value === 'all' || value === 'All') this.pageSize.set(0);
    else this.pageSize.set(Number(value) || 25);
    this.page.set(1);
  }

  protected pageSizeLabel(size: number | 'all'): string {
    return size === 'all' ? 'All' : String(size);
  }

  protected pageSizeSelectValue(): number | 'all' {
    return this.pageSize() === 0 ? 'all' : this.pageSize();
  }

  protected firstPage(): void {
    this.page.set(1);
  }

  protected prevPage(): void {
    this.page.update((p) => Math.max(1, p - 1));
  }

  protected nextPage(): void {
    this.page.update((p) => Math.min(this.totalPages(), p + 1));
  }

  protected lastPage(): void {
    this.page.set(this.totalPages());
  }

  protected openBill(code: string | null): void {
    const examinerCode = String(code || '').trim();
    if (!examinerCode) return;
    this.bill.set(null);
    this.billError.set('');
    this.billLoading.set(true);
    this.http
      .get<BillDetails>(`${environment.apiUrl}/dashboard/exam-remuneration/${encodeURIComponent(examinerCode)}/bill`)
      .subscribe({
        next: (res) => {
          this.bill.set(res);
          this.billLoading.set(false);
        },
        error: () => {
          this.billLoading.set(false);
          this.billError.set('Could not load bill details.');
        }
      });
  }

  protected closeBill(): void {
    this.bill.set(null);
    this.billError.set('');
    this.billLoading.set(false);
  }

  protected exportExcel(): void {
    const list = this.filteredRows();
    if (!list.length) return;
    const headers = [
      '#',
      'Examiner Code',
      'Examiner Name',
      'Subject Name',
      'Lots',
      'Subject Copy Count',
      'Received Copies',
      'Subject Count',
      'Total Copy Count'
    ];
    const lines = [headers.join(',')];
    list.forEach((r, i) => {
      lines.push(
        [
          i + 1,
          csv(r.examinerCode),
          csv(r.examinerName),
          csv(r.subjectName),
          r.lotCount,
          r.subjectCopyCount,
          r.receivedCopies,
          r.subjectCount,
          r.totalCopyCount
        ].join(',')
      );
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'examiner-subject-copy-count.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  private loadFilters(): void {
    this.loadingFilters.set(true);
    this.http.get<FiltersResponse>(`${environment.apiUrl}/dashboard/examiner-subject-copy/filters`).subscribe({
      next: (res) => {
        this.subjects.set(res.subjects || []);
        this.loadingFilters.set(false);
        this.loadReport();
      },
      error: () => {
        this.loadingFilters.set(false);
        this.error.set('Could not load filters.');
        this.loadReport();
      }
    });
  }

  private loadReport(): void {
    this.loading.set(true);
    this.error.set('');
    let params = new HttpParams();
    if (this.filters.subject) params = params.set('subject', this.filters.subject);
    if (this.filters.examinerCode.trim()) params = params.set('examinerCode', this.filters.examinerCode.trim());
    if (this.filters.fromDate) params = params.set('fromDate', this.filters.fromDate);
    if (this.filters.toDate) params = params.set('toDate', this.filters.toDate);

    this.http
      .get<ReportResponse>(`${environment.apiUrl}/dashboard/examiner-subject-copy`, { params })
      .subscribe({
        next: (res) => {
          this.rows.set(res.rows || []);
          this.summary.set(res.summary || EMPTY_SUMMARY);
          this.page.set(1);
          this.loading.set(false);
        },
        error: () => {
          this.rows.set([]);
          this.summary.set(EMPTY_SUMMARY);
          this.loading.set(false);
          this.error.set('Could not load Examiner Subject wise Copy Count.');
        }
      });
  }
}

function rowMatches(r: SubjectCopyRow, q: string): boolean {
  return [r.examinerCode, r.examinerName, r.subjectName]
    .filter(Boolean)
    .some((v) => String(v).toLowerCase().includes(q));
}

function buildSummary(rows: SubjectCopyRow[]): Summary {
  const examiners = new Set<string>();
  const subjects = new Set<string>();
  let totalCopies = 0;
  let totalLots = 0;
  for (const r of rows) {
    if (r.examinerCode) examiners.add(r.examinerCode.toUpperCase());
    if (r.subjectName) subjects.add(r.subjectName);
    totalCopies += r.subjectCopyCount || 0;
    totalLots += r.lotCount || 0;
  }
  return {
    examiners: examiners.size,
    subjects: subjects.size,
    totalCopies,
    totalLots,
    rows: rows.length
  };
}

function csv(value: string | number | null | undefined): string {
  const s = value == null ? '' : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
