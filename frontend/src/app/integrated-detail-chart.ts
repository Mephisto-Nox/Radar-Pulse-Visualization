import { AfterViewInit, Component, ElementRef, OnDestroy, computed, effect, input, output, viewChild } from '@angular/core';
import { DetailPulse } from './pulse-detail-stream.service';
import { LanguageService, TranslationKey } from './language.service';

export const INTEGRATED_DETAIL_CHARTS = [
  { type: 'power', titleKey: 'integratedPowerOverToa', ariaKey: 'integratedPowerChart', icon: '⌁', color: '#e5b75a' },
  { type: 'pri', titleKey: 'integratedPri', ariaKey: 'integratedPriChart', icon: 'Δ', color: '#9b8bea' },
  { type: 'frequency', titleKey: 'integratedFrequencyOverToa', ariaKey: 'integratedFrequencyChart', icon: '∿', color: '#58bce0' },
  { type: 'angle', titleKey: 'integratedAngleOverToa', ariaKey: 'integratedAngleChart', icon: '◎', color: '#6ccbb5' },
  { type: 'width', titleKey: 'integratedPulseWidthOverToa', ariaKey: 'integratedPulseWidthChart', icon: '↕', color: '#f08c70' },
] as const satisfies readonly {
  type: string;
  titleKey: TranslationKey;
  ariaKey: TranslationKey;
  icon: string;
  color: string;
}[];

export type IntegratedDetailChartType = typeof INTEGRATED_DETAIL_CHARTS[number]['type'];

export interface DetailChartRange {
  from: number;
  to: number;
}

export interface DetailChartFilterChip {
  sourcePanelId: number;
  label: string;
  removeLabel: string;
}

export const INTEGRATED_DETAIL_WINDOW_MS = 250;

interface PriAxisRange {
  min: number;
  max: number;
  baselineMin: number;
  baselineMax: number;
  lastToaNs: bigint;
}

interface PriPoint {
  toaNs: bigint;
  value: number;
}

@Component({
  selector: 'app-integrated-detail-chart',
  templateUrl: './integrated-detail-chart.html',
  styleUrl: './integrated-detail-chart.scss',
})
export class IntegratedDetailChart implements AfterViewInit, OnDestroy {
  protected readonly i18n: LanguageService;
  protected readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('chartCanvas');
  readonly type = input<IntegratedDetailChartType>('power');
  readonly availableTypes = input<IntegratedDetailChartType[]>([]);
  readonly typeChanged = output<IntegratedDetailChartType>();
  readonly filterEnabled = input(false);
  readonly selectedRange = input<DetailChartRange | null>(null);
  readonly activeFilters = input<DetailChartFilterChip[]>([]);
  readonly rangeSelected = output<DetailChartRange>();
  readonly filterRemoved = output<number>();
  readonly pulses = input<DetailPulse[]>([]);
  readonly currentToaNs = input<bigint | null>(null);
  readonly status = input<'connecting' | 'connected' | 'disconnected' | 'error'>('disconnected');
  readonly memoryWindowMs = input(10_000);
  private readonly chart = computed(() => INTEGRATED_DETAIL_CHARTS.find((item) => item.type === this.type()) ?? INTEGRATED_DETAIL_CHARTS[0]);
  protected readonly statusKey = computed<TranslationKey>(() => {
    switch (this.status()) {
      case 'connected': return 'connected';
      case 'connecting': return 'connecting';
      case 'disconnected': return 'disconnected';
      case 'error': return 'streamError';
    }
  });
  private frameId?: number;
  private priAxisRange?: PriAxisRange;
  private readonly rememberedPriMinima: PriPoint[] = [];
  private readonly rememberedPriMaxima: PriPoint[] = [];
  private lastProcessedPriToaNs: bigint | null = null;
  private priMemoryWindowNs: bigint | null = null;
  private currentAxisRange: { min: number; max: number; top: number; bottom: number } | null = null;
  private hasVisiblePoints = false;
  private dragStartY: number | null = null;
  private dragEndY: number | null = null;
  private readonly drawEffect = effect(() => {
    this.pulses();
    this.currentToaNs();
    this.type();
    this.memoryWindowMs();
    this.filterEnabled();
    this.selectedRange();
    this.scheduleDraw();
  });

  constructor(i18n: LanguageService) {
    this.i18n = i18n;
  }

  ngAfterViewInit(): void {
    this.scheduleDraw();
  }

