import { Component, ElementRef, OnDestroy, OnInit, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { WaterfallStreamService } from './waterfall-stream.service';
import { DetailPulse, PulseDetailStreamService } from './pulse-detail-stream.service';
import { PulseDetailFiltersService } from './pulse-detail-filters.service';
export type DetailMetric = 'power' | 'width' | 'frequency';
export type DetailColor = 'frequency' | 'power' | 'width' | 'emitter';

@Component({ selector: 'app-pulse-detail-page', imports: [DecimalPipe], templateUrl: './pulse-detail-page.html', styleUrl: './pulse-detail-page.scss', host: { '[class.embedded]': 'embedded()' } })
export class PulseDetailPage implements OnInit, OnDestroy {
  readonly embedded = input(false);
  protected readonly stream = inject(WaterfallStreamService);
  protected readonly detail = inject(PulseDetailStreamService);
  protected readonly filters = inject(PulseDetailFiltersService);
  protected readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('plot');
  protected readonly deltaCanvas = viewChild<ElementRef<HTMLCanvasElement>>('deltaPlot');
  protected readonly pulses = computed(() => this.detail.pulses());
  protected readonly metric = signal<DetailMetric>('power');
  protected readonly color = signal<DetailColor>('frequency');
  protected readonly windowMs = signal(250);
  protected readonly mode = signal<'emitter' | 'range' | 'frequencies'>('emitter');
  protected readonly emitter = signal(1);
  protected readonly frequencyFrom = signal(9380);
  protected readonly frequencyTo = signal(9440);
  protected readonly frequencies = signal('9400, 9620');
  protected readonly toleranceMHz = signal(6);
  protected readonly showContext = signal(true);
  protected readonly frequencyListValid = computed(() => {
    const tokens = this.frequencies().split(',').map(value => value.trim());
    return tokens.length > 0 && tokens.every(token => token.length > 0 && Number.isFinite(Number(token)) && Number(token) > 0);
  });
  protected readonly isPaused = signal(false);
  protected readonly autoScale = signal(false);
  protected readonly yMinimum = signal(-80);
  protected readonly yMaximum = signal(-20);
  protected readonly colorPalette = signal<'spectrum' | 'colorblind'>('spectrum');
  protected readonly viewSpanNs = signal(250_000_000n);
  protected readonly viewEndNs = signal<bigint | null>(null);
  protected readonly cursor = signal<{ x: number; y: number; pulse: DetailPulse } | null>(null);
  private dragX?: number;
  private dragEndNs?: bigint;
  private smoothedBounds?: { min: number; max: number };
  protected readonly selectedPulses = computed(() => this.pulses().filter(pulse => this.isSelected(pulse)));
  protected readonly emitterIds = computed(() => [...new Set(this.pulses().map(pulse => pulse.emitterRef))].sort((a, b) => a - b));
  protected readonly stats = computed(() => this.detail.statistics());
  private animationFrame = 0;
  private filterUpdateTimer?: number;
  private mock = false;
  private initialized = false;
  private readonly draw = effect(() => { this.detail.revision(); this.pulses(); this.selectedPulses(); this.mode(); this.showContext(); this.metric(); this.color(); this.windowMs(); this.isPaused(); this.viewSpanNs(); this.viewEndNs(); this.yMinimum(); this.yMaximum(); this.autoScale(); this.colorPalette(); requestAnimationFrame(() => this.render()); });
  private readonly syncFilters = effect(() => {
    this.filters.frequencyFromMHz(); this.filters.frequencyToMHz(); this.filters.angleFromDegrees(); this.filters.angleToDegrees();
    this.filters.frequencyRangesMHz();
    this.filters.pulseWidthFromUs(); this.filters.pulseWidthToUs(); this.filters.powerFromDbm(); this.filters.powerToDbm();
    if (this.initialized) untracked(() => this.scheduleFilterUpdate());
  });

  ngOnInit(): void {
    if (!this.embedded()) this.stream.connect();
    this.mock = new URLSearchParams(window.location.search).get('mock') === '1';
    this.detail.connect(this.subscription(), this.mock);
    this.initialized = true;
    this.animate();
  }
  ngOnDestroy(): void { cancelAnimationFrame(this.animationFrame); window.clearTimeout(this.filterUpdateTimer); this.detail.disconnect(); if (!this.embedded()) this.stream.disconnect(); }
  protected selectMetric(value: string): void {
    if (value !== 'power' && value !== 'width' && value !== 'frequency') return;
    this.metric.set(value);
    if (value === 'power') { this.yMinimum.set(-80); this.yMaximum.set(-20); }
    else if (value === 'width') { this.yMinimum.set(0); this.yMaximum.set(4); }
    else { this.yMinimum.set(9_300); this.yMaximum.set(9_800); }
  }
  protected selectColor(value: string): void { if (value === 'frequency' || value === 'power' || value === 'width' || value === 'emitter') this.color.set(value); }
  protected selectWindow(value: string): void { const n = Number(value); if ([100, 250, 500, 1000].includes(n)) { this.windowMs.set(n); this.viewSpanNs.set(BigInt(n) * 1_000_000n); this.viewEndNs.set(null); this.updateSubscription(); } }
  protected setMode(value: 'emitter' | 'range' | 'frequencies'): void { this.mode.set(value); this.updateSubscription(); }
  protected setEmitter(value: string): void { this.emitter.set(Number(value)); this.updateSubscription(); }
  protected setFrequencyFrom(value: string): void { const n = Number(value); if (Number.isFinite(n) && n >= 0) { this.frequencyFrom.set(n); this.updateSubscription(); } }
  protected setFrequencyTo(value: string): void { const n = Number(value); if (Number.isFinite(n) && n >= 0) { this.frequencyTo.set(n); this.updateSubscription(); } }
  protected setFrequencies(value: string): void { this.frequencies.set(value); if (this.frequencyListValid()) this.updateSubscription(); }
  protected setTolerance(value: string): void { const n = Number(value); if (Number.isFinite(n)) { this.toleranceMHz.set(Math.max(0, n)); this.updateSubscription(); } }
  protected setFilterFrequencyFrom(value: string): void { this.filters.setFrequencyRange(Number(value), this.filters.frequencyToMHz()); }
  protected setFilterFrequencyTo(value: string): void { this.filters.setFrequencyRange(this.filters.frequencyFromMHz(), Number(value)); }
  protected setAngleFrom(value: string): void { this.filters.setAngleRange(Number(value), this.filters.angleToDegrees()); }
  protected setAngleTo(value: string): void { this.filters.setAngleRange(this.filters.angleFromDegrees(), Number(value)); }
  protected setPulseWidthFrom(value: string): void { this.filters.setPulseWidthRange(Number(value), this.filters.pulseWidthToUs()); }
  protected setPulseWidthTo(value: string): void { this.filters.setPulseWidthRange(this.filters.pulseWidthFromUs(), Number(value)); }
  protected setPowerFrom(value: string): void { this.filters.setPowerRange(Number(value), this.filters.powerToDbm()); }
  protected setPowerTo(value: string): void { this.filters.setPowerRange(this.filters.powerFromDbm(), Number(value)); }
  protected setContext(value: boolean): void { this.showContext.set(value); }
  protected setReceiver(value: string): void { this.stream.configure(value, this.stream.timeWindowSeconds()); this.updateSubscription(); }
  protected setPaused(paused: boolean): void {
    if (paused === this.isPaused()) return;
    this.isPaused.set(paused);
    if (paused) this.viewEndNs.set(this.detail.currentToaNs() ?? this.pulses().at(-1)?.toaNs ?? null);
    else { this.viewEndNs.set(null); this.viewSpanNs.set(BigInt(this.windowMs()) * 1_000_000n); }
    this.updateSubscription();
  }
  protected setAutoScale(value: boolean): void { this.autoScale.set(value); if (!value) this.smoothedBounds = undefined; }
  protected setYMinimum(value: string): void { const n = Number(value); if (Number.isFinite(n) && n < this.yMaximum()) this.yMinimum.set(n); }
  protected setYMaximum(value: string): void { const n = Number(value); if (Number.isFinite(n) && n > this.yMinimum()) this.yMaximum.set(n); }
  protected setPalette(value: string): void { if (value === 'spectrum' || value === 'colorblind') this.colorPalette.set(value); }
  protected onWheel(event: WheelEvent): void {
    if (!this.isPaused()) return;
    event.preventDefault();
    const next = this.viewSpanNs() * (event.deltaY < 0 ? 8n : 5n) / (event.deltaY < 0 ? 10n : 4n);
    this.viewSpanNs.set(next < 1_000_000n ? 1_000_000n : next > 10_000_000_000n ? 10_000_000_000n : next);
  }
  protected onPointerDown(event: PointerEvent): void {
    if (!this.isPaused() || event.button !== 0) return;
    this.dragX = event.clientX; this.dragEndNs = this.visibleEnd();
    (event.currentTarget as HTMLCanvasElement).setPointerCapture(event.pointerId);
    this.cursor.set(null);
  }
  protected onPointerUp(): void { this.dragX = undefined; this.dragEndNs = undefined; }
  protected onPointerMove(event: PointerEvent): void {
    const canvas = event.currentTarget as HTMLCanvasElement, rect = canvas.getBoundingClientRect();
    if (this.isPaused() && this.dragX !== undefined && this.dragEndNs !== undefined) {
      const delta = -BigInt(Math.round((event.clientX - this.dragX) / Math.max(1, rect.width) * Number(this.viewSpanNs())));
      this.viewEndNs.set(this.dragEndNs + delta); return;
    }
    const xRatio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const visible = this.visiblePulses(), start = this.visibleStart(), span = this.viewSpanNs();
    const target = start + BigInt(Math.round(xRatio * Number(span)));
    const nearest = visible.reduce<DetailPulse | null>((best, p) => !best || absBigInt(p.toaNs - target) < absBigInt(best.toaNs - target) ? p : best, null);
    if (nearest) this.cursor.set({ x: event.clientX - rect.left, y: event.clientY - rect.top, pulse: nearest });
  }
  protected onPointerLeave(): void { this.cursor.set(null); }
  protected isSelected(pulse: DetailPulse): boolean {
    const frequencyMHz = pulse.frequencyKHz / 1000;
    if (this.mode() === 'emitter') return pulse.emitterRef === this.emitter();
    if (this.mode() === 'range') return frequencyMHz >= this.frequencyFrom() && frequencyMHz <= this.frequencyTo();
    return this.frequencies().split(',').map(Number).filter(Number.isFinite)
      .some(frequency => Math.abs(frequencyMHz - frequency) <= this.toleranceMHz());
  }
  protected visiblePulses(): DetailPulse[] {
    const end = this.visibleEnd(), start = this.visibleStart();
    return this.pulses().filter(pulse => pulse.toaNs >= start && pulse.toaNs <= end);
  }
  protected visibleEnd(): bigint { return this.viewEndNs() ?? this.detail.currentToaNs() ?? this.pulses().at(-1)?.toaNs ?? 0n; }
  protected visibleStart(): bigint { const start = this.visibleEnd() - this.viewSpanNs(); return start > 0n ? start : 0n; }
  protected emitterColor(id: number): string { return `hsl(${(id * 137.508) % 360} 68% 56%)`; }
  private subscription() {
    return { receiverId: this.stream.selectedReceiver(), windowMs: this.windowMs(), selectionMode: this.mode(), emitterRef: this.emitter(),
      frequencyFromMHz: this.frequencyFrom(), frequencyToMHz: this.frequencyTo(),
      frequenciesMHz: this.frequencyListValid() ? this.frequencies().split(',').map(Number) : [], toleranceMHz: this.toleranceMHz(),
      filterFrequencyFromMHz: this.filters.frequencyFromMHz(), filterFrequencyToMHz: this.filters.frequencyToMHz(),
      filterFrequencyRangesMHz: this.filters.frequencyRangesMHz(),
      angleFromDegrees: this.filters.angleFromDegrees(), angleToDegrees: this.filters.angleToDegrees(),
      pulseWidthFromUs: this.filters.pulseWidthFromUs(), pulseWidthToUs: this.filters.pulseWidthToUs(),
      powerFromDbm: this.filters.powerFromDbm(), powerToDbm: this.filters.powerToDbm(), paused: this.isPaused() };
  }
  private updateSubscription(): void { this.detail.update(this.subscription()); }
  private scheduleFilterUpdate(): void {
    window.clearTimeout(this.filterUpdateTimer);
    this.filterUpdateTimer = window.setTimeout(() => this.updateSubscription(), 100);
  }
  private animate(): void {
    this.render();
    this.animationFrame = requestAnimationFrame(() => this.animate());
  }
  private render(): void {
    const canvas = this.canvas()?.nativeElement; if (!canvas) return;
    const rect = canvas.getBoundingClientRect(), ratio = devicePixelRatio || 1;
    const pixelWidth = Math.max(1, Math.floor(rect.width * ratio)), pixelHeight = Math.max(1, Math.floor(rect.height * ratio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) { canvas.width = pixelWidth; canvas.height = pixelHeight; }
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const w = rect.width, h = rect.height, left = 58, right = 12, top = 12, bottom = 34;
    ctx.fillStyle = '#0b1522'; ctx.fillRect(0, 0, w, h);
    const points = this.visiblePulses(), latest = this.visibleEnd(), start = this.visibleStart(), span = this.viewSpanNs();
    let min = this.yMinimum(), max = this.yMaximum();
    if (this.autoScale() && points.length) {
      const values = points.map(pulse => metricValue(pulse, this.metric())).sort((a, b) => a - b);
      const targetMin = values[Math.floor(values.length * .02)], targetMax = values[Math.floor(values.length * .98)];
      const pad = Math.max((targetMax - targetMin) * .08, .1);
      const next = { min: targetMin - pad, max: targetMax + pad };
      this.smoothedBounds = this.smoothedBounds ? { min: this.smoothedBounds.min * .85 + next.min * .15, max: this.smoothedBounds.max * .85 + next.max * .15 } : next;
      min = this.smoothedBounds.min; max = this.smoothedBounds.max;
    }
    ctx.strokeStyle = 'rgba(197,216,233,.16)'; ctx.fillStyle = '#a9b8c7'; ctx.font = `${10 * ratio}px sans-serif`;
    for (let i=0;i<=4;i++) { const y=top+(h-top-bottom)*i/4; ctx.beginPath(); ctx.moveTo(left,y); ctx.lineTo(w-right,y); ctx.stroke(); ctx.fillText((max-(max-min)*i/4).toFixed(1), 5, y+3); }
    for (const pulse of points) {
      const x = w-right-Number(latest-pulse.toaNs)/Math.max(1,Number(span))*(w-left-right);
      const v = metricValue(pulse,this.metric()), y = h-bottom-(v-min)/(max-min)*(h-top-bottom);
      const selected = this.isSelected(pulse);
      if (!selected && !this.showContext()) continue;
      ctx.fillStyle = selected ? pulseColor(pulse,this.color(),this.colorPalette()) : '#8793a1'; ctx.globalAlpha = selected ? .9 : .28; ctx.beginPath(); ctx.arc(x,y,Math.max(1.5,selected?3:2),0,Math.PI*2); ctx.fill();
    }
    ctx.globalAlpha=1; ctx.fillStyle='#a9b8c7'; ctx.textAlign='left';
    for(let tick=0;tick<=4;tick++){const x=left+(w-left-right)*tick/4;ctx.fillText(tick===4?'jetzt':`−${Math.round(Number(span)*(4-tick)/4/1e6)} ms`,x-12,h-10);}
    ctx.save(); ctx.translate(14,h/2); ctx.rotate(-Math.PI/2); ctx.textAlign='center'; ctx.fillStyle='#d7e0e8'; ctx.fillText(this.metric()==='power'?'Power (dBm)':this.metric()==='width'?'Pulsbreite (µs)':'Frequenz (MHz)',0,0); ctx.restore();
    this.renderDelta(points, latest, start, ratio);
  }
  private renderDelta(points: DetailPulse[], latest: bigint, start: bigint, ratio: number): void {
    const canvas = this.deltaCanvas()?.nativeElement; if (!canvas) return;
    const rect = canvas.getBoundingClientRect(), pixelWidth = Math.max(1, Math.floor(rect.width * ratio)), pixelHeight = Math.max(1, Math.floor(rect.height * ratio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) { canvas.width = pixelWidth; canvas.height = pixelHeight; }
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const width = rect.width, height = rect.height;
    ctx.fillStyle = '#0b1522'; ctx.fillRect(0, 0, width, height);
    const selected = points.filter(pulse => this.isSelected(pulse));
    const deltas = selected.slice(1).map((pulse, index) => ({ toa: pulse.toaNs, value: Number(pulse.toaNs - selected[index].toaNs) / 1000 })).filter(item => item.value > 0 && item.value < 3000);
    const max = Math.max(100, ...deltas.map(item => item.value)) * 1.1, left = 58, top = 8, bottom = 24, right = 12;
    ctx.strokeStyle = 'rgba(197,216,233,.16)'; ctx.fillStyle = '#a9b8c7'; ctx.font = `${10 * ratio}px sans-serif`;
    for (let tick = 0; tick <= 4; tick++) { const y = top + (height - top - bottom) * tick / 4; ctx.beginPath(); ctx.moveTo(left, y); ctx.lineTo(width - right, y); ctx.stroke(); ctx.fillText((max * (1 - tick / 4)).toFixed(0), 5, y + 3); }
    ctx.fillStyle = '#4da3ff';
    for (const item of deltas) { const x = width - right - Number(latest - item.toa) / Math.max(1, Number(this.viewSpanNs())) * (width - left - right), y = height - bottom - item.value / max * (height - top - bottom); ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fill(); }
  }
}

function absBigInt(value: bigint): bigint { return value < 0n ? -value : value; }
function metricValue(p: DetailPulse, metric: DetailMetric): number { return metric==='power' ? p.powerTenthDbm/10 : metric==='width' ? p.pulseWidthNs/1000 : p.frequencyKHz/1000; }
function pulseColor(p: DetailPulse, color: DetailColor, palette: 'spectrum' | 'colorblind'): string {
  if (color==='emitter') return `hsl(${(p.emitterRef * 137.508) % 360} 68% 60%)`;
  const v=color==='frequency'?p.frequencyKHz/60_000_000:color==='power'?(p.powerTenthDbm+800)/400:p.pulseWidthNs/1_000_000;
  const value=Math.max(0,Math.min(1,v));
  const hue=palette==='spectrum' ? 240*(1-value) : value<.5 ? 220-value*100 : 170-(value-.5)*220;
  const saturation=palette==='spectrum'?78:70;
  return `hsl(${hue.toFixed(0)} ${saturation}% 58%)`;
}
