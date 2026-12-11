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
import { Subscription } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { DashboardStore } from '../../data/dashboard-store.service';
import {
  BillDetails,
  buildBillPrintHtml,
  numberToWords,
  printBillHtml
} from './exam-remuneration-bill-print';

type RemStatus = 'P' | 'C' | 'S' | 'A' | 'ALL';

interface RemunerationRow {
  evlCode: string | null;
  billId?: string | null;
  lotCount?: number;
  examinerName: string | null;
  examinerCollege: string | null;
  natureOfAppointment: string | null;
  subject: string | null;
  bankAccNo: string | null;
  ifsc: string | null;
  totalCopiesUg: number;
  totalCopiesPg: number;
  totalCopies: number;
  remunerationUg: number;
  remunerationPg: number;
  remunerationTotal: number;
  twf: number;
  amount: number;
  da: number;
  ta: number;
  taKm: number;
  taLabel: string | null;
  daDays?: number;
  daLabel?: string | null;
  paperSetter: number;
  grossAmount: number;
  tds: number;
  netAmount: number;
  status: RemStatus | string;
  voucherNo: string | null;
}

interface RemKpis {
  examiners: number;
  copies: number;
  copiesUg: number;
  copiesPg: number;
  grossAmount: number;
  netAmount: number;
  tds: number;
  twf: number;
}

interface StatusCounts {
  P: number;
  C: number;
  S: number;
  A: number;
  ALL: number;
}

interface ReportResponse {
  totalRecord: number;
  counts: StatusCounts;
  kpis: RemKpis;
  rows: RemunerationRow[];
  filters?: { year?: string; available?: boolean };
}

interface FiltersResponse {
  subjects: string[];
  natures: string[];
  defaultStatus?: string;
  available?: boolean;
}