  ngOnDestroy(): void {
    if (this.frameId !== undefined) cancelAnimationFrame(this.frameId);
  }

  protected chartSpec() {
    return this.chart();
  }

  protected chartTitleKey(type: IntegratedDetailChartType): TranslationKey {
    return INTEGRATED_DETAIL_CHARTS.find((chart) => chart.type === type)?.titleKey ?? 'integratedPowerOverToa';
  }

  protected selectType(value: string): void {
    const type = this.availableTypes().find((availableType) => availableType === value);
    if (type) this.typeChanged.emit(type);
  }

  protected removeFilter(sourcePanelId: number): void {
    this.filterRemoved.emit(sourcePanelId);
  }

  protected onPointerDown(event: PointerEvent): void {
    if (!this.filterEnabled() || !this.hasVisiblePoints || event.button !== 0) return;
    const y = this.pointerY(event, false);
    if (y === null) return;
    this.dragStartY = y;
    this.dragEndY = y;
    const canvas = event.currentTarget as HTMLCanvasElement;
    if (typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(event.pointerId);
    this.scheduleDraw();
  }

  protected onPointerMove(event: PointerEvent): void {
    if (this.dragStartY === null) return;
    this.dragEndY = this.pointerY(event, true);
    this.scheduleDraw();
  }

  protected onPointerUp(event: PointerEvent): void {
    if (this.dragStartY === null) return;
    const endY = this.pointerY(event, true) ?? this.dragEndY;
    if (endY !== null && Math.abs(endY - this.dragStartY) >= 4 && this.currentAxisRange) {
      const { min, max, top, bottom } = this.currentAxisRange;
      const valueAt = (y: number) => max - (y - top) / (bottom - top) * (max - min);
      const startValue = valueAt(this.dragStartY);
      const endValue = valueAt(endY);
      this.rangeSelected.emit({
        from: Math.min(startValue, endValue),
        to: Math.max(startValue, endValue),
      });
    }
    this.cancelSelection();
  }

  protected onPointerCancel(): void {
    this.cancelSelection();
  }

  private cancelSelection(): void {
    this.dragStartY = null;
    this.dragEndY = null;
    this.scheduleDraw();
  }

  private pointerY(event: PointerEvent, clamp: boolean): number | null {
    const bounds = (event.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    const top = 8;
    const bottom = bounds.height - 20;
    if (bottom <= top) return null;
    const y = event.clientY - bounds.top;
    if (!clamp && (y < top || y > bottom)) return null;
    return Math.max(top, Math.min(bottom, y));
  }

  private scheduleDraw(): void {
    if (this.frameId !== undefined) return;
    this.frameId = requestAnimationFrame(() => {
      this.frameId = undefined;
      this.draw();
    });
  }

  private draw(): void {
    const canvas = this.canvas()?.nativeElement;
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.floor(bounds.width * ratio));
    const height = Math.max(1, Math.floor(bounds.height * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const chartWidth = bounds.width;
    const chartHeight = bounds.height;
    context.fillStyle = '#0b1522';
    context.fillRect(0, 0, chartWidth, chartHeight);

    const pulses = this.pulses();
    const points = this.chart().type === 'pri'
      ? pulses.slice(1).map((pulse, index) => ({
        toaNs: pulse.toaNs,
        value: Number(pulse.toaNs - pulses[index].toaNs) / 1_000,
      })).filter((point) => point.value > 0 && point.value <= 3_000)
      : pulses.map((pulse) => ({ toaNs: pulse.toaNs, value: chartValue(pulse, this.chart().type) }));
    const timeWindowNs = BigInt(INTEGRATED_DETAIL_WINDOW_MS) * 1_000_000n;
    const timeEndNs = this.currentToaNs() ?? points.at(-1)?.toaNs ?? null;
    const timeStartNs = timeEndNs === null ? null : timeEndNs - timeWindowNs;
    const visiblePoints = timeStartNs === null || timeEndNs === null
      ? []
      : points.filter((point) => point.toaNs >= timeStartNs && point.toaNs <= timeEndNs);
    this.hasVisiblePoints = visiblePoints.length > 0;
    const memoryWindowNs = BigInt(Math.max(1, Math.round(this.memoryWindowMs()))) * 1_000_000n;
    const memoryStartNs = timeEndNs === null ? null : timeEndNs - memoryWindowNs;
    const left = 36;
    const right = 8;
    const top = 8;
    const bottom = 20;
    const plotWidth = Math.max(1, chartWidth - left - right);
    const plotHeight = Math.max(1, chartHeight - top - bottom);
    const { min, max } = this.chart().type === 'pri'
      ? this.updatePriAxisRange(points, memoryStartNs, timeEndNs, memoryWindowNs)
      : this.dataAxisRange(visiblePoints);
    this.currentAxisRange = { min, max, top, bottom: chartHeight - bottom };

    context.font = '9px Segoe UI, sans-serif';
    context.textAlign = 'right';
    context.textBaseline = 'middle';
    for (let tick = 0; tick <= 3; tick++) {
      const y = top + plotHeight * tick / 3;
      const value = max - (max - min) * tick / 3;
      context.strokeStyle = 'rgba(185, 204, 220, .16)';
      context.beginPath();
      context.moveTo(left, y);
      context.lineTo(chartWidth - right, y);
      context.stroke();
      context.fillStyle = '#a9b8c7';
      context.fillText(formatChartValue(value, this.chart().type), left - 5, y);
    }

    if (visiblePoints.length === 0 || timeStartNs === null) {
      this.drawSelectedRange(context, left, plotWidth);
      return;
    }
    const pointStep = Math.max(1, Math.ceil(visiblePoints.length / 1_500));
    context.fillStyle = this.chart().color;
    context.globalAlpha = .8;
    for (let index = 0; index < visiblePoints.length; index += pointStep) {
      const point = visiblePoints[index];
      const x = left + Number(point.toaNs - timeStartNs) / Number(timeWindowNs) * plotWidth;
      const y = top + (max - point.value) / (max - min) * plotHeight;
      context.beginPath();
      context.arc(x, y, 1.7, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
    this.drawSelectedRange(context, left, plotWidth);
    if (this.dragStartY !== null && this.dragEndY !== null) {
      context.fillStyle = 'rgba(105, 179, 220, .2)';
      context.fillRect(left, Math.min(this.dragStartY, this.dragEndY), plotWidth, Math.abs(this.dragEndY - this.dragStartY));
    }
  }

  private drawSelectedRange(context: CanvasRenderingContext2D, left: number, plotWidth: number): void {
    const range = this.selectedRange();
    const axis = this.currentAxisRange;
    if (!range || !axis || axis.max <= axis.min || range.to < axis.min || range.from > axis.max) return;

    const top = axis.top;
    const bottom = axis.bottom;
    const valueAt = (value: number) => bottom - (value - axis.min) / (axis.max - axis.min) * (bottom - top);
    const selectionTop = Math.max(top, valueAt(Math.min(range.to, axis.max)));
    const selectionBottom = Math.min(bottom, valueAt(Math.max(range.from, axis.min)));
    if (selectionBottom <= selectionTop) return;

    context.fillStyle = 'rgba(105, 179, 220, .2)';
    context.fillRect(left, selectionTop, plotWidth, selectionBottom - selectionTop);
    context.strokeStyle = 'rgba(105, 179, 220, .8)';
    context.beginPath();
    context.moveTo(left, selectionTop);
    context.lineTo(left + plotWidth, selectionTop);
    context.moveTo(left, selectionBottom);
    context.lineTo(left + plotWidth, selectionBottom);
    context.stroke();
  }

  private dataAxisRange(points: { value: number }[]): { min: number; max: number } {
    let min = this.chart().type === 'power' ? -80 : this.chart().type === 'angle' ? 0 : Number.POSITIVE_INFINITY;
    let max = this.chart().type === 'power' ? -20 : this.chart().type === 'angle' ? 360 : Number.NEGATIVE_INFINITY;
    for (const point of points) {
      min = Math.min(min, point.value);
      max = Math.max(max, point.value);
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 1 };
    if (min === max) return { min: min - 1, max: max + 1 };
    if (this.chart().type !== 'power' && this.chart().type !== 'angle') {
      const padding = (max - min) * .08;
      min -= padding;
      max += padding;
    }
    return { min, max };
  }

  private updatePriAxisRange(
    points: PriPoint[],
    memoryStartNs: bigint | null,
    timeEndNs: bigint | null,
    memoryWindowNs: bigint,
  ): { min: number; max: number } {
    if (this.priMemoryWindowNs !== memoryWindowNs) {
      this.priAxisRange = undefined;
      this.rememberedPriMinima.length = 0;
      this.rememberedPriMaxima.length = 0;
      this.lastProcessedPriToaNs = null;
      this.priMemoryWindowNs = memoryWindowNs;
    }
    if (timeEndNs !== null && this.priAxisRange && timeEndNs < this.priAxisRange.lastToaNs) {
      this.priAxisRange = undefined;
      this.rememberedPriMinima.length = 0;
      this.rememberedPriMaxima.length = 0;
      this.lastProcessedPriToaNs = null;
    }
    this.rememberPriPoints(points, memoryStartNs);
    const dataMin = this.rememberedPriMinima[0]?.value ?? null;
    const dataMax = this.rememberedPriMaxima[0]?.value ?? null;
    if (!this.priAxisRange && dataMin !== null && dataMax !== null) {
      const initial = paddedPriRange(dataMin, dataMax);
      this.priAxisRange = {
        ...initial,
        baselineMin: dataMin,
        baselineMax: dataMax,
        lastToaNs: timeEndNs ?? 0n,
      };
    }
    if (!this.priAxisRange) return { min: 0, max: 1 };

    const range = this.priAxisRange;
    const target = paddedPriRange(
      Math.min(range.baselineMin, dataMin ?? range.baselineMin),
      Math.max(range.baselineMax, dataMax ?? range.baselineMax),
    );
    const hasNewExtent = target.min < range.min || target.max > range.max;
    if (hasNewExtent) {
      range.min = Math.min(range.min, target.min);
      range.max = Math.max(range.max, target.max);
    } else if (timeEndNs !== null && timeEndNs > range.lastToaNs) {
      const elapsedNs = Number(timeEndNs - range.lastToaNs);
      const decay = 1 - Math.exp(-elapsedNs / Number(memoryWindowNs * 4n));
      range.min += (target.min - range.min) * decay;
      range.max += (target.max - range.max) * decay;
    }
    if (timeEndNs !== null && timeEndNs > range.lastToaNs) range.lastToaNs = timeEndNs;
    return { min: range.min, max: range.max };
  }

  private rememberPriPoints(points: PriPoint[], memoryStartNs: bigint | null): void {
    const unseenPoints = this.lastProcessedPriToaNs === null
      ? points.filter((point) => memoryStartNs === null || point.toaNs >= memoryStartNs)
      : points.filter((point) => point.toaNs > this.lastProcessedPriToaNs!);
    for (const point of unseenPoints) {
      if (memoryStartNs !== null && point.toaNs < memoryStartNs) continue;
      while (this.rememberedPriMinima.length > 0) {
        const last = this.rememberedPriMinima[this.rememberedPriMinima.length - 1];
        if (!last || last.value < point.value) break;
        this.rememberedPriMinima.pop();
      }
      while (this.rememberedPriMaxima.length > 0) {
        const last = this.rememberedPriMaxima[this.rememberedPriMaxima.length - 1];
        if (!last || last.value > point.value) break;
        this.rememberedPriMaxima.pop();
      }
      this.rememberedPriMinima.push(point);
      this.rememberedPriMaxima.push(point);
    }
    const latestPoint = points.at(-1);
    if (latestPoint && (this.lastProcessedPriToaNs === null || latestPoint.toaNs > this.lastProcessedPriToaNs)) {
      this.lastProcessedPriToaNs = latestPoint.toaNs;
    }
    if (memoryStartNs === null) return;
    while (this.rememberedPriMinima[0] && this.rememberedPriMinima[0].toaNs < memoryStartNs) this.rememberedPriMinima.shift();
    while (this.rememberedPriMaxima[0] && this.rememberedPriMaxima[0].toaNs < memoryStartNs) this.rememberedPriMaxima.shift();
  }
}

function paddedPriRange(min: number, max: number): { min: number; max: number } {
  const padding = min === max ? Math.max(Math.abs(min) * .08, 1) : (max - min) * .08;
  return { min: Math.max(0, min - padding), max: max + padding };
}

function chartValue(pulse: DetailPulse, type: IntegratedDetailChartType): number {
  if (type === 'frequency') return pulse.frequencyKHz / 1_000;
  if (type === 'angle') return pulse.aoaHundredthDegree / 100;
  if (type === 'power') return pulse.powerTenthDbm / 10;
  return pulse.pulseWidthNs;
}

function formatChartValue(value: number, type: IntegratedDetailChartType): string {
  if (type === 'power') return `${value.toFixed(0)} dBm`;
  if (type === 'angle') return `${value.toFixed(0)}°`;
  if (type === 'frequency') return `${value.toFixed(0)}`;
  if (type === 'width') return `${value.toFixed(0)} ns`;
  return value.toFixed(1);
}
