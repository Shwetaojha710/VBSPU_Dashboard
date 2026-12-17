import { HttpClient, HttpParams } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EChartsOption } from 'echarts';
import { Subscription } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { EchartDirective, EChartClick } from '../../components/echart/echart.directive';
import { fmt, pct, shortIndian } from './vc-charts';

export interface CentreMeeting {
  meeting: string | null;
  studentCount: number;
  isPeak: boolean;
}

export interface TopCentre {
  rank: number;
  centerCode: string;
  centerName: string | null;
  collegeType: string | null;
  district: string | null;
  maxMeetingCount: number;
  totalStudents: number;
  meetings: CentreMeeting[];
}

export interface TopCentreFilters {
  dates: string[];
  collegeTypes: { collegeType: string; collegeCount: number }[];
  defaultCollegeType: string;
  defaultTop: number;
}

export interface TopCentreReport {
  examDate: string;
  collegeType: string;
  top: number;
  summary: { centres: number; totalStudents: number; highestMeetingCount: number };
  centres: TopCentre[];
}

export const TOP_CENTRES = 10;

/** Meeting (shift) colours: I, II, III, then the palette. */
const MEETING_COLORS = ['#1f4b7a', '#16a34a', '#f59e0b', '#6d28d9', '#0f766e', '#db2777'];

/** Today's exam date if there is one, else the nearest past one, else the first upcoming one. */
export function pickExamDate(dates: string[]): string {
  const asc = [...dates].sort();
  if (!asc.length) return '';
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  if (asc.includes(today)) return today;
  const past = asc.filter((d) => d <= today);
  return past.length ? past[past.length - 1] : asc[0];
}

export function displayDate(iso: string): string {
  const [y, m, d] = (iso || '').split('-');
  return d && m && y ? `${d}/${m}/${y}` : iso;
}