/** Examiner Remuneration Report — portal Status tabs, SELECT-only (no edits). */
@Component({
  selector: 'app-exam-remuneration',
  imports: [RouterLink, FormsModule, DecimalPipe],
  templateUrl: './exam-remuneration.component.html',
  styleUrl: './exam-remuneration.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ExamRemunerationComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly store = inject(DashboardStore);
  private readonly host = inject(ElementRef<HTMLElement>);

  protected readonly years = this.store.years;
  protected readonly year = this.store.year;
  /** False when the selected year's database has no remuneration records (PU_2026). */
  protected readonly available = signal(true);
  private reportSub?: Subscription;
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
  protected readonly rows = signal<RemunerationRow[]>([]);
  protected readonly kpis = signal<RemKpis>({
    examiners: 0,
    copies: 0,
    copiesUg: 0,
    copiesPg: 0,
    grossAmount: 0,
    netAmount: 0,
    tds: 0,
    twf: 0
  });
  protected readonly counts = signal<StatusCounts>({ P: 0, C: 0, S: 0, A: 0, ALL: 0 });
  protected readonly status = signal<RemStatus>('P');
  protected readonly searchQuery = signal('');
  protected readonly loadingFilters = signal(true);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly page = signal(1);
  /** 0 = All rows on one page. */
  protected readonly pageSize = signal(25);
  protected readonly pageSizeOptions: Array<number | 'all'> = [25, 50, 100, 'all'];
  protected readonly bill = signal<BillDetails | null>(null);
  protected readonly billLoading = signal(false);
  protected readonly billError = signal('');
  protected readonly taBlankRows = [0, 1, 2, 3, 4, 5];
  protected readonly billLogoUrl = 'https://vbspuresult.org.in/WebAssets/img/logo.png';

  protected filters = {
    subject: '',
    nature: '',
    evlCode: ''
  };

  protected readonly statusTabs: { key: RemStatus; label: string }[] = [
    { key: 'P', label: 'Pending' },
    { key: 'C', label: 'Sent to COE' },
    { key: 'S', label: 'Sent to Account' },
    { key: 'A', label: 'Approved' },
    { key: 'ALL', label: 'All' }
  ];

  protected readonly filteredRows = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const list = this.rows();
    if (!q) return list;
    return list.filter((r) => rowMatches(r, q));
  });

  /** Cards always match visible table rows (status + filters + search). */
  protected readonly displayKpis = computed(() => buildKpis(this.filteredRows()));

  /** Footer totals for all filtered rows (not just current page). */
  protected readonly tableTotals = computed(() => {
    const t = {
      totalCopiesUg: 0,
      totalCopiesPg: 0,
      remunerationUg: 0,
      remunerationPg: 0,
      remunerationTotal: 0,
      twf: 0,
      amount: 0,
      da: 0,
      ta: 0,
      grossAmount: 0,
      tds: 0,
      netAmount: 0
    };
    for (const r of this.filteredRows()) {
      t.totalCopiesUg += r.totalCopiesUg || 0;
      t.totalCopiesPg += r.totalCopiesPg || 0;
      t.remunerationUg += r.remunerationUg || 0;
      t.remunerationPg += r.remunerationPg || 0;
      t.remunerationTotal += r.remunerationTotal || 0;
      t.twf += r.twf || 0;
      t.amount += r.amount || 0;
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

  protected setStatus(next: RemStatus): void {
    if (this.status() === next) return;
    this.status.set(next);
    this.searchQuery.set('');
    this.page.set(1);
    this.loadReport();
  }

  protected search(): void {
    this.page.set(1);
    this.loadReport();
  }

  protected reset(): void {
    this.filters = { subject: '', nature: '', evlCode: '' };
    this.subjectQuery.set('');
    this.subjectOpen.set(false);
    this.subjectHighlight.set(-1);
    this.searchQuery.set('');
    this.status.set('P');
    this.page.set(1);
    this.pageSize.set(25);
    this.loadReport();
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
      case 'P':
        return 'Pending';
      case 'C':
        return 'Sent to COE';
      case 'S':
        return 'Sent to Account';
      case 'A':
        return 'Approved';
      case 'D':
        return 'Declined';
      default:
        return status || '—';
    }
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

  protected spaced(value: string | null | undefined): string {
    const s = String(value || '').trim();
    return s ? s.split('').join(' ') : '—';
  }

  protected digitBoxes(value: string | null | undefined, length?: number): string[] {
    const chars = String(value || '')
      .replace(/\s+/g, '')
      .split('');
    if (!length || length <= 0) return chars.length ? chars : [''];
    return Array.from({ length }, (_, i) => chars[i] || '');
  }

  protected evaluationDates(bill: BillDetails): string {
    const lots = [...(bill.ug?.lots || []), ...(bill.pg?.lots || [])];
    const dates = [
      ...new Set(
        lots
          .map((lot) => String(lot.dateReceived || lot.dateAllot || '').trim())
          .filter(Boolean)
      )
    ];
    return dates.length ? dates.join(', ') : bill.billDate || '—';
  }

  protected billYear(bill: BillDetails): string {
    const raw = String(bill.billDate || '');
    const m = raw.match(/(\d{4})/);
    return m?.[1] || String(new Date().getFullYear());
  }

  protected tdsPercent(bill: BillDetails): number {
    const rem = (bill.summary?.remunerationUg || 0) + (bill.summary?.remunerationPg || 0);
    const tds = bill.summary?.tds || 0;
    if (!rem || !tds) return 0;
    return Math.round((tds / rem) * 100);
  }

  protected tdsLabel(bill: BillDetails): string {
    const pct = this.tdsPercent(bill);
    return pct > 0 ? `Less: TDS @ ${pct}%` : 'Less: TDS';
  }

  protected amountInWords(amount: number): string {
    return `Rupees ${numberToWords(Math.round(amount || 0))} Only`;
  }

  protected printBill(): void {
    const bill = this.bill();
    if (!bill) return;
    const net = bill.summary?.netAmount ?? bill.summary?.grandTotal ?? bill.totalAmount;
    const taTotal = (bill.summary?.da || 0) + (bill.summary?.ta || 0);
    printBillHtml(
      buildBillPrintHtml(bill, this.amountInWords(net), this.amountInWords(taTotal), {
        logoUrl: this.billLogoUrl,
        evaluationDates: this.evaluationDates(bill),
        year: this.billYear(bill),
        tdsPercent: this.tdsPercent(bill)
      })
    );
  }

  protected exportExcel(): void {
    const list = this.filteredRows();
    if (!list.length) return;
    const headers = [
      '#',
      'Evaluator Code',
      'Examiner Name',
      'Nature of Appointment',
      'Subject',
      'Bank Acc. No',
      'IFSC',
      'Copies UG',
      'Copies PG',
      'Remuneration UG',
      'Remuneration PG',
      'Remuneration Total',
      'TWF (5%)',
      'Amount',
      'DA',
      'TA',
      'TA Detail',
      'Paper Setter',
      'Gross',
      'TDS',
      'Net',
      'Status'
    ];
    const lines = [headers.join(',')];
    list.forEach((r, i) => {
      lines.push(
        [
          i + 1,
          csv(r.evlCode),
          csv(r.examinerName),
          csv(r.natureOfAppointment),
          csv(r.subject),
          csv(r.bankAccNo),
          csv(r.ifsc),
          r.totalCopiesUg,
          r.totalCopiesPg,
          r.remunerationUg,
          r.remunerationPg,
          r.remunerationTotal,
          r.twf,
          r.amount,
          r.da,
          r.ta,
          csv(r.taLabel),
          r.paperSetter,
          r.grossAmount,
          r.tds,
          r.netAmount,
          csv(r.status)
        ].join(',')
      );
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `examiner-remuneration-${this.status()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  /** "350.00 / 70 km x 5" → "70 km x 5" (the amount is already shown above it). */
  protected labelNote(label: string): string {
    const i = label.indexOf(' / ');
    return i >= 0 ? label.slice(i + 3) : label;
  }

  protected onYearChange(value: string): void {
    if (value === this.year()) return;
    this.store.setYear(value);
    this.filters = { subject: '', nature: '', evlCode: '' };
    this.subjectQuery.set('');
    this.searchQuery.set('');
    this.loadFilters();
  }

  private loadFilters(): void {
    this.loadingFilters.set(true);
    const params = new HttpParams().set('year', this.year());
    this.http.get<FiltersResponse>(`${environment.apiUrl}/dashboard/exam-remuneration/filters`, { params }).subscribe({
      next: (res) => {
        this.subjects.set(res.subjects || []);
        this.natures.set(res.natures || []);
        this.available.set(res.available !== false);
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
    let params = new HttpParams().set('status', this.status()).set('year', this.year());
    if (this.filters.subject) params = params.set('subject', this.filters.subject);
    if (this.filters.nature) params = params.set('nature', this.filters.nature);
    if (this.filters.evlCode.trim()) params = params.set('evlCode', this.filters.evlCode.trim());

    this.reportSub?.unsubscribe();
    this.reportSub = this.http
      .get<ReportResponse>(`${environment.apiUrl}/dashboard/exam-remuneration`, { params })
      .subscribe({
        next: (res) => {
          this.rows.set(res.rows || []);
          this.available.set(res.filters?.available !== false);
          this.kpis.set(
            res.kpis || {
              examiners: 0,
              copies: 0,
              copiesUg: 0,
              copiesPg: 0,
              grossAmount: 0,
              netAmount: 0,
              tds: 0,
              twf: 0
            }
          );
          this.counts.set(res.counts || { P: 0, C: 0, S: 0, A: 0, ALL: 0 });
          this.page.set(1);
          this.loading.set(false);
        },
        error: () => {
          this.rows.set([]);
          this.loading.set(false);
          this.error.set('Could not load Examiner Remuneration Report.');
        }
      });
  }
}

function rowMatches(r: RemunerationRow, q: string): boolean {
  return [
    r.evlCode,
    r.examinerName,
    r.natureOfAppointment,
    r.subject,
    r.bankAccNo,
    r.ifsc,
    r.taLabel,
    r.daLabel,
    r.status,
    r.voucherNo,
    r.grossAmount,
    r.tds,
    r.netAmount
  ]
    .filter(Boolean)
    .some((v) => String(v).toLowerCase().includes(q));
}

function buildKpis(rows: RemunerationRow[]): RemKpis {
  const k: RemKpis = {
    examiners: rows.length,
    copies: 0,
    copiesUg: 0,
    copiesPg: 0,
    grossAmount: 0,
    netAmount: 0,
    tds: 0,
    twf: 0
  };
  for (const r of rows) {
    k.copiesUg += r.totalCopiesUg || 0;
    k.copiesPg += r.totalCopiesPg || 0;
    k.copies += r.totalCopies || 0;
    k.grossAmount += r.grossAmount || 0;
    k.netAmount += r.netAmount || 0;
    k.tds += r.tds || 0;
    k.twf += r.twf || 0;
  }
  return k;
}

function csv(value: string | number | null | undefined): string {
  const s = value == null ? '' : String(value);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}
