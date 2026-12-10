import { DecimalPipe } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  HostListener,
  inject,
  OnInit,
  signal,
  viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { environment } from '../../../../environments/environment';
import {
  buildSummaryPdfHtml as createRemunerationSummaryPdf,
  printHtml as openRemunerationPrint
} from './remuneration-summary-print';

type SummaryView = 'summary' | 'approval' | 'twf-it' | 'bank-payment';

interface SummaryKpis {
  approvedExaminers: number;
  grossAmount: number;
  tds: number;
  netAmount: number;
}

interface SummaryRow {
  evlCode: string | null;
  examinerName: string | null;
  subject: string | null;
  college: string | null;
  natureOfAppointment?: string | null;
  panNo?: string | null;
  bankName?: string | null;
  bankBranch?: string | null;
  bankAccNo?: string | null;
  ifsc?: string | null;
  voucherNo?: string | null;
  status?: string | null;
  remark?: string | null;
  da?: number;
  ta?: number;
  paperSetter?: number;
  remunerationUg?: number;
  remunerationPg?: number;
  /** Portal PDF “Total” = Remuneration UG + PG. */
  remunerationTotal?: number;
  totalCopiesUg?: number;
  totalCopiesPg?: number;
  grossAmount: number;
  tds: number;
  twf?: number;
  netAmount: number;
  twfWaived?: boolean;
  twfApplied?: boolean;
  tdsWaived?: boolean;
  tdsApplied?: boolean;
  approvedOn?: string | null;
  approvedOnDisplay?: string | null;
  createdBy?: string | null;
}

interface ReportResponse {
  view: SummaryView;
  summary: SummaryKpis;
  rows: SummaryRow[];
  emptyMessage?: string;
}

interface FiltersResponse {
  subjects: string[];
  natures: string[];
}

