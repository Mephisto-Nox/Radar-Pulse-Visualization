import { AfterViewInit, Component, ElementRef, OnDestroy, computed, effect, input, viewChild } from '@angular/core';
import { DetailPulse } from './pulse-detail-stream.service';
import { LanguageService, TranslationKey } from './language.service';

export const INTEGRATED_DETAIL_CHARTS = [
  { type: 'power', titleKey: 'integratedPowerOverToa', ariaKey: 'integratedPowerChart', icon: '⌁', color: '#e5b75a' },
  { type: 'pri', titleKey: 'integratedPri', ariaKey: 'integratedPriChart', icon: 'Δ', color: '#9b8bea' },
  { type: 'frequency', titleKey: 'integratedFrequencyOverToa', ariaKey: 'integratedFrequencyChart', icon: '∿', color: '#58bce0' },
  { type: 'angle', titleKey: 'integratedAngleOverToa', ariaKey: 'integratedAngleChart', icon: '◎', color: '#6ccbb5' },
] as const satisfies readonly {
  type: string;
  titleKey: TranslationKey;
  ariaKey: TranslationKey;
  icon: string;
  color: string;
}[];

export type IntegratedDetailChartType = typeof INTEGRATED_DETAIL_CHARTS[number]['type'];

export const INTEGRATED_DETAIL_WINDOW_MS = 250;

@Component({
  selector: 'app-integrated-detail-chart',
  templateUrl: './integrated-detail-chart.html',
  styleUrl: './integrated-detail-chart.scss',
})
export class IntegratedDetailChart implements AfterViewInit, OnDestroy {
  protected readonly i18n: LanguageService;
  protected readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('chartCanvas');
  readonly type = input<IntegratedDetailChartType>('power');
  readonly pulses = input<DetailPulse[]>([]);
  readonly currentToaNs = input<bigint | null>(null);
  readonly status = input<'connecting' | 'connected' | 'disconnected' | 'error'>('disconnected');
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
  private readonly drawEffect = effect(() => {
    this.pulses();
    this.currentToaNs();
    this.type();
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
    const left = 36;
    const right = 8;
    const top = 8;
    const bottom = 20;
    const plotWidth = Math.max(1, chartWidth - left - right);
    const plotHeight = Math.max(1, chartHeight - top - bottom);
    let min = this.chart().type === 'power' ? -80 : this.chart().type === 'angle' ? 0 : Number.POSITIVE_INFINITY;
    let max = this.chart().type === 'power' ? -20 : this.chart().type === 'angle' ? 360 : Number.NEGATIVE_INFINITY;
    for (const point of visiblePoints) {
      min = Math.min(min, point.value);
      max = Math.max(max, point.value);
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      min = 0;
      max = 1;
    } else if (min === max) {
      min -= 1;
      max += 1;
    } else if (this.chart().type !== 'power' && this.chart().type !== 'angle') {
      const padding = (max - min) * .08;
      min -= padding;
      max += padding;
    }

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

    if (visiblePoints.length === 0 || timeStartNs === null) return;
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
  }
}

function chartValue(pulse: DetailPulse, type: IntegratedDetailChartType): number {
  if (type === 'frequency') return pulse.frequencyKHz / 1_000;
  if (type === 'angle') return pulse.aoaHundredthDegree / 100;
  if (type === 'power') return pulse.powerTenthDbm / 10;
  return pulse.pulseWidthNs / 1_000;
}

function formatChartValue(value: number, type: IntegratedDetailChartType): string {
  if (type === 'power') return `${value.toFixed(0)} dBm`;
  if (type === 'angle') return `${value.toFixed(0)}°`;
  if (type === 'frequency') return `${value.toFixed(0)}`;
  return value.toFixed(1);
}
