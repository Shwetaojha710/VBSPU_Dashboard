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
}
