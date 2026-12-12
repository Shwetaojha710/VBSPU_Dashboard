import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { Subscription } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { EchartDirective, EChartClick } from '../../components/echart/echart.directive';
import { fmt, PALETTE, pct, rupees, shortIndian } from './vc-charts';

interface SubjectRow {
  label: string;
  examiners: number;
  copies: number;
  grossAmount: number;
  netAmount: number;
  rows: {
    evlCode: string | null;
    examinerName: string | null;
    college: string | null;
    copies: number;
    grossAmount: number;
    netAmount: number;
    approvedOn: string | null;
  }[];
}

interface ExpenditureOverview {
  ugRate: number;
  pgRate: number;
  copies: { codedUg: number; codedPg: number; evaluatedUg: number; evaluatedPg: number };
  totalBudget: number;
  actualExpenditure: number;
  totalPaid: number;
  pendingPayment: number;
  budgetBalance: number;
  utilizationPct: number;
  breakdown: {
    budgetUg: number;
    budgetPg: number;
    actualUg: number;
    actualPg: number;
    paidUg: number;
    paidPg: number;
  };
  notes?: { budgetSource?: string; actualSource?: string; paidSource?: string };
}

interface RemunerationResponse {
  year: string;
  available: boolean;
  kpis: {
    approvedExaminers: number;
    grossAmount: number;
    tds: number;
    netAmount: number;
    pendingExaminers: number;
    pendingAmount: number;
    copies: number;
  };
  status: { code: string; label: string; examiners: number; amount: number }[];
  breakdown: {
    remunerationUg: number;
    remunerationPg: number;
    paperSetter: number;
    da: number;
    ta: number;
    tds: number;
    twf: number;
    netAmount: number;
  };
  expenditure?: ExpenditureOverview;
  subjects: SubjectRow[];
  natures: { name: string; value: number }[];
  days: { date: string; examiners: number; netAmount: number; netCum: number }[];
}

const TOP_SUBJECTS = 15;
const STATUS_COLORS: Record<string, string> = { S: '#f59e0b', A: '#16a34a', D: '#dc2626', C: '#94a3b8' };

