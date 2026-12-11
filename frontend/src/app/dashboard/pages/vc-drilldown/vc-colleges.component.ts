import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import type { EChartsOption } from 'echarts';
import { Subscription } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { EchartDirective, EChartClick } from '../../components/echart/echart.directive';
import { fmt, pct } from './vc-charts';

type CollegeTypeKey = 'govt' | 'aided' | 'private' | 'other';

interface CollegeType {
  key: CollegeTypeKey;
  label: string;
  colleges: number;
  byDistrict: Record<string, number>;
}

interface College {
  code: string;
  name: string;
  district: string;
  type: CollegeTypeKey;
}

interface CollegesResponse {
  year: string;
  total: number;
  districts: string[];
  types: CollegeType[];
  colleges: College[];
}

const TYPE_STYLE: Record<CollegeTypeKey, { color: string; tone: string; hint: string }> = {
  govt: { color: '#1f4b7a', tone: 'blue', hint: 'government colleges' },
  aided: { color: '#f59e0b', tone: 'amber', hint: 'aided · semi-government' },
  private: { color: '#6d28d9', tone: 'violet', hint: 'self-financed colleges' },
  other: { color: '#98a2b3', tone: 'grey', hint: 'type missing in records' }
};

/** VC drill-down section: affiliated colleges split into Government / Semi-Govt (Aided) / Private. */
@Component({
  selector: 'app-vc-colleges',
  imports: [EchartDirective],
  templateUrl: './vc-colleges.component.html',
  styleUrl: './vc-section.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcCollegesComponent {
  private readonly http = inject(HttpClient);
  private sub?: Subscription;

  readonly year = input.required<string>();

  protected readonly data = signal<CollegesResponse | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly type = signal<CollegeTypeKey | null>(null);
  protected readonly district = signal('');
  protected readonly search = signal('');

  protected readonly fmt = fmt;

  protected readonly types = computed(() => this.data()?.types ?? []);

  protected readonly kpis = computed(() => {
    const total = this.data()?.total ?? 0;
    return [
      { key: null, label: 'Total colleges', value: fmt(total), hint: 'affiliated to VBSPU', tone: 'green' },
      ...this.types().map((t) => ({
        key: t.key,
        label: t.label,
        value: fmt(t.colleges),
        hint: `${pct(t.colleges, total)} · ${TYPE_STYLE[t.key].hint}`,
        tone: TYPE_STYLE[t.key].tone
      }))
    ];
  });

  protected readonly typeOptions = computed((): EChartsOption => {
    const types = this.types();
    const total = this.data()?.total ?? 0;
    const selected = this.type();
    return {
      tooltip: {
        trigger: 'item',
        formatter: (p: any) => `<b>${p.name}</b><br/>Colleges: ${fmt(p.value)} (${pct(p.value, total)})`
      },
      legend: { bottom: 0, icon: 'circle', itemWidth: 10, itemHeight: 10 },
      title: {
        text: fmt(total),
        subtext: 'Colleges',
        left: 'center',
        top: '36%',
        textStyle: { fontSize: 22, fontWeight: 700, color: '#1d2939' },
        subtextStyle: { fontSize: 12, color: '#667085' }
      },
      series: [
        {
          type: 'pie',
          radius: ['52%', '74%'],
          center: ['50%', '45%'],
          avoidLabelOverlap: true,
          label: { show: true, formatter: (p: any) => fmt(p.value), fontWeight: 600 },
          data: types.map((t) => ({
            name: t.label,
            value: t.colleges,
            itemStyle: {
              color: TYPE_STYLE[t.key].color,
              opacity: selected && selected !== t.key ? 0.35 : 1
            }
          }))
        }
      ]
    };
  });

  protected readonly districtOptions = computed((): EChartsOption => {
    const res = this.data();
    const districts = res?.districts ?? [];
    const types = this.types();
    const selected = this.type();
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { top: 0, icon: 'circle', itemWidth: 10, itemHeight: 10 },
      grid: { left: 16, right: 24, top: 40, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: districts, axisLabel: { fontWeight: 600, color: '#475467' } },
      yAxis: {
        type: 'value',
        name: 'Colleges',
        nameLocation: 'end',
        nameGap: 14,
        nameTextStyle: { align: 'left', color: '#667085', fontSize: 11, fontWeight: 600 },
        minInterval: 1,
        splitLine: { lineStyle: { color: '#eef2f6' } }
      },
      series: types.map((t) => ({
        name: t.label,
        type: 'bar',
        barMaxWidth: 36,
        itemStyle: {
          color: TYPE_STYLE[t.key].color,
          opacity: selected && selected !== t.key ? 0.35 : 1,
          borderRadius: [4, 4, 0, 0]
        },
        label: { show: true, position: 'top', fontSize: 10, formatter: (p: any) => (p.value ? fmt(p.value) : '') },
        data: districts.map((d) => t.byDistrict[d] ?? 0)
      }))
    };
  });

  protected readonly selectedLabel = computed(() => {
    const key = this.type();
    return key ? (this.types().find((t) => t.key === key)?.label ?? '') : 'All types';
  });

  protected readonly rows = computed(() => {
    const key = this.type();
    const district = this.district();
    const q = this.search().trim().toLowerCase();
    return (this.data()?.colleges ?? []).filter(
      (c) =>
        (!key || c.type === key) &&
        (!district || c.district === district) &&
        (!q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q))
    );
  });

  protected typeLabel(key: CollegeTypeKey): string {
    return this.types().find((t) => t.key === key)?.label ?? key;
  }

  protected typeColor(key: CollegeTypeKey): string {
    return TYPE_STYLE[key].color;
  }

  constructor() {
    effect(() => {
      const year = this.year();
      untracked(() => this.load(year));
    });
  }

  protected selectType(key: CollegeTypeKey | null): void {
    this.type.set(key === this.type() ? null : key);
  }

  protected onTypeClick(e: EChartClick): void {
    const match = this.types().find((t) => t.label === e.name);
    if (match) this.selectType(match.key);
  }

  protected onDistrictClick(e: EChartClick): void {
    const match = this.types().find((t) => t.label === e.seriesName);
    if (!match || !e.name) return;
    this.type.set(match.key);
    this.district.set(e.name);
  }

  protected onDistrictChange(value: string): void {
    this.district.set(value);
  }

  protected onSearch(value: string): void {
    this.search.set(value);
  }

  protected clearFilters(): void {
    this.type.set(null);
    this.district.set('');
    this.search.set('');
  }

  private load(year: string): void {
    if (!year) return;
    this.sub?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.clearFilters();
    const params = new HttpParams().set('year', year);
    this.sub = this.http.get<CollegesResponse>(`${environment.apiUrl}/dashboard/vc-colleges`, { params }).subscribe({
      next: (res) => {
        this.data.set(res);
        this.loading.set(false);
      },
      error: () => {
        this.data.set(null);
        this.loading.set(false);
        this.error.set('Could not load college count.');
      }
    });
  }
}
