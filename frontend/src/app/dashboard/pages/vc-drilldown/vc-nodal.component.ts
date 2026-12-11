import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { Subscription } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { EchartDirective, EChartClick } from '../../components/echart/echart.directive';
import { fmt, pct, shortIndian } from './vc-charts';

interface ExamCentre {
  code: string;
  name: string | null;
  copies: number;
  colleges: number;
}

interface NodalCentre {
  code: string;
  name: string | null;
  copies: number;
  centres: number;
  papers: number;
  examCentres: ExamCentre[];
}

interface NodalResponse {
  year: string;
  available: boolean;
  dates: string[];
  examDate: string | null;
  summary: { nodalCentres: number; totalCopies: number; totalCentres: number; papers: number };
  nodalCentres: NodalCentre[];
}

const TOP_NODAL = 15;
const TOP_CENTRES = 20;

/** VC drill-down section: copies per nodal centre for an exam date, drilling into its exam centres. */
@Component({
  selector: 'app-vc-nodal',
  imports: [RouterLink, EchartDirective],
  templateUrl: './vc-nodal.component.html',
  styleUrl: './vc-section.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcNodalComponent {
  private readonly http = inject(HttpClient);
  private sub?: Subscription;

  readonly year = input.required<string>();

  protected readonly data = signal<NodalResponse | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly nodal = signal<string | null>(null);

  protected readonly fmt = fmt;

  protected readonly kpis = computed(() => {
    const s = this.data()?.summary;
    return [
      { label: 'Nodal centres', value: fmt(s?.nodalCentres ?? 0), hint: 'mapped centres', tone: 'blue' },
      { label: 'Exam centres', value: fmt(s?.totalCentres ?? 0), hint: 'under nodal centres', tone: 'violet' },
      { label: 'Copies', value: fmt(s?.totalCopies ?? 0), hint: 'answer copies this date', tone: 'green' },
      { label: 'Papers', value: fmt(s?.papers ?? 0), hint: 'distinct papers', tone: 'amber' }
    ];
  });

  protected readonly topNodal = computed(() => (this.data()?.nodalCentres ?? []).slice(0, TOP_NODAL));
  protected readonly hiddenNodal = computed(() => Math.max((this.data()?.nodalCentres.length ?? 0) - TOP_NODAL, 0));

  protected readonly nodalOptions = computed((): EChartsOption => {
    const rows = this.topNodal();
    const total = this.data()?.summary.totalCopies ?? 0;
    const selected = this.nodal();
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => {
          const r = rows[p[0]?.dataIndex];
          return r
            ? `<b>${r.name}</b><br/>Copies: ${fmt(r.copies)} (${pct(r.copies, total)})<br/>Exam centres: ${fmt(r.centres)}<br/>Papers: ${fmt(r.papers)}`
            : '';
        }
      },
      grid: { left: 16, right: 24, top: 44, bottom: 8, containLabel: true },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.name ?? r.code),
        axisTick: { alignWithLabel: true },
        axisLabel: { rotate: 30, interval: 0, width: 150, overflow: 'truncate', fontSize: 10, color: '#475467' }
      },
      yAxis: {
        type: 'value',
        name: 'Copies',
        nameLocation: 'end',
        nameGap: 18,
        nameTextStyle: { align: 'left', color: '#667085', fontSize: 11, fontWeight: 600 },
        minInterval: 1,
        splitLine: { lineStyle: { color: '#eef2f6' } },
        axisLabel: { formatter: (v: number) => shortIndian(v) }
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 34,
          data: rows.map((r) => ({
            value: r.copies,
            itemStyle: { color: '#1f4b7a', opacity: selected && (r.name ?? r.code) !== selected ? 0.35 : 1 }
          })),
          itemStyle: { borderRadius: [4, 4, 0, 0] },
          label: { show: rows.length <= 15, position: 'top', fontSize: 10, formatter: (p: any) => fmt(p.value) }
        }
      ]
    };
  });

  protected readonly selectedNodal = computed(() => {
    const n = this.nodal();
    return n ? (this.data()?.nodalCentres.find((r) => (r.name ?? r.code) === n) ?? null) : null;
  });

  protected readonly centreOptions = computed((): EChartsOption => {
    const rows = (this.selectedNodal()?.examCentres ?? []).slice(0, TOP_CENTRES);
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => {
          const r = rows[p[0]?.dataIndex];
          return r ? `<b>${r.code} – ${r.name ?? ''}</b><br/>Copies: ${fmt(r.copies)}<br/>Colleges: ${fmt(r.colleges)}` : '';
        }
      },
      grid: { left: 210, right: 50, top: 10, bottom: 20 },
      xAxis: { type: 'value', axisLabel: { formatter: (v: number) => shortIndian(v) } },
      yAxis: {
        type: 'category',
        inverse: true,
        data: rows.map((r) => `${r.code} – ${r.name ?? ''}`),
        axisLabel: { width: 195, overflow: 'truncate' }
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 18,
          data: rows.map((r) => r.copies),
          itemStyle: { color: '#16a34a', borderRadius: [0, 4, 4, 0] },
          label: { show: true, position: 'right', formatter: (p: any) => fmt(p.value) }
        }
      ]
    };
  });

  protected readonly centreChartHeight = computed(() =>
    Math.max(220, Math.min(this.selectedNodal()?.examCentres.length ?? 0, TOP_CENTRES) * 26 + 40)
  );

  constructor() {
    effect(() => {
      const year = this.year();
      untracked(() => this.load(year, null));
    });
  }

  protected onDateChange(value: string): void {
    this.load(this.year(), value);
  }

  protected onNodalClick(e: EChartClick): void {
    if (!e.name) return;
    this.nodal.set(e.name === this.nodal() ? null : e.name);
  }

  protected clearNodal(): void {
    this.nodal.set(null);
  }

  protected displayDate(iso: string): string {
    const [y, m, d] = iso.split('-');
    return d && m && y ? `${d}/${m}/${y}` : iso;
  }

  private load(year: string, examDate: string | null): void {
    if (!year) return;
    this.sub?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.nodal.set(null);
    let params = new HttpParams().set('year', year);
    if (examDate) params = params.set('examDate', examDate);
    this.sub = this.http.get<NodalResponse>(`${environment.apiUrl}/dashboard/vc-nodal`, { params }).subscribe({
      next: (res) => {
        this.data.set(res);
        this.loading.set(false);
      },
      error: () => {
        this.data.set(null);
        this.loading.set(false);
        this.error.set('Could not load nodal centre copy count.');
      }
    });
  }
}