/** VC drill-down section: examiner remuneration (approved payments, approval status, subject-wise). */
@Component({
  selector: 'app-vc-remuneration',
  imports: [RouterLink, EchartDirective],
  templateUrl: './vc-remuneration.component.html',
  styleUrls: ['./vc-section.scss', './vc-remuneration.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcRemunerationComponent {
  private readonly http = inject(HttpClient);
  private sub?: Subscription;

  readonly year = input.required<string>();

  protected readonly data = signal<RemunerationResponse | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly subject = signal<string | null>(null);

  protected readonly fmt = fmt;
  protected readonly rupees = rupees;

  protected readonly expenditure = computed(() => this.data()?.expenditure ?? null);

  protected readonly expenditureKpis = computed(() => {
    const e = this.expenditure();
    const c = e?.copies;
    return [
      {
        label: 'Total Budget',
        value: rupees(e?.totalBudget ?? 0),
        hint: `Coded ${fmt((c?.codedUg ?? 0) + (c?.codedPg ?? 0))} × rates`,
        tone: 'blue'
      },
      {
        label: 'Actual Expenditure',
        value: rupees(e?.actualExpenditure ?? 0),
        hint: `Eval ${fmt((c?.evaluatedUg ?? 0) + (c?.evaluatedPg ?? 0))} · UG/PG rates`,
        tone: 'violet'
      },
      {
        label: 'Total Paid',
        value: rupees(e?.totalPaid ?? 0),
        hint: 'Payment-list copy rem.',
        tone: 'green'
      },
      {
        label: 'Pending Payment',
        value: rupees(e?.pendingPayment ?? 0),
        hint: 'Actual − Paid',
        tone: 'amber'
      },
      {
        label: 'Budget Balance',
        value: rupees(e?.budgetBalance ?? 0),
        hint: 'Budget − Actual',
        tone: 'teal'
      },
      {
        label: 'Budget Utilization',
        value: `${e?.utilizationPct ?? 0}%`,
        hint: 'Actual ÷ Budget',
        tone: 'indigo'
      }
    ];
  });

  /** Budget vs Actual Expenditure */
  protected readonly budgetVsActualOptions = computed((): EChartsOption => {
    const e = this.expenditure();
    const items = [
      { name: 'Budget', value: e?.totalBudget ?? 0, color: '#1f4b7a' },
      { name: 'Actual', value: e?.actualExpenditure ?? 0, color: '#6d28d9' }
    ];
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => `${p[0]?.name}<br/><b>${rupees(p[0]?.value ?? 0)}</b>`
      },
      grid: { left: 64, right: 56, top: 12, bottom: 28, containLabel: true },
      xAxis: {
        type: 'value',
        axisLabel: { fontSize: 10, formatter: (v: number) => shortIndian(v) }
      },
      yAxis: {
        type: 'category',
        inverse: true,
        axisLabel: { fontSize: 11, color: '#475467' },
        data: items.map((i) => i.name)
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 22,
          data: items.map((i) => ({ value: i.value, itemStyle: { color: i.color, borderRadius: [0, 4, 4, 0] } })),
          label: {
            show: true,
            position: 'insideRight',
            distance: 6,
            color: '#fff',
            fontSize: 10,
            fontWeight: 600,
            formatter: (p: any) => `₹ ${shortIndian(p.value)}`
          }
        }
      ]
    };
  });

  /** Actual vs Paid vs Pending */
  protected readonly cashflowOptions = computed((): EChartsOption => {
    const e = this.expenditure();
    const items = [
      { name: 'Actual', value: e?.actualExpenditure ?? 0, color: '#6d28d9' },
      { name: 'Paid', value: e?.totalPaid ?? 0, color: '#16a34a' },
      { name: 'Pending', value: e?.pendingPayment ?? 0, color: '#d97706' }
    ];
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => `${p[0]?.name}<br/><b>${rupees(p[0]?.value ?? 0)}</b>`
      },
      grid: { left: 64, right: 56, top: 12, bottom: 28, containLabel: true },
      xAxis: {
        type: 'value',
        axisLabel: { fontSize: 10, formatter: (v: number) => shortIndian(v) }
      },
      yAxis: {
        type: 'category',
        inverse: true,
        axisLabel: { fontSize: 11, color: '#475467' },
        data: items.map((i) => i.name)
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 22,
          data: items.map((i) => ({ value: i.value, itemStyle: { color: i.color, borderRadius: [0, 4, 4, 0] } })),
          label: {
            show: true,
            position: 'insideRight',
            distance: 6,
            color: '#fff',
            fontSize: 10,
            fontWeight: 600,
            formatter: (p: any) => `₹ ${shortIndian(p.value)}`
          }
        }
      ]
    };
  });

  /** Budget utilization donut */
  protected readonly utilizationOptions = computed((): EChartsOption => {
    const e = this.expenditure();
    const used = Math.max(0, e?.actualExpenditure ?? 0);
    const balance = Math.max(0, e?.budgetBalance ?? 0);
    const pctVal = e?.utilizationPct ?? 0;
    return {
      color: ['#6d28d9', '#cbd5e1'],
      tooltip: {
        trigger: 'item',
        formatter: (p: any) => `${p.name}<br/><b>${rupees(p.value)}</b> (${p.percent}%)`
      },
      legend: {
        bottom: 0,
        itemWidth: 8,
        itemHeight: 8,
        textStyle: { fontSize: 10 },
        data: ['Spent', 'Balance']
      },
      title: {
        text: `${pctVal}%`,
        subtext: 'Utilized',
        left: 'center',
        top: '34%',
        textStyle: { fontSize: 22, fontWeight: 700, color: '#1d2939' },
        subtextStyle: { fontSize: 11, color: '#667085' }
      },
      series: [
        {
          type: 'pie',
          radius: ['50%', '70%'],
          center: ['50%', '42%'],
          label: { show: false },
          data: [
            { name: 'Spent', value: used },
            { name: 'Balance', value: balance }
          ]
        }
      ]
    };
  });

  /** Live UG vs PG actual expenditure (evaluated × rates) */
  protected readonly ugPgSpendOptions = computed((): EChartsOption => {
    const b = this.expenditure()?.breakdown;
    const ug = b?.actualUg ?? 0;
    const pg = b?.actualPg ?? 0;
    const total = ug + pg;
    return {
      color: ['#2563eb', '#6d28d9'],
      tooltip: {
        trigger: 'item',
        formatter: (p: any) => `${p.name}<br/><b>${rupees(p.value)}</b> (${p.percent}%)`
      },
      legend: { bottom: 0, itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 10 } },
      title: {
        text: rupees(total),
        subtext: 'Actual (UG+PG)',
        left: 'center',
        top: '36%',
        textStyle: { fontSize: 16, fontWeight: 700, color: '#1d2939' },
        subtextStyle: { fontSize: 11, color: '#667085' }
      },
      series: [
        {
          type: 'pie',
          radius: ['48%', '70%'],
          center: ['50%', '44%'],
          label: { show: false },
          data: [
            { name: `UG × ₹${this.expenditure()?.ugRate ?? 20}`, value: ug },
            { name: `PG × ₹${this.expenditure()?.pgRate ?? 25}`, value: pg }
          ]
        }
      ]
    };
  });

  /** Estimate from approved bills: UG rem + PG rem + DA + TA + paper setter. */
  protected readonly estimate = computed(() => {
    const k = this.data()?.kpis;
    const b = this.data()?.breakdown;
    const ugRem = b?.remunerationUg ?? 0;
    const pgRem = b?.remunerationPg ?? 0;
    const paperSetter = b?.paperSetter ?? 0;
    const da = b?.da ?? 0;
    const ta = b?.ta ?? 0;
    const copyRem = round2(ugRem + pgRem);
    const allowances = round2(da + ta + paperSetter);
    const estimatedGross = round2(copyRem + allowances);
    const tds = k?.tds ?? b?.tds ?? 0;
    const twf = b?.twf ?? 0;
    const estimatedNet = round2(estimatedGross - tds - twf);
    const actualGross = k?.grossAmount ?? 0;
    const actualNet = k?.netAmount ?? 0;
    const coverage = estimatedNet > 0 ? Math.round((actualNet / estimatedNet) * 1000) / 10 : 0;
    return {
      ugRem: round2(ugRem),
      pgRem: round2(pgRem),
      copyRem,
      allowances,
      da: round2(da),
      ta: round2(ta),
      paperSetter: round2(paperSetter),
      estimatedGross,
      estimatedNet,
      actualGross: round2(actualGross),
      actualNet: round2(actualNet),
      tds: round2(tds),
      twf: round2(twf),
      coverage,
      coverageLabel:
        estimatedGross <= 0
          ? 'No estimate yet'
          : coverage >= 99.5
            ? 'Matches approved net'
            : `${coverage}% of estimate (net)`
    };
  });

  protected readonly kpis = computed(() => {
    const k = this.data()?.kpis;
    const e = this.estimate();
    return [
      {
        label: 'Approved examiners',
        value: fmt(k?.approvedExaminers ?? 0),
        hint: 'bills with status Approved',
        tone: 'blue',
        focus: false
      },
      {
        label: 'Copies evaluated',
        value: fmt(k?.copies ?? 0),
        hint: 'UG + PG on approved bills',
        tone: 'teal',
        focus: false
      },
      {
        label: 'Estimated amount',
        value: rupees(e.estimatedGross),
        hint: 'UG×20 + PG×25 + DA/TA/PS',
        tone: 'indigo',
        focus: false
      },
      {
        label: 'Gross amount',
        value: rupees(k?.grossAmount ?? 0),
        hint: 'after TWF · before TDS',
        tone: 'violet',
        focus: false
      },
      { label: 'TDS', value: rupees(k?.tds ?? 0), hint: 'income tax on approved bills', tone: 'red', focus: false },
      {
        label: 'Net payable',
        value: rupees(k?.netAmount ?? 0),
        hint: 'gross − TDS − TWF (approved)',
        tone: 'green',
        focus: true
      },
      {
        label: 'Pending approval',
        value: fmt(k?.pendingExaminers ?? 0),
        hint: `${rupees(k?.pendingAmount ?? 0)} net · sent to account`,
        tone: 'amber',
        focus: false
      }
    ];
  });

  protected readonly estimateSplitOptions = computed((): EChartsOption => {
    const e = this.estimate();
    return {
      color: ['#2563eb', '#6d28d9'],
      tooltip: {
        trigger: 'item',
        formatter: (p: any) => `${p.name}<br/><b>${rupees(p.value)}</b> (${p.percent}%)`
      },
      legend: {
        bottom: 0,
        itemWidth: 8,
        itemHeight: 8,
        textStyle: { fontSize: 10, color: '#667085' }
      },
      title: {
        text: rupees(e.copyRem),
        subtext: 'Copy rem.',
        left: 'center',
        top: '28%',
        textStyle: { fontSize: 14, fontWeight: 700, color: '#1d2939' },
        subtextStyle: { fontSize: 10, color: '#667085' }
      },
      series: [
        {
          type: 'pie',
          radius: ['42%', '64%'],
          center: ['50%', '38%'],
          label: { show: false },
          data: [
            { name: 'UG × ₹20', value: e.ugRem },
            { name: 'PG × ₹25', value: e.pgRem }
          ]
        }
      ]
    };
  });

  protected readonly estimateCompareOptions = computed((): EChartsOption => {
    const e = this.estimate();
    const items = [
      { name: 'Copy rem.', value: e.copyRem, color: '#2563eb' },
      { name: 'Allowances', value: e.allowances, color: '#ea580c' },
      { name: 'Est. gross', value: e.estimatedGross, color: '#6d28d9' },
      { name: 'Est. net', value: e.estimatedNet, color: '#0f766e' },
      { name: 'Act. net', value: e.actualNet, color: '#16a34a' }
    ];
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => `${p[0]?.name}<br/><b>${rupees(p[0]?.value ?? 0)}</b>`
      },
      grid: { left: 78, right: 72, top: 4, bottom: 8 },
      xAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#f2f4f7' } },
        axisLabel: { fontSize: 10, color: '#98a2b3', formatter: (v: number) => shortIndian(v) }
      },
      yAxis: {
        type: 'category',
        inverse: true,
        axisLabel: { fontSize: 10, color: '#475467' },
        data: items.map((i) => i.name)
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 12,
          data: items.map((i) => ({ value: i.value, itemStyle: { color: i.color, borderRadius: [0, 3, 3, 0] } })),
          label: {
            show: true,
            position: 'right',
            fontSize: 9,
            color: '#475467',
            formatter: (p: any) => rupees(p.value)
          }
        }
      ]
    };
  });

  protected readonly statusOptions = computed((): EChartsOption => {
    const rows = this.data()?.status ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => {
          const r = rows[p[0]?.dataIndex];
          return r ? `<b>${r.label}</b><br/>Examiners: ${fmt(r.examiners)}<br/>Net amount: ${rupees(r.amount)}` : '';
        }
      },
      legend: { top: 0, data: ['Examiners', 'Net amount (₹)'] },
      grid: { left: 50, right: 60, top: 40, bottom: 30 },
      xAxis: { type: 'category', data: rows.map((r) => r.label), axisLabel: { interval: 0 } },
      yAxis: [
        { type: 'value', name: 'Examiners', minInterval: 1 },
        { type: 'value', name: '₹', axisLabel: { formatter: (v: number) => shortIndian(v) } }
      ],
      series: [
        {
          name: 'Examiners',
          type: 'bar',
          barMaxWidth: 36,
          data: rows.map((r) => ({ value: r.examiners, itemStyle: { color: STATUS_COLORS[r.code] ?? '#64748b' } })),
          itemStyle: { borderRadius: [4, 4, 0, 0] },
          label: { show: true, position: 'top', formatter: (p: any) => fmt(p.value) }
        },
        {
          name: 'Net amount (₹)',
          type: 'line',
          yAxisIndex: 1,
          symbolSize: 9,
          data: rows.map((r) => r.amount),
          itemStyle: { color: '#1f4b7a' },
          lineStyle: { width: 2, type: 'dashed' }
        }
      ]
    };
  });

  protected readonly breakdownOptions = computed((): EChartsOption => {
    const b = this.data()?.breakdown;
    const items = [
      { name: 'Remuneration UG', value: b?.remunerationUg ?? 0, color: '#2563eb' },
      { name: 'Remuneration PG', value: b?.remunerationPg ?? 0, color: '#6d28d9' },
      { name: 'Paper setter', value: b?.paperSetter ?? 0, color: '#0f766e' },
      { name: 'DA', value: b?.da ?? 0, color: '#ea580c' },
      { name: 'TA', value: b?.ta ?? 0, color: '#f59e0b' },
      { name: 'TDS (−)', value: -(b?.tds ?? 0), color: '#dc2626' },
      { name: 'TWF (−)', value: -(b?.twf ?? 0), color: '#ef4444' },
      { name: 'Net payable', value: b?.netAmount ?? 0, color: '#16a34a' }
    ];
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => `${p[0]?.name}<br/><b>${rupees(Math.abs(p[0]?.value ?? 0))}</b>`
      },
      grid: { left: 120, right: 70, top: 10, bottom: 20 },
      xAxis: { type: 'value', axisLabel: { formatter: (v: number) => shortIndian(v) } },
      yAxis: { type: 'category', inverse: true, data: items.map((i) => i.name) },
      series: [
        {
          type: 'bar',
          barMaxWidth: 22,
          data: items.map((i) => ({ value: i.value, itemStyle: { color: i.color, borderRadius: 4 } })),
          label: { show: true, position: 'right', formatter: (p: any) => rupees(Math.abs(p.value)) }
        }
      ]
    };
  });

  protected readonly natureOptions = computed((): EChartsOption => {
    const rows = this.data()?.natures ?? [];
    const total = rows.reduce((n, r) => n + r.value, 0);
    return {
      color: PALETTE,
      tooltip: { trigger: 'item', formatter: (p: any) => `${p.name}: <b>${fmt(p.value)}</b> (${p.percent}%)` },
      legend: { type: 'scroll', bottom: 0 },
      title: {
        text: fmt(total),
        subtext: 'Examiners',
        left: 'center',
        top: '36%',
        textStyle: { fontSize: 20, fontWeight: 700, color: '#1d2939' },
        subtextStyle: { fontSize: 12, color: '#667085' }
      },
      series: [
        {
          type: 'pie',
          radius: ['50%', '72%'],
          center: ['50%', '45%'],
          label: { show: false },
          data: rows
        }
      ]
    };
  });

  protected readonly trendOptions = computed((): EChartsOption => {
    const days = this.data()?.days ?? [];
    return {
      tooltip: {
        trigger: 'axis',
        formatter: (p: any) => {
          const d = days[p[0]?.dataIndex];
          return d
            ? `<b>${d.date}</b><br/>Approved: ${fmt(d.examiners)} examiners<br/>Net: ${rupees(d.netAmount)}<br/>Cumulative: ${rupees(d.netCum)}`
            : '';
        }
      },
      legend: { top: 0, data: ['Net approved (day)', 'Cumulative'] },
      grid: { left: 60, right: 20, top: 40, bottom: 40 },
      xAxis: { type: 'category', data: days.map((d) => d.date) },
      yAxis: { type: 'value', axisLabel: { formatter: (v: number) => shortIndian(v) } },
      series: [
        {
          name: 'Net approved (day)',
          type: 'bar',
          barMaxWidth: 28,
          data: days.map((d) => d.netAmount),
          itemStyle: { color: '#93c5fd', borderRadius: [4, 4, 0, 0] }
        },
        {
          name: 'Cumulative',
          type: 'line',
          smooth: true,
          symbolSize: 8,
          data: days.map((d) => d.netCum),
          itemStyle: { color: '#16a34a' },
          areaStyle: { opacity: 0.1 }
        }
      ]
    };
  });

  protected readonly topSubjects = computed(() => (this.data()?.subjects ?? []).slice(0, TOP_SUBJECTS));
  protected readonly hiddenSubjects = computed(() => Math.max((this.data()?.subjects.length ?? 0) - TOP_SUBJECTS, 0));

  protected readonly subjectOptions = computed((): EChartsOption => {
    const rows = this.topSubjects();
    const selected = this.subject();
    const fade = (label: string) => (selected && label !== selected ? 0.35 : 1);
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => {
          const r = rows[p[0]?.dataIndex];
          return r
            ? `<b>${r.label}</b><br/>Examiners: ${fmt(r.examiners)}<br/>Copies: ${fmt(r.copies)}<br/>Gross: ${rupees(r.grossAmount)}<br/>Net: ${rupees(r.netAmount)}`
            : '';
        }
      },
      legend: { top: 0, data: ['Net payable (₹)', 'Copies'] },
      grid: { left: 60, right: 60, top: 40, bottom: 100 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.label),
        axisLabel: { rotate: 35, interval: 0, width: 120, overflow: 'truncate' }
      },
      yAxis: [
        { type: 'value', name: '₹', axisLabel: { formatter: (v: number) => shortIndian(v) } },
        { type: 'value', name: 'Copies', axisLabel: { formatter: (v: number) => shortIndian(v) } }
      ],
      series: [
        {
          name: 'Net payable (₹)',
          type: 'bar',
          barMaxWidth: 32,
          data: rows.map((r) => ({ value: r.netAmount, itemStyle: { color: '#16a34a', opacity: fade(r.label) } })),
          itemStyle: { color: '#16a34a', borderRadius: [4, 4, 0, 0] }
        },
        {
          name: 'Copies',
          type: 'line',
          yAxisIndex: 1,
          symbolSize: 8,
          data: rows.map((r) => r.copies),
          itemStyle: { color: '#1f4b7a' }
        }
      ]
    };
  });

  protected readonly selectedSubject = computed(() => {
    const s = this.subject();
    return s ? (this.data()?.subjects.find((r) => r.label === s) ?? null) : null;
  });

  constructor() {
    effect(() => {
      const year = this.year();
      untracked(() => this.load(year));
    });
  }

  protected onSubjectClick(e: EChartClick): void {
    if (!e.name) return;
    this.subject.set(e.name === this.subject() ? null : e.name);
  }

  protected clearSubject(): void {
    this.subject.set(null);
  }

  protected pct(part: number, whole: number): string {
    return pct(part, whole);
  }

  private load(year: string): void {
    if (!year) return;
    this.sub?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.subject.set(null);
    this.sub = this.http
      .get<RemunerationResponse>(`${environment.apiUrl}/dashboard/vc-remuneration`, { params: new HttpParams().set('year', year) })
      .subscribe({
        next: (res) => {
          this.data.set(res);
          this.loading.set(false);
        },
        error: () => {
          this.data.set(null);
          this.loading.set(false);
          this.error.set('Could not load remuneration data.');
        }
      });
  }
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}