/** Remuneration Summary — PU_2027 approved remuneration (portal mirror). */
@Component({
  selector: 'app-remuneration-summary',
  imports: [RouterLink, FormsModule, DecimalPipe],
  templateUrl: './remuneration-summary.component.html',
  styleUrl: './remuneration-summary.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class RemunerationSummaryComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly subjectInput = viewChild<ElementRef<HTMLInputElement>>('subjectInput');

  protected readonly subjects = signal<string[]>([]);
  protected readonly subjectQuery = signal('');
  protected readonly subjectOpen = signal(false);
  protected readonly subjectHighlight = signal(-1);
  protected readonly filteredSubjects = computed(() => {
    const q = this.subjectQuery().trim().toLowerCase();
    const list = this.subjects();
    const selected = (this.filters.subject || '').trim().toLowerCase();
    // Re-open with a selected subject → show full list until user types a new search.
    if (!q || q === selected) return list;
    return list.filter((s) => s.toLowerCase().includes(q));
  });
  protected readonly natures = signal<string[]>([]);
  protected readonly rows = signal<SummaryRow[]>([]);
  protected readonly summary = signal<SummaryKpis>({
    approvedExaminers: 0,
    grossAmount: 0,
    tds: 0,
    netAmount: 0
  });
  protected readonly view = signal<SummaryView>('summary');
  protected readonly emptyMessage = signal('No approved record found.');
  protected readonly loadingFilters = signal(true);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly searchQuery = signal('');
  protected readonly page = signal(1);
  /** 0 = all rows on one page. */
  protected readonly pageSize = signal(25);
  protected readonly pageSizeOptions: Array<number | 'all'> = [25, 50, 100, 'all'];

  protected filters = {
    subject: '',
    nature: '',
    evlCode: '',
    approvedFrom: '',
    approvedTo: ''
  };

  protected readonly filteredRows = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const list = this.rows();
    if (!q) return list;
    return list.filter((r) => rowMatches(r, q));
  });

  protected readonly filteredSummary = computed(() => {
    const list = this.filteredRows().filter((r) => !r.status || r.status === 'A');
    if (this.view() === 'approval' || this.view() === 'twf-it') {
      const approved = list;
      return {
        approvedExaminers: approved.length,
        grossAmount: approved.reduce((n, r) => n + (r.grossAmount || 0), 0),
        tds: approved.reduce((n, r) => n + (r.tds || 0), 0),
        netAmount: approved.reduce((n, r) => n + (r.netAmount || 0), 0)
      };
    }
    const all = this.filteredRows();
    return {
      approvedExaminers: all.length,
      grossAmount: all.reduce((n, r) => n + (r.grossAmount || 0), 0),
      tds: all.reduce((n, r) => n + (r.tds || 0), 0),
      netAmount: all.reduce((n, r) => n + (r.netAmount || 0), 0)
    };
  });

  /** Footer totals for all filtered rows (not just current page). */
  protected readonly tableTotals = computed(() => {
    const t = {
      total: 0,
      twf: 0,
      da: 0,
      ta: 0,
      grossAmount: 0,
      tds: 0,
      netAmount: 0
    };
    for (const r of this.filteredRows()) {
      t.total +=
        r.remunerationTotal != null
          ? Number(r.remunerationTotal) || 0
          : (Number(r.remunerationUg) || 0) + (Number(r.remunerationPg) || 0);
      t.twf += r.twf || 0;
      t.da += r.da || 0;
      t.ta += r.ta || 0;
      t.grossAmount += r.grossAmount || 0;
      t.tds += r.tds || 0;
      t.netAmount += r.netAmount || 0;
    }
    return t;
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

  protected readonly pageStart = computed(() => {
    if (!this.filteredRows().length) return 0;
    return (Math.min(this.page(), this.totalPages()) - 1) * this.effectivePageSize() + 1;
  });

  protected readonly pageEnd = computed(() => {
    if (!this.filteredRows().length) return 0;
    return Math.min(this.pageStart() + this.effectivePageSize() - 1, this.filteredRows().length);
  });

  /** Rows for the current page with a stable serial number (1-based across pages). */
  protected readonly pagedRows = computed(() => {
    const size = this.effectivePageSize();
    const current = Math.min(this.page(), this.totalPages());
    const start = (current - 1) * size;
    const snBase = this.pageStart();
    return this.filteredRows()
      .slice(start, start + size)
      .map((row, index) => ({ row, sn: snBase + index }));
  });

  protected readonly pageTitle = computed(() => {
    switch (this.view()) {
      case 'approval':
        return 'Approval List';
      case 'twf-it':
        return 'TWF & IT Report';
      case 'bank-payment':
        return 'Bank Payment List';
      default:
        return 'Examiner Remuneration Summary (Approved)';
    }
  });

  protected readonly pageSubtitle = computed(() => {
    switch (this.view()) {
      case 'approval':
        return 'Examiner remuneration approval status';
      case 'twf-it':
        return 'TWF and income-tax (IT / TDS) applied on remuneration';
      case 'bank-payment':
        return 'Bank payment list of approved remuneration';
      default:
        return 'Examiner wise approved remuneration — same columns as portal PDF';
    }
  });

  protected remTotal(row: SummaryRow): number {
    if (row.remunerationTotal != null) return Number(row.remunerationTotal) || 0;
    return (Number(row.remunerationUg) || 0) + (Number(row.remunerationPg) || 0);
  }

  protected reportAsOn(): string {
    const dates = this.filteredRows()
      .map((r) => r.approvedOnDisplay || r.approvedOn)
      .filter(Boolean) as string[];
    if (!dates.length) {
      const now = new Date();
      return `${String(now.getDate()).padStart(2, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${now.getFullYear()}`;
    }
    return dates.sort().at(-1) || '—';
  }

  ngOnInit(): void {
    this.http
      .get<FiltersResponse>(`${environment.apiUrl}/dashboard/remuneration-summary/filters`)
      .subscribe({
        next: (res) => {
          this.subjects.set(res.subjects ?? []);
          this.natures.set(res.natures ?? []);
          this.loadingFilters.set(false);
          this.search();
        },
        error: () => {
          this.loadingFilters.set(false);
          this.error.set('Could not load filter options. Is the API running?');
        }
      });
  }

  protected setView(next: SummaryView): void {
    if (this.view() === next) {
      this.search();
      return;
    }
    this.view.set(next);
    this.page.set(1);
    this.search();
  }

  protected search(): void {
    this.page.set(1);
    this.loading.set(true);
    this.error.set('');
    let params = new HttpParams().set('view', this.view());
    if (this.filters.subject) params = params.set('subject', this.filters.subject);
    if (this.filters.nature.trim()) params = params.set('nature', this.filters.nature.trim());
    if (this.filters.evlCode.trim()) params = params.set('examinerCode', this.filters.evlCode.trim());
    if (this.filters.approvedFrom) params = params.set('approvedFrom', this.filters.approvedFrom);
    if (this.filters.approvedTo) params = params.set('approvedTo', this.filters.approvedTo);

    this.http.get<ReportResponse>(`${environment.apiUrl}/dashboard/remuneration-summary`, { params }).subscribe({
      next: (res) => {
        this.rows.set(res.rows ?? []);
        this.summary.set(
          res.summary ?? { approvedExaminers: 0, grossAmount: 0, tds: 0, netAmount: 0 }
        );
        this.emptyMessage.set(res.emptyMessage || 'No approved record found.');
        this.loading.set(false);
      },
      error: () => {
        this.rows.set([]);
        this.summary.set({ approvedExaminers: 0, grossAmount: 0, tds: 0, netAmount: 0 });
        this.loading.set(false);
        this.error.set('Could not load remuneration summary.');
      }
    });
  }

  protected reset(): void {
    this.filters = { subject: '', nature: '', evlCode: '', approvedFrom: '', approvedTo: '' };
    this.subjectQuery.set('');
    this.subjectOpen.set(false);
    this.subjectHighlight.set(-1);
    this.searchQuery.set('');
    this.page.set(1);
    this.pageSize.set(25);
    this.error.set('');
    this.search();
  }

  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: MouseEvent): void {
    const target = event.target as Node | null;
    if (!target || !this.host.nativeElement.contains(target)) {
      this.closeSubjectDropdown(true);
      return;
    }
    const combo = this.host.nativeElement.querySelector('.combo');
    if (combo && !combo.contains(target)) {
      this.closeSubjectDropdown(true);
    }
  }

  protected openSubjectDropdown(): void {
    this.subjectOpen.set(true);
    this.subjectHighlight.set(-1);
    // Keep selected label in the input, but list shows all subjects (see filteredSubjects).
    if (this.filters.subject) {
      this.subjectQuery.set(this.filters.subject);
    }
  }

  protected onSubjectQueryInput(value: string): void {
    this.subjectQuery.set(value);
    if (value.trim().toLowerCase() !== (this.filters.subject || '').trim().toLowerCase()) {
      this.filters.subject = '';
    }
    this.subjectOpen.set(true);
    this.subjectHighlight.set(0);
  }

  protected selectSubject(subject: string): void {
    this.filters.subject = subject;
    this.subjectQuery.set(subject);
    this.subjectOpen.set(false);
    this.subjectHighlight.set(-1);
    this.search();
  }

  protected clearSubject(): void {
    this.filters.subject = '';
    this.subjectQuery.set('');
    this.subjectHighlight.set(-1);
    this.subjectOpen.set(false);
    this.search();
  }

  protected onSubjectKeydown(event: KeyboardEvent): void {
    const list = this.filteredSubjects();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.subjectOpen.set(true);
      const next = Math.min(this.subjectHighlight() + 1, list.length - 1);
      this.subjectHighlight.set(next < 0 ? 0 : next);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.subjectHighlight.set(Math.max(this.subjectHighlight() - 1, 0));
      return;
    }
    if (event.key === 'Enter') {
      const idx = this.subjectHighlight();
      if (this.subjectOpen() && idx >= 0 && idx < list.length) {
        event.preventDefault();
        this.selectSubject(list[idx]);
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeSubjectDropdown(true);
    }
  }

  private closeSubjectDropdown(syncQuery: boolean): void {
    this.subjectOpen.set(false);
    this.subjectHighlight.set(-1);
    if (syncQuery) {
      this.subjectQuery.set(this.filters.subject || '');
    }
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

  protected statusLabel(status: string | null | undefined): string {
    switch (String(status || '').toUpperCase()) {
      case 'A':
        return 'Approved';
      case 'S':
        return 'Sent';
      case 'D':
        return 'Declined';
      case 'C':
        return 'Draft';
      default:
        return status || '—';
    }
  }

  protected exportExcel(): void {
    const list = this.filteredRows();
    if (!list.length) {
      this.error.set('No rows to export.');
      return;
    }
    this.error.set('');
    const headers = [
      '#',
      'Evaluator Code',
      'Examiner Name',
      'Nature of Appointment',
      'Bank Acc. No',
      'IFSC',
      'Subject',
      'Total',
      'TWF',
      'DA',
      'TA',
      'Gross',
      'TDS',
      'Net Amount',
      'Voucher No',
      'Approved On'
    ];
    const lines = [
      headers.join(','),
      ...list.map((r, i) =>
        [
          i + 1,
          csv(r.evlCode),
          csv(r.examinerName),
          csv(r.natureOfAppointment),
          csv(r.bankAccNo),
          csv(r.ifsc),
          csv(r.subject),
          this.remTotal(r),
          r.twf ?? 0,
          r.da ?? 0,
          r.ta ?? 0,
          r.grossAmount ?? 0,
          r.tds ?? 0,
          r.netAmount ?? 0,
          csv(r.voucherNo),
          csv(r.approvedOnDisplay || r.approvedOn)
        ].join(',')
      )
    ];
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Examiner-Remuneration-Summary-${this.view()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** Portal-style PDF: Examiner Remuneration Summary (Approved). */
  protected downloadPdf(): void {
    const list = this.filteredRows();
    if (!list.length) {
      this.error.set('No rows to download.');
      return;
    }
    this.error.set('');
    openRemunerationPrint(
      createRemunerationSummaryPdf({
        reportAsOn: this.reportAsOn().replace(/\//g, '-'),
        rows: list.map((r) => ({
          evlCode: r.evlCode,
          examinerName: r.examinerName,
          natureOfAppointment: r.natureOfAppointment ?? null,
          bankAccNo: r.bankAccNo ?? null,
          ifsc: r.ifsc ?? null,
          subject: r.subject,
          total: this.remTotal(r),
          twf: r.twf ?? 0,
          da: r.da ?? 0,
          ta: r.ta ?? 0,
          grossAmount: r.grossAmount ?? 0,
          tds: r.tds ?? 0,
          netAmount: r.netAmount ?? 0,
          voucherNo: r.voucherNo ?? null,
          approvedOn: r.approvedOnDisplay || r.approvedOn || null
        }))
      })
    );
  }
}

function rowMatches(r: SummaryRow, q: string): boolean {
  const hay = [
    r.evlCode,
    r.examinerName,
    r.subject,
    r.college,
    r.natureOfAppointment,
    r.voucherNo,
    r.status,
    r.bankAccNo,
    r.ifsc,
    r.approvedOnDisplay,
    r.remunerationTotal,
    r.da,
    r.ta,
    r.twf,
    r.grossAmount,
    r.tds,
    r.netAmount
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
