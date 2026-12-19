import { DecimalPipe } from '@angular/common';
import { Component, ElementRef, OnDestroy, OnInit, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { PulseDetailPage } from './pulse-detail-page';
import { LanguageService } from './language.service';
import { WaterfallRow, WaterfallStreamService } from './waterfall-stream.service';
import { PulseDetailFiltersService } from './pulse-detail-filters.service';

const AMPLITUDE_BIN_WIDTH_TENTH_DBM = 10;
const ROWS_PER_SECOND = 10;
const MIN_FREQUENCY_GHZ = 0;
const MAX_FREQUENCY_GHZ = 60;
const MIN_ZOOM_WIDTH_GHZ = 0.1;

export interface WaterfallFrequencyBand {
  fromGHz: number;
  toGHz: number;
}

@Component({
  selector: 'app-live-dashboard-page',
  imports: [DecimalPipe, PulseDetailPage],
  styleUrl: './live-dashboard-page.scss',
  templateUrl: './live-dashboard-page.html',
  host: { '[class.integrated]': 'integrated()' },
})
export class LiveDashboardPage implements OnInit, OnDestroy {
  protected readonly i18n = inject(LanguageService);
  protected readonly stream = inject(WaterfallStreamService);
  private readonly detailFilters = inject(PulseDetailFiltersService);
  protected readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('waterfallCanvas');
  readonly integrated = input(false);
  readonly displayFrequencyFromGHz = input<number | null>(null);
  readonly displayFrequencyToGHz = input<number | null>(null);
  readonly displayAmplitudeThresholdDbm = input<number | null>(null);
  readonly paused = input(false);
  readonly selectedFrequencyBands = input<WaterfallFrequencyBand[]>([]);
  readonly frequencyBandsSelected = output<WaterfallFrequencyBand[]>();
  protected readonly localFrequencyFromGHz = signal(MIN_FREQUENCY_GHZ);
  protected readonly localFrequencyToGHz = signal(MAX_FREQUENCY_GHZ);
  protected readonly localAmplitudeThresholdDbm = signal(-65);
  protected readonly frequencyFromGHz = computed(() => this.displayFrequencyFromGHz() ?? this.localFrequencyFromGHz());
  protected readonly frequencyToGHz = computed(() => this.displayFrequencyToGHz() ?? this.localFrequencyToGHz());
  protected readonly amplitudeThresholdDbm = computed(() => this.displayAmplitudeThresholdDbm() ?? this.localAmplitudeThresholdDbm());
  protected readonly localPaused = signal(false);
  protected readonly isPaused = computed(() => this.paused() || this.localPaused());
  protected readonly detailOpen = signal(false);
  protected readonly selectedRange = signal<string | null>(null);
  protected readonly cursorReadout = signal('');
  protected readonly dragEndX = signal<number | null>(null);
  protected readonly selectionLeft = computed(() => {
    const start = this.pointerStartX();
    const end = this.dragEndX();
    return start === null || end === null ? 0 : Math.min(start, end) * 100;
  });
  protected readonly selectionWidth = computed(() => {
    const start = this.pointerStartX();
    const end = this.dragEndX();
    return start === null || end === null ? 0 : Math.abs(start - end) * 100;
  });
  protected readonly selectedBandPositions = computed(() => {
    const from = this.frequencyFromGHz();
    const to = this.frequencyToGHz();
    if (to <= from) return [];
    return this.selectedFrequencyBands().flatMap((band) => {
      const visibleFrom = Math.max(from, band.fromGHz);
      const visibleTo = Math.min(to, band.toGHz);
      return visibleTo <= visibleFrom ? [] : [{
        left: (visibleFrom - from) / (to - from) * 100,
        width: (visibleTo - visibleFrom) / (to - from) * 100,
      }];
    });
  });
  protected readonly pausedRows = signal<WaterfallRow[] | null>(null);
  protected readonly displayRows = computed(() => this.pausedRows() ?? this.stream.rows());
  protected readonly clockNow = signal(Date.now());
  protected readonly statusText = computed(() => {
    if (this.stream.status() === 'connected') return this.i18n.t('connected');
    if (this.stream.status() === 'connecting') return this.i18n.t('connecting');
    if (this.stream.status() === 'error') return this.i18n.t('streamError');
    return this.i18n.t('disconnected');
  });
  protected readonly pipelineHint = computed(() => {
    const metrics = this.stream.pipelineMetrics();
    if (metrics.receivedDatagrams === 0) return this.i18n.t('noDatagramsHint');
    if (metrics.decodedPdws === 0 && metrics.rejectedDatagrams > 0) return this.i18n.t('rejectedDatagramsHint');
    if (metrics.decodedPdws > 0 && metrics.consumedBatches === 0) return this.i18n.t('noConsumedBatchesHint');
    return this.i18n.t('noWaterfallHint');
  });
  protected readonly latestRow = computed(() => this.displayRows()
    .filter((row) => row.receiverId === this.stream.selectedReceiver())
    .at(-1));
  protected readonly latestDataAgeMs = computed(() => {
    const now = this.clockNow();
    const latest = this.latestRow();
    return latest ? Math.max(0, now - latest.startTimeMs) : null;
  });
  protected readonly isStale = computed(() => {
    const age = this.latestDataAgeMs();
    return age !== null && age > 2_000;
  });
  protected readonly dataUnavailable = computed(() => {
    const age = this.latestDataAgeMs();
    return age !== null && age > this.stream.timeWindowSeconds() * 1_000;
  });
  protected readonly latencyMs = computed(() => this.dataUnavailable() ? null : this.latestDataAgeMs());
  protected readonly hasGap = computed(() => {
    return this.visibleRows().some((row) => row.gap);
  });
  protected readonly reductionPercent = computed(() => {
    const rows = this.visibleRows();
    const input = rows.reduce((sum, row) => sum + row.inputPulseCount, 0);
    if (input === 0) return 0;
    const accepted = rows.reduce((sum, row) => sum + this.filteredPulseCount(row), 0);
    return Math.max(0, Math.min(100, (1 - accepted / input) * 100));
  });

  protected readonly visibleRows = computed(() => {
    const now = this.clockNow();
    if (this.dataUnavailable()) return [];
    const windowStart = now - this.stream.timeWindowSeconds() * 1_000;
    const rowCount = this.stream.timeWindowSeconds() * ROWS_PER_SECOND;
    return this.displayRows()
      .filter((row) => row.receiverId === this.stream.selectedReceiver()
        && row.startTimeMs + row.durationMs > windowStart
        && row.startTimeMs <= now)
      .slice(-rowCount);
  });
  protected readonly frequencyTicks = computed(() =>
    createFrequencyTicks(this.frequencyFromGHz(), this.frequencyToGHz()));
  protected readonly maximumVisibleCount = computed(() => {
    let maximumCount = 0;
    for (const row of this.visibleRows()) {
      const { startBin, endBin } = this.frequencyBinsForRow(row);
      for (let frequencyBin = startBin; frequencyBin < endBin; frequencyBin++) {
        maximumCount = Math.max(maximumCount, this.sumAmplitudeBins(
          row,
          frequencyBin,
          this.minimumAmplitudeBin(row),
        ));
      }
    }
    return maximumCount;
  });
  protected readonly densityLegendValues = computed(() => {
    const maximum = this.maximumVisibleCount();
    if (maximum === 0) return ['0', '–', '–', '0'];
    const logMaximum = Math.log1p(maximum);
    return [
      '0',
      String(Math.max(1, Math.round(Math.expm1(logMaximum * 0.25)))),
      String(Math.max(1, Math.round(Math.expm1(logMaximum * 0.6)))),
      String(maximum),
    ];
  });
  protected readonly densityLegendPositions = [0, 25, 60, 100] as const;
  private clockTimer?: number;
  protected readonly pointerStartX = signal<number | null>(null);
  private readonly filteredCountsCache = new WeakMap<WaterfallRow, { startAmplitudeBin: number; counts: Uint32Array }>();
  private additiveSelection = false;
  private readonly pauseEffect = effect(() => {
    const externallyPaused = this.paused();
    const locallyPaused = this.localPaused();
    if (externallyPaused) {
      this.pausedRows.set(untracked(() => [...this.stream.rows()]));
    } else if (!locallyPaused) {
      this.pausedRows.set(null);
      this.clockNow.set(Date.now());
    }
  });
  private readonly drawEffect = effect(() => {
    this.displayRows();
    this.frequencyFromGHz();
    this.frequencyToGHz();
    this.amplitudeThresholdDbm();
    this.stream.timeWindowSeconds();
    this.stream.selectedReceiver();
    this.clockNow();
    requestAnimationFrame(() => this.drawWaterfall());
  });

  ngOnInit(): void {
    this.stream.connect();
    this.clockTimer = window.setInterval(() => {
      if (!this.isPaused()) this.clockNow.set(Date.now());
    }, 100);
  }

  ngOnDestroy(): void {
    window.clearInterval(this.clockTimer);
    this.stream.disconnect();
  }

  protected setTimeWindow(seconds: number): void {
    this.stream.configure(this.stream.selectedReceiver(), seconds);
  }

  protected setReceiver(receiverId: string): void {
    this.stream.configure(receiverId, this.stream.timeWindowSeconds());
  }

  protected setFrequencyFrom(value: string): void {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      const from = Math.max(MIN_FREQUENCY_GHZ, Math.min(parsed, this.frequencyToGHz() - MIN_ZOOM_WIDTH_GHZ));
      this.localFrequencyFromGHz.set(from);
      this.stream.configureFrequencyRange(from, this.frequencyToGHz());
      this.detailFilters.setFrequencyRange(from * 1_000, this.frequencyToGHz() * 1_000);
    }
  }

  protected setFrequencyTo(value: string): void {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      const to = Math.min(MAX_FREQUENCY_GHZ, Math.max(parsed, this.frequencyFromGHz() + MIN_ZOOM_WIDTH_GHZ));
      this.localFrequencyToGHz.set(to);
      this.stream.configureFrequencyRange(this.frequencyFromGHz(), to);
      this.detailFilters.setFrequencyRange(this.frequencyFromGHz() * 1_000, to * 1_000);
    }
  }

  protected setAmplitude(value: string): void {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      this.localAmplitudeThresholdDbm.set(parsed);
      this.detailFilters.setPowerRange(parsed, 3_276.7);
    }
  }

  protected togglePause(): void {
    if (this.localPaused()) {
      this.localPaused.set(false);
      this.pausedRows.set(null);
    } else {
      this.pausedRows.set([...this.stream.rows()]);
      this.localPaused.set(true);
    }
  }

  protected onPointerMove(event: PointerEvent): void {
    const canvas = this.canvas()?.nativeElement;
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect();
    const xRatio = Math.max(0, Math.min(0.999_999, (event.clientX - bounds.left) / bounds.width));
    if (this.pointerStartX() !== null) this.dragEndX.set(xRatio);
    const yRatio = Math.max(0, Math.min(0.999_999, (event.clientY - bounds.top) / bounds.height));
    const frequencyGHz = this.frequencyFromGHz() + xRatio * (this.frequencyToGHz() - this.frequencyFromGHz());
    const reversedRows = [...this.visibleRows()].reverse();
    const row = reversedRows[Math.floor(yRatio * reversedRows.length)];
    const pulseCount = row ? this.filteredPulseCountAtFrequency(row, frequencyGHz) : 0;
    const locale = this.i18n.language() === 'de' ? 'de-DE' : 'en-US';
    const timeLabel = row ? new Date(row.startTimeMs).toLocaleTimeString(locale, { hour12: false }) : '—';
    this.cursorReadout.set(`${frequencyGHz.toFixed(3)} GHz · ${timeLabel} · ${pulseCount} ${this.i18n.t('pulseDensity')}`);
  }

  protected onPointerLeave(): void {
    this.cursorReadout.set('');
  }

  protected onPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    const bounds = (event.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    const startX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    this.pointerStartX.set(startX);
    this.dragEndX.set(startX);
    this.additiveSelection = event.ctrlKey || event.metaKey;
    (event.currentTarget as HTMLCanvasElement).setPointerCapture(event.pointerId);
  }

  protected onPointerUp(event: PointerEvent): void {
    const startX = this.pointerStartX();
    if (startX === null) return;
    const bounds = (event.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    const endX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    const low = Math.min(startX, endX);
    const high = Math.max(startX, endX);
    this.pointerStartX.set(null);
    if (high <= low) {
      this.dragEndX.set(null);
      this.additiveSelection = false;
      return;
    }
    const widthGHz = this.frequencyToGHz() - this.frequencyFromGHz();
    const fromGHz = Math.max(MIN_FREQUENCY_GHZ, this.frequencyFromGHz() + low * widthGHz);
    const toGHz = Math.min(MAX_FREQUENCY_GHZ, this.frequencyFromGHz() + high * widthGHz);
    if (toGHz <= fromGHz) {
      this.dragEndX.set(null);
      this.additiveSelection = false;
      return;
    }
    const selectedBand = { fromGHz, toGHz };
    if (this.integrated()) {
      this.dragEndX.set(null);
      const bands = this.additiveSelection
        ? mergeFrequencyBands([...this.selectedFrequencyBands(), selectedBand])
        : [selectedBand];
      this.additiveSelection = false;
      this.frequencyBandsSelected.emit(bands);
      return;
    }
    this.additiveSelection = false;
    this.localFrequencyFromGHz.set(fromGHz);
    this.localFrequencyToGHz.set(toGHz);
    this.selectedRange.set(`${fromGHz.toFixed(3)}–${toGHz.toFixed(3)} GHz`);
    this.dragEndX.set(null);
    this.stream.configureFrequencyRange(fromGHz, toGHz);
    this.detailFilters.setFrequencyRange(fromGHz * 1_000, toGHz * 1_000);
  }

  protected onCanvasKeydown(event: KeyboardEvent): void {
    if (!this.integrated()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.frequencyBandsSelected.emit([]);
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    const selectedBands = this.selectedFrequencyBands();
    const selected = selectedBands.at(-1) ?? null;
    const step = MIN_ZOOM_WIDTH_GHZ;
    if (!selected) {
      const centeredFrom = this.frequencyFromGHz() + (this.frequencyToGHz() - this.frequencyFromGHz() - step) / 2;
      const fromGHz = Math.max(MIN_FREQUENCY_GHZ,
        Math.min(Math.round(centeredFrom * 10) / 10, MAX_FREQUENCY_GHZ - step));
      this.frequencyBandsSelected.emit([{ fromGHz, toGHz: fromGHz + step }]);
      return;
    }
    const fromTenths = Math.round(selected.fromGHz * 10);
    const widthTenths = Math.max(1, Math.round((selected.toGHz - selected.fromGHz) * 10));
    if (event.shiftKey) {
      const nextFromTenths = direction < 0 ? Math.max(0, fromTenths - 1) : fromTenths;
      const nextToTenths = direction > 0
        ? Math.min(MAX_FREQUENCY_GHZ * 10, fromTenths + widthTenths + 1)
        : Math.min(MAX_FREQUENCY_GHZ * 10, fromTenths + widthTenths);
      const fromGHz = nextFromTenths / 10;
      const toGHz = nextToTenths / 10;
      if (toGHz - fromGHz >= step) {
        this.frequencyBandsSelected.emit(mergeFrequencyBands([...selectedBands.slice(0, -1), { fromGHz, toGHz }]));
      }
      return;
    }
    const nextFromTenths = Math.max(0, Math.min(fromTenths + direction, MAX_FREQUENCY_GHZ * 10 - widthTenths));
    this.frequencyBandsSelected.emit(mergeFrequencyBands([...selectedBands.slice(0, -1), {
      fromGHz: nextFromTenths / 10,
      toGHz: (nextFromTenths + widthTenths) / 10,
    }]));
  }

  protected useFullFrequencyRange(): void {
    this.localFrequencyFromGHz.set(MIN_FREQUENCY_GHZ);
    this.localFrequencyToGHz.set(MAX_FREQUENCY_GHZ);
    this.selectedRange.set(null);
    this.dragEndX.set(null);
    if (this.integrated()) {
      this.frequencyBandsSelected.emit([]);
      return;
    }
    this.stream.configureFrequencyRange(MIN_FREQUENCY_GHZ, MAX_FREQUENCY_GHZ);
    this.detailFilters.setFrequencyRange(MIN_FREQUENCY_GHZ * 1_000, MAX_FREQUENCY_GHZ * 1_000);
  }

  private drawWaterfall(): void {
    const canvas = this.canvas()?.nativeElement;
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect();
    const pixelRatio = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.floor(bounds.width * pixelRatio));
    const height = Math.max(1, Math.floor(bounds.height * pixelRatio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d');
    if (!context) return;
    context.fillStyle = '#0b1522';
    context.fillRect(0, 0, width, height);

    const windowMs = this.stream.timeWindowSeconds() * 1_000;
    const now = this.clockNow();
    const windowStart = now - windowMs;
    const maximumCount = this.maximumVisibleCount();

    this.visibleRows().forEach((row) => {
      const rowStart = Math.max(row.startTimeMs, windowStart);
      const rowEnd = Math.min(row.startTimeMs + row.durationMs, now);
      if (rowEnd <= rowStart) return;
      const y = Math.floor((now - rowEnd) / windowMs * height);
      const nextY = Math.ceil((now - rowStart) / windowMs * height);
      if (row.gap) {
        context.fillStyle = '#152334';
        context.fillRect(0, y, width, Math.max(1, nextY - y));
        context.strokeStyle = 'rgba(144, 164, 184, .24)';
        context.lineWidth = Math.max(1, pixelRatio);
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(width, nextY);
        context.stroke();
        return;
      }
      const { startBin, endBin } = this.frequencyBinsForRow(row);
      const frequencyFrom = row.minFrequencyKHz / 1_000_000;
      const frequencySpan = (row.maxFrequencyKHz - row.minFrequencyKHz) / 1_000_000;
      const viewSpan = this.frequencyToGHz() - this.frequencyFromGHz();
      const dotSize = Math.max(1, 1.5 * pixelRatio);
      const minAmplitudeBin = this.minimumAmplitudeBin(row);
      for (let frequencyBin = startBin; frequencyBin < endBin; frequencyBin++) {
        const count = this.sumAmplitudeBins(row, frequencyBin, minAmplitudeBin);
        if (count === 0) continue;
        const intensity = Math.log1p(count) / Math.log1p(Math.max(1, maximumCount));
        context.fillStyle = densityColor(intensity);
        const binFrequency = frequencyFrom + (frequencyBin + 0.5) * frequencySpan / row.frequencyBinCount;
        const x = Math.round((binFrequency - this.frequencyFromGHz()) / viewSpan * width - dotSize / 2);
        context.fillRect(x, y + Math.max(0, (nextY - y - dotSize) / 2), dotSize, Math.min(dotSize, Math.max(1, nextY - y)));
      }
    });

    context.strokeStyle = 'rgba(197, 216, 233, .15)';
    context.lineWidth = Math.max(1, pixelRatio);
    for (let tick = 1; tick < 4; tick++) {
      const y = Math.round(tick * height / 4);
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(width, y);
      context.stroke();
    }
    context.strokeStyle = 'rgba(197, 216, 233, .22)';
    for (let tick = 1; tick < 5; tick++) {
      const x = Math.round(tick * width / 5);
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x, height);
      context.stroke();
    }
  }

  private sumAmplitudeBins(row: WaterfallRow, frequencyBin: number, startAmplitudeBin: number): number {
    return this.filteredFrequencyCounts(row, startAmplitudeBin)[frequencyBin] ?? 0;
  }

  private filteredFrequencyCounts(row: WaterfallRow, startAmplitudeBin: number): Uint32Array {
    const cached = this.filteredCountsCache.get(row);
    if (cached?.startAmplitudeBin === startAmplitudeBin) return cached.counts;
    const counts = new Uint32Array(row.frequencyBinCount);
    for (let amplitudeBin = startAmplitudeBin; amplitudeBin < row.amplitudeBinCount; amplitudeBin++) {
      const offset = amplitudeBin * row.frequencyBinCount;
      for (let frequencyBin = 0; frequencyBin < row.frequencyBinCount; frequencyBin++) {
        counts[frequencyBin] += row.counts[offset + frequencyBin] ?? 0;
      }
    }
    this.filteredCountsCache.set(row, { startAmplitudeBin, counts });
    return counts;
  }

  private frequencyBinsForRow(row: WaterfallRow): { startBin: number; endBin: number } {
    const rowFrom = row.minFrequencyKHz / 1_000_000;
    const rowTo = row.maxFrequencyKHz / 1_000_000;
    const span = rowTo - rowFrom;
    if (span <= 0 || row.frequencyBinCount <= 0) return { startBin: 0, endBin: 0 };
    const from = Math.max(rowFrom, this.frequencyFromGHz());
    const to = Math.min(rowTo, this.frequencyToGHz());
    if (to <= from) return { startBin: 0, endBin: 0 };
    return {
      startBin: Math.max(0, Math.floor((from - rowFrom) / span * row.frequencyBinCount)),
      endBin: Math.min(row.frequencyBinCount, Math.ceil((to - rowFrom) / span * row.frequencyBinCount)),
    };
  }

  private filteredPulseCount(row: WaterfallRow): number {
    const { startBin: from, endBin: to } = this.frequencyBinsForRow(row);
    const frequencyCounts = this.filteredFrequencyCounts(row, this.minimumAmplitudeBin(row));
    let count = 0;
    for (let frequencyBin = from; frequencyBin < to; frequencyBin++) count += frequencyCounts[frequencyBin];
    return count;
  }

  private filteredPulseCountAtFrequency(row: WaterfallRow, frequencyGHz: number): number {
    const rowFrom = row.minFrequencyKHz / 1_000_000;
    const rowSpan = (row.maxFrequencyKHz - row.minFrequencyKHz) / 1_000_000;
    if (frequencyGHz < rowFrom || frequencyGHz >= rowFrom + rowSpan || rowSpan <= 0) return 0;
    const frequencyBin = Math.max(0, Math.min(row.frequencyBinCount - 1,
      Math.floor((frequencyGHz - rowFrom) * row.frequencyBinCount / rowSpan)));
    return this.sumAmplitudeBins(row, frequencyBin, this.minimumAmplitudeBin(row));
  }

  private minimumAmplitudeBin(row: WaterfallRow): number {
    return Math.max(0, Math.ceil(
      (this.amplitudeThresholdDbm() * 10 - row.minPowerTenthDbm) / AMPLITUDE_BIN_WIDTH_TENTH_DBM,
    ));
  }
}

function createFrequencyTicks(fromGHz: number, toGHz: number): Array<{ value: number; position: number; label: string }> {
  const span = toGHz - fromGHz;
  if (span <= 0) return [];
  const minimumStep = Math.max(1, Math.ceil(span / 8));
  const step = [1, 2, 5, 10, 20, 50, 100].find((candidate) => candidate >= minimumStep)
    ?? Math.ceil(minimumStep / 100) * 100;
  const values = [fromGHz];
  for (let value = Math.ceil(fromGHz / step) * step; value < toGHz; value += step) {
    if (value > fromGHz) values.push(value);
  }
  values.push(toGHz);
  return values.map((value) => ({
    value,
    position: (value - fromGHz) / span * 100,
    label: Number.isInteger(value) ? String(value) : value.toFixed(1),
  }));
}

function densityColor(intensity: number): string {
  if (intensity < 0.25) return blendColor([11, 21, 34], [21, 91, 125], intensity / 0.25);
  if (intensity < 0.6) return blendColor([21, 91, 125], [39, 183, 190], (intensity - 0.25) / 0.35);
  return blendColor([39, 183, 190], [248, 194, 89], (intensity - 0.6) / 0.4);
}

function blendColor(from: number[], to: number[], ratio: number): string {
  const channels = from.map((value, index) => Math.round(value + (to[index] - value) * Math.max(0, Math.min(1, ratio))));
  return `rgb(${channels[0]} ${channels[1]} ${channels[2]})`;
}

function mergeFrequencyBands(bands: WaterfallFrequencyBand[]): WaterfallFrequencyBand[] {
  const sorted = [...bands].sort((left, right) => left.fromGHz - right.fromGHz);
  const merged: WaterfallFrequencyBand[] = [];
  for (const band of sorted) {
    const previous = merged.at(-1);
    if (previous && band.fromGHz <= previous.toGHz) {
      previous.toGHz = Math.max(previous.toGHz, band.toGHz);
    } else {
      merged.push({ ...band });
    }
  }
  return merged;
}
