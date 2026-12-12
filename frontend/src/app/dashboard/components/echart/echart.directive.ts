import { Directive, ElementRef, OnDestroy, afterNextRender, effect, inject, input, output } from '@angular/core';
import type { ECharts, EChartsOption } from 'echarts';

export interface EChartClick {
  name: string;
  seriesName?: string;
  dataIndex: number;
  value: unknown;
}

/** Cards clip overflow, so tooltips must stay inside the chart box or they get cut off at the card edge. */
function withConfinedTooltip(opts: EChartsOption): EChartsOption {
  const tooltip = opts.tooltip;
  if (!tooltip || Array.isArray(tooltip)) return opts;
  return { ...opts, tooltip: { confine: true, ...tooltip } };
}

/** Renders an Apache ECharts chart; echarts is loaded lazily so it stays out of the main bundle. */
@Directive({ selector: '[appEchart]' })
export class EchartDirective implements OnDestroy {
  readonly options = input.required<EChartsOption>({ alias: 'appEchart' });
  readonly chartClick = output<EChartClick>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private chart: ECharts | null = null;
  private resizeObserver: ResizeObserver | null = null;

  constructor() {
    afterNextRender(async () => {
      const echarts = await import('echarts');
      this.chart = echarts.init(this.host.nativeElement, undefined, { renderer: 'canvas' });
      this.chart.on('click', (p) =>
        this.chartClick.emit({ name: p.name, seriesName: p.seriesName, dataIndex: p.dataIndex, value: p.value })
      );
      // Donut center total follows legend: only sum slices that are still selected.
      this.chart.on('legendselectchanged', (params: unknown) => {
        const selected = (params as { selected?: Record<string, boolean> })?.selected;
        this.syncPieCenterTotal(selected);
      });
      this.chart.setOption(withConfinedTooltip(this.options()), true);
      this.resizeObserver = new ResizeObserver(() => this.chart?.resize());
      this.resizeObserver.observe(this.host.nativeElement);
    });

    effect(() => {
      const opts = this.options();
      this.chart?.setOption(withConfinedTooltip(opts), true);
    });
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
    this.chart?.dispose();
    this.chart = null;
  }

  /**
   * For pie/donut charts whose center title is a countable total, recount visible slices.
   * Skip percentage / utilization titles (e.g. "29.9%") so legend toggles don't overwrite them.
   */
  private syncPieCenterTotal(selected: Record<string, boolean> | undefined): void {
    if (!this.chart || !selected) return;
    const opt = this.chart.getOption() as {
      title?: { text?: string; subtext?: string } | { text?: string; subtext?: string }[];
      series?: Array<{ type?: string; data?: unknown[] }> | { type?: string; data?: unknown[] };
    };
    const seriesList = Array.isArray(opt.series) ? opt.series : opt.series ? [opt.series] : [];
    const pie = seriesList.find((s) => s?.type === 'pie');
    if (!pie) return;
    const titles = Array.isArray(opt.title) ? opt.title : opt.title ? [opt.title] : [];
    const title = titles[0];
    if (!title || title.text == null) return;
    const text = String(title.text);
    const sub = String(title.subtext ?? '').toLowerCase();
    if (text.includes('%') || sub.includes('utiliz')) return;

    let sum = 0;
    for (const item of pie.data || []) {
      if (item == null || typeof item !== 'object') continue;
      const row = item as { name?: string; value?: number };
      const name = String(row.name ?? '');
      if (name && selected[name] === false) continue;
      sum += Number(row.value) || 0;
    }
    this.chart.setOption({
      title: { text: new Intl.NumberFormat('en-IN').format(sum) }
    });
  }
}