/** VC drill-down section: top 10 exam centres by peak-meeting students (Proc_TopCentreMeetingWise). */
@Component({
  selector: 'app-vc-centres',
  imports: [RouterLink, EchartDirective],
  templateUrl: './vc-centres.component.html',
  styleUrl: './vc-section.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class VcCentresComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private sub?: Subscription;

  protected readonly dates = signal<string[]>([]);
  protected readonly collegeTypes = signal<string[]>([]);
  protected readonly examDate = signal('');
  protected readonly collegeType = signal('SELF FINANCE');
  protected readonly data = signal<TopCentreReport | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal('');
  protected readonly selected = signal<string | null>(null);

  protected readonly fmt = fmt;
  protected readonly displayDate = displayDate;
  protected readonly topN = TOP_CENTRES;

  protected readonly meetingChartHeight = computed(() =>
    Math.max(160, (this.selectedCentre()?.meetings.length ?? 0) * 40 + 40)
  );

  protected readonly centres = computed(() => this.data()?.centres ?? []);

  /** Meeting names in the order they first appear (I, II, III …). */
  private readonly meetings = computed(() => {
    const names: string[] = [];
    for (const c of this.centres()) {
      for (const m of c.meetings) {
        const name = m.meeting ?? '—';
        if (!names.includes(name)) names.push(name);
      }
    }
    return names;
  });

  protected readonly kpis = computed(() => {
    const s = this.data()?.summary;
    const first = this.centres()[0];
    return [
      { label: 'Centres', value: fmt(s?.centres ?? 0), hint: `top ${TOP_CENTRES} · ${this.collegeType()}`, tone: 'blue' },
      { label: 'Students (all meetings)', value: fmt(s?.totalStudents ?? 0), hint: 'at these centres', tone: 'green' },
      { label: 'Highest meeting count', value: fmt(s?.highestMeetingCount ?? 0), hint: 'one shift, one centre', tone: 'amber' },
      {
        label: 'Top centre',
        value: first ? first.centerCode : '—',
        hint: first ? (first.district ?? first.centerName ?? '') : 'no centre',
        tone: 'violet'
      }
    ];
  });

  /** Stacked columns per centre, one colour per meeting — same look as Copies by nodal centre. */
  protected readonly centreOptions = computed((): EChartsOption => {
    const rows = this.centres();
    const meetings = this.meetings();
    const selected = this.selected();
    const total = this.data()?.summary.totalStudents ?? 0;
    const label = (c: TopCentre) => `${c.centerCode} – ${c.centerName ?? ''}`;
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (p: any) => {
          const c = rows[p[0]?.dataIndex];
          if (!c) return '';
          const lines = c.meetings.map(
            (m) => `${m.meeting ?? '—'}: <b>${fmt(m.studentCount)}</b>${m.isPeak ? ' ▲' : ''}`
          );
          return [
            `<b>#${c.rank} ${label(c)}</b>`,
            `${c.district ?? ''}`,
            ...lines,
            `Total: <b>${fmt(c.totalStudents)}</b> (${pct(c.totalStudents, total)})`
          ].join('<br/>');
        }
      },
      legend: { top: 0, data: meetings },
      grid: { left: 8, right: 12, top: 40, bottom: 12, containLabel: true },
      xAxis: {
        type: 'category',
        data: rows.map(label),
        axisTick: { alignWithLabel: true },
        axisLabel: {
          interval: 0,
          rotate: 28,
          width: 118,
          overflow: 'truncate',
          fontSize: 10,
          fontWeight: 600,
          color: '#344054'
        }
      },
      yAxis: {
        type: 'value',
        name: 'Students',
        nameLocation: 'end',
        nameGap: 14,
        nameTextStyle: { align: 'left', color: '#667085', fontSize: 11, fontWeight: 600 },
        minInterval: 1,
        splitLine: { lineStyle: { color: '#eef2f6' } },
        axisLabel: { fontWeight: 700, formatter: (v: number) => shortIndian(v) }
      },
      series: meetings.map((name, i) => ({
        name,
        type: 'bar' as const,
        stack: 'students',
        barMaxWidth: 36,
        data: rows.map((c) => ({
          value: c.meetings.find((m) => (m.meeting ?? '—') === name)?.studentCount ?? 0,
          itemStyle: {
            color: MEETING_COLORS[i % MEETING_COLORS.length],
            opacity: selected && label(c) !== selected ? 0.35 : 1
          }
        })),
        // Total on top of the last stacked segment.
        label:
          i === meetings.length - 1
            ? {
                show: true,
                position: 'top' as const,
                fontSize: 10,
                fontWeight: 700,
                color: '#101828',
                formatter: (p: any) => fmt(rows[p.dataIndex]?.totalStudents ?? 0)
              }
            : undefined,
        itemStyle: i === meetings.length - 1 ? { borderRadius: [4, 4, 0, 0] } : undefined
      }))
    };
  });

  protected readonly selectedCentre = computed(() => {
    const s = this.selected();
    return s ? (this.centres().find((c) => `${c.centerCode} – ${c.centerName ?? ''}` === s) ?? null) : null;
  });

  protected readonly meetingOptions = computed((): EChartsOption => {
    const c = this.selectedCentre();
    const rows = c?.meetings ?? [];
    return {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      grid: { left: 150, right: 50, top: 10, bottom: 20 },
      xAxis: { type: 'value', minInterval: 1, axisLabel: { formatter: (v: number) => shortIndian(v) } },
      yAxis: { type: 'category', inverse: true, data: rows.map((m) => m.meeting ?? '—'), axisLabel: { width: 140, overflow: 'truncate' } },
      series: [
        {
          type: 'bar',
          barMaxWidth: 18,
          data: rows.map((m) => ({ value: m.studentCount, itemStyle: { color: m.isPeak ? '#ea580c' : '#16a34a' } })),
          itemStyle: { borderRadius: [0, 4, 4, 0] },
          label: { show: true, position: 'right', formatter: (p: any) => fmt(p.value) }
        }
      ]
    };
  });

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.sub?.unsubscribe());
    this.http
      .get<TopCentreFilters>(`${environment.apiUrl}/dashboard/top-centre-meeting-wise/filters`)
      .subscribe({
        next: (res) => {
          const dates = [...(res.dates ?? [])].sort().reverse();
          this.dates.set(dates);
          this.collegeTypes.set((res.collegeTypes ?? []).map((t) => t.collegeType));
          this.collegeType.set(res.defaultCollegeType || 'SELF FINANCE');
          this.examDate.set(pickExamDate(dates));
          this.load();
        },
        error: () => this.error.set('Could not load exam dates.')
      });
  }

  protected onDateChange(value: string): void {
    this.examDate.set(value);
    this.load();
  }

  protected onTypeChange(value: string): void {
    this.collegeType.set(value);
    this.load();
  }

  protected onCentreClick(e: EChartClick): void {
    if (!e.name) return;
    const next = e.name === this.selected() ? null : e.name;
    this.selected.set(next);
    if (next) this.scrollToDetail();
  }

  /** The meeting-wise card opens below the chart; bring it into view. */
  private scrollToDetail(): void {
    setTimeout(() =>
      document.getElementById('vc-centre-detail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    );
  }

  protected selectRow(c: TopCentre): void {
    const name = `${c.centerCode} – ${c.centerName ?? ''}`;
    this.selected.set(name === this.selected() ? null : name);
  }

  protected isSelected(c: TopCentre): boolean {
    return this.selected() === `${c.centerCode} – ${c.centerName ?? ''}`;
  }

  protected clearSelection(): void {
    this.selected.set(null);
  }

  private load(): void {
    const examDate = this.examDate();
    if (!examDate) return;
    this.sub?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.selected.set(null);
    const params = new HttpParams()
      .set('examDate', examDate)
      .set('collegeType', this.collegeType())
      .set('top', String(TOP_CENTRES));
    this.sub = this.http
      .get<TopCentreReport>(`${environment.apiUrl}/dashboard/top-centre-meeting-wise`, { params })
      .subscribe({
        next: (res) => {
          this.data.set(res);
          this.loading.set(false);
        },
        error: () => {
          this.data.set(null);
          this.loading.set(false);
          this.error.set('Could not load major examination centres.');
        }
      });
  }
}
