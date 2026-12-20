import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AoaDisplay } from './aoa-display';
import { AoaStreamService } from './aoa-stream.service';
import { AoaSector, AoaTile } from './aoa-types';
import { IntegratedDetailChart } from './integrated-detail-chart';
import { IntegratedDetailWorkspace } from './integrated-detail-workspace';
import { IntegratedLivePage } from './integrated-live-page';
import { LiveDashboardPage } from './live-dashboard-page';
import { PulseDetailFiltersService } from './pulse-detail-filters.service';
import { DetailPulse, PulseDetailStreamService } from './pulse-detail-stream.service';
import { WaterfallRow, WaterfallStreamService } from './waterfall-stream.service';

describe('IntegratedLivePage', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('offers a home icon link back to the start page', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture } = await setup();
    fixture.detectChanges();

    const homeLink = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('.home-button');
    expect(homeLink?.getAttribute('href')).toBe('/start');
    expect(homeLink?.getAttribute('aria-label')).toBe('Zur Startseite');
    fixture.destroy();
  });

  it('shows each integrated stream state through its existing panel icon', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, waterfall, aoa, detail } = await setup();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const waterfallIcon = element.querySelector<HTMLElement>('.waterfall-mark')!;
    const aoaIcon = element.querySelector<HTMLElement>('.aoa-mark')!;
    const detailIcons = Array.from(element.querySelectorAll<HTMLElement>('.detail-icon'));
    expect(waterfallIcon.classList.contains('status-active')).toBe(true);
    expect(aoaIcon.classList.contains('status-active')).toBe(true);
    expect(detailIcons.every((icon) => icon.classList.contains('status-active'))).toBe(true);
    expect(waterfallIcon.getAttribute('aria-label')).toBe('Wasserfall: Datenstrom aktiv');
    expect(aoaIcon.getAttribute('aria-label')).toBe('Einfallswinkel (AOA): Datenstrom aktiv');
    expect(detailIcons[0].getAttribute('aria-label')).toContain('Datenstrom aktiv');
    expect(element.querySelector('.aoa-panel .aoa-status')).toBeNull();
    expect(element.querySelector('.detail-footer')?.textContent).not.toContain('Datenstrom aktiv');

    waterfall.status.set('disconnected');
    aoa.status.set('error');
    detail.status.set('connecting');
    fixture.detectChanges();
    expect(waterfallIcon.classList.contains('status-inactive')).toBe(true);
    expect(aoaIcon.classList.contains('status-warning')).toBe(true);
    expect(aoaIcon.getAttribute('aria-label')).toContain('Datenstrom gestört');
    expect(detailIcons.every((icon) => icon.classList.contains('status-inactive'))).toBe(true);
    expect(detailIcons[0].getAttribute('aria-label')).toContain('Verbinde');
    fixture.destroy();
  });

  it('shows integrated AoA latency as a metric without the delayed-data notice', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, aoa } = await setup();
    aoa.tiles.set([aoaTile(Date.now() - 3_000)]);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const latencyMetric = element.querySelector('.aoa-panel-metrics');
    expect(latencyMetric?.textContent).toContain('Latenz');
    expect(latencyMetric?.textContent).toContain('3,000 ms');
    expect(element.querySelector('.aoa-notice')).toBeNull();
    fixture.destroy();
  });

  it('labels whole-GHz axis ticks and shows the logarithmic density mapping endpoints', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, waterfall } = await setup();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(Array.from(element.querySelectorAll('.frequency-axis span'), (tick) => tick.textContent?.trim()))
      .toEqual(['8.8 GHz', '9 GHz', '10 GHz', '10.2 GHz']);

    const counts = new Uint16Array(600 * 41);
    counts[15 * 600 + 90] = 2;
    counts[15 * 600 + 100] = 100;
    waterfall.rows.set([{
      receiverId: 'RX-01',
      startTimeMs: Date.now() - 100,
      durationMs: 100,
      inputPulseCount: 102,
      frequencyBinCount: 600,
      amplitudeBinCount: 41,
      minFrequencyKHz: 0,
      maxFrequencyKHz: 60_000_000,
      minPowerTenthDbm: -800,
      maxPowerTenthDbm: -400,
      gap: false,
      counts,
    }]);
    fixture.detectChanges();

    const densityScale = element.querySelector('.density-scale');
    expect(Array.from(densityScale?.querySelectorAll('small') ?? [], (tick) => tick.textContent?.trim()))
      .toEqual(['0', '100']);
    expect(Array.from(densityScale?.children ?? [], (child) => child.className || child.tagName.toLowerCase()))
      .toEqual(['small', 'legend-gradient', 'small']);
    expect(element.querySelector('.density-legend')?.textContent).toContain('logarithmische Farbskala');
    fixture.destroy();
  });

  it('keeps the toolbar display range independent from the waterfall brush filter', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, waterfall, aoa } = await setup();
    const filters = TestBed.inject(PulseDetailFiltersService);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    const from = element.querySelector<HTMLInputElement>('#integrated-frequency-from')!;
    from.value = '9';
    from.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(waterfall.configureFrequencyRange).toHaveBeenLastCalledWith(9, 10.2);
    expect(filters.frequencyFromMHz()).toBe(0);

    const canvas = element.querySelector<HTMLCanvasElement>('.waterfall-canvas')!;
    mockPlotBounds(canvas, 100, 100);
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 20, clientY: 40, button: 0, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('pointerup', { clientX: 70, clientY: 40, button: 0, bubbles: true }));
    fixture.detectChanges();

    expect(filters.frequencyFromMHz()).toBeCloseTo(9_240);
    expect(filters.frequencyToMHz()).toBeCloseTo(9_840);
    expect(filters.frequencyRangesMHz()).toHaveLength(1);
    expect(waterfall.configureFrequencyRange).toHaveBeenCalledTimes(2);
    expect(aoa.configuration().frequencyFromGHz).toBeCloseTo(9.24);
    expect(aoa.configuration().frequencyToGHz).toBeCloseTo(9.84);
    expect(element.querySelector<HTMLInputElement>('#integrated-frequency-from')?.value).toBe('9');

    from.value = '10';
    from.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(filters.frequencyFromMHz()).toBeCloseTo(9_240);
    expect(filters.frequencyToMHz()).toBeCloseTo(9_840);
    expect(aoa.configuration().frequencyFromGHz).toBe(10);
    expect(element.querySelector('.aoa-notice')?.textContent).toContain('außerhalb');
    fixture.destroy();
  });

  it('uses the selected waterfall time window for PRI axis memory', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture } = await setup();
    fixture.detectChanges();
    const priChart = fixture.debugElement.queryAll(By.directive(IntegratedDetailChart))
      .map((debugElement) => debugElement.componentInstance as IntegratedDetailChart)
      .find((chart) => chart.type() === 'pri')!;
    expect(priChart.memoryWindowMs()).toBe(10_000);

    const element = fixture.nativeElement as HTMLElement;
    element.querySelector<HTMLButtonElement>('.settings-button')!.click();
    fixture.detectChanges();
    const timeWindow = element.querySelector<HTMLSelectElement>('.settings-drawer .drawer-field select')!;
    timeWindow.value = '5';
    timeWindow.dispatchEvent(new Event('change'));
    element.querySelector<HTMLButtonElement>('.settings-drawer .apply')!.click();
    fixture.detectChanges();

    expect(priChart.memoryWindowMs()).toBe(5_000);
    fixture.destroy();
  });

  it('accepts pixel-width selections and adds or replaces exact frequency areas', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture } = await setup();
    const filters = TestBed.inject(PulseDetailFiltersService);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const from = element.querySelector<HTMLInputElement>('#integrated-frequency-from')!;
    from.value = '9';
    from.dispatchEvent(new Event('change'));
    fixture.detectChanges();

    const canvas = element.querySelector<HTMLCanvasElement>('.waterfall-canvas')!;
    mockPlotBounds(canvas, 100, 100);
    dragFrequency(canvas, 20, 21);
    fixture.detectChanges();

    expect(filters.frequencyRangesMHz()).toHaveLength(1);
    expect(filters.frequencyFromMHz()).toBeCloseTo(9_240);
    expect(filters.frequencyToMHz()).toBeCloseTo(9_252);

    dragFrequency(canvas, 30, 40, true);
    fixture.detectChanges();
    expect(filters.frequencyRangesMHz()).toHaveLength(2);
    expect(element.querySelectorAll('.selected-frequency-band')).toHaveLength(2);

    dragFrequency(canvas, 20, 30, true);
    fixture.detectChanges();
    expect(filters.frequencyRangesMHz()).toHaveLength(1);
    expect(filters.frequencyFromMHz()).toBeCloseTo(9_240);
    expect(filters.frequencyToMHz()).toBeCloseTo(9_480);

    dragFrequency(canvas, 22, 24);
    fixture.detectChanges();
    expect(filters.frequencyRangesMHz()).toHaveLength(1);
    expect(filters.frequencyFromMHz()).toBeCloseTo(9_264);
    expect(filters.frequencyToMHz()).toBeCloseTo(9_288);
    fixture.destroy();
  });

  it('supports keyboard frequency selection and clearing on the waterfall', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture } = await setup();
    const filters = TestBed.inject(PulseDetailFiltersService);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const canvas = element.querySelector<HTMLCanvasElement>('.waterfall-canvas')!;

    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(filters.frequencyFromMHz()).toBe(9_500);
    expect(filters.frequencyToMHz()).toBe(9_600);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    fixture.detectChanges();
    expect(filters.frequencyFromMHz()).toBe(9_600);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(filters.frequencyFromMHz()).toBe(0);
    expect(filters.frequencyToMHz()).toBe(60_000);
    fixture.destroy();
  });

  it('sends an AOA sector selection to the shared angle filter and waterfall stream', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, waterfall } = await setup();
    const filters = TestBed.inject(PulseDetailFiltersService);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('.live-toolbar .clear-filter')).toBeNull();
    const canvas = element.querySelector<HTMLCanvasElement>('.polar-canvas')!;
    mockPlotBounds(canvas, 200, 200);
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 82, clientY: 2, button: 0, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('pointerup', { clientX: 118, clientY: 2, button: 0, bubbles: true }));
    fixture.detectChanges();

    expect(filters.angleFromDegrees()).toBeGreaterThan(340);
    expect(filters.angleToDegrees()).toBeLessThan(20);
    expect(waterfall.configureAoaSector).toHaveBeenLastCalledWith({
      startDegrees: filters.angleFromDegrees(),
      endDegrees: filters.angleToDegrees(),
    });
    const clearSectorChip = element.querySelector<HTMLButtonElement>('.live-toolbar .clear-filter')!;
    expect(clearSectorChip.textContent).toContain(
      `Sektor ${filters.angleFromDegrees().toFixed(1)}°–${filters.angleToDegrees().toFixed(1)}°`,
    );
    expect(clearSectorChip.textContent).not.toContain('aufheben');
    expect(clearSectorChip.getAttribute('aria-label')).toBe('Sektor aufheben');
    expect(element.querySelector('.aoa-controls')).toBeNull();

    clearSectorChip.click();
    fixture.detectChanges();
    expect(filters.angleFromDegrees()).toBe(0);
    expect(filters.angleToDegrees()).toBe(360);
    expect(waterfall.configureAoaSector).toHaveBeenLastCalledWith(null);
    expect(element.querySelector('.live-toolbar .clear-filter')).toBeNull();
    fixture.destroy();
  });

  it('limits detail views to four and uses one shared detail connection', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, detail } = await setup();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(detail.connect).toHaveBeenCalledTimes(1);
    expect(element.querySelectorAll('.detail-card').length).toBe(2);

    const addButton = element.querySelector<HTMLButtonElement>('.add-button')!;
    addButton.click();
    fixture.detectChanges();
    element.querySelector<HTMLButtonElement>('.add-button')!.click();
    fixture.detectChanges();
    expect(element.querySelectorAll('.detail-card').length).toBe(4);
    expect(element.querySelector('.add-button')).toBeNull();
    expect(detail.connect).toHaveBeenCalledTimes(1);

    const typeSelects = Array.from(element.querySelectorAll<HTMLSelectElement>('.detail-type-picker select'));
    expect(typeSelects).toHaveLength(4);
    const firstTypeSelect = typeSelects[0]!;
    expect(Array.from(firstTypeSelect.options, (option) => option.value)).toContain('width');
    firstTypeSelect.value = 'width';
    firstTypeSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(firstTypeSelect.value).toBe('width');
    expect(firstTypeSelect.getAttribute('aria-label')).toBe('Darstellung auswählen: Pulsdauer über TOA');
    expect(element.querySelector('.detail-card h3')?.textContent?.trim()).toBe('Pulsdauer über TOA');
    const secondTypeSelect = typeSelects[1]!;
    expect(Array.from(secondTypeSelect.options, (option) => option.value)).toContain('width');
    secondTypeSelect.value = 'width';
    secondTypeSelect.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(secondTypeSelect.value).toBe('width');
    expect(element.querySelectorAll('.detail-card').length).toBe(4);

    element.querySelector<HTMLButtonElement>('.remove-button')!.click();
    fixture.detectChanges();
    expect(element.querySelectorAll('.detail-card').length).toBe(3);
    fixture.destroy();
  });

  it('cascades vertical detail filters to later views and exposes them as removable chips', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, detail } = await setup();
    fixture.detectChanges();

    const pulses = [
      { ...detailPulse(1_000_000_000n), powerTenthDbm: -600, frequencyKHz: 9_000_000 },
      { ...detailPulse(1_000_010_000n), powerTenthDbm: -400, frequencyKHz: 9_100_000 },
      { ...detailPulse(1_000_020_000n), powerTenthDbm: -600, frequencyKHz: 9_400_000 },
      { ...detailPulse(1_000_030_000n), powerTenthDbm: -700, frequencyKHz: 9_600_000 },
    ];
    detail.pulses.set(pulses);
    fixture.detectChanges();

    const charts = () => fixture.debugElement.queryAll(By.directive(IntegratedDetailChart))
      .map((debugElement) => debugElement.componentInstance as IntegratedDetailChart);
    charts()[0]!.rangeSelected.emit({ from: -65, to: -55 });
    fixture.detectChanges();
    expect(charts()[0]!.selectedRange()).toEqual({ from: -65, to: -55 });
    expect(charts()[1]!.pulses().map((pulse) => pulse.toaNs)).toEqual([
      1_000_000_000n,
      1_000_020_000n,
    ]);
    expect(charts()[1]!.activeFilters()).toHaveLength(1);

    expect(charts()[1]!.filterEnabled()).toBe(true);
    charts()[1]!.rangeSelected.emit({ from: 19, to: 21 });
    fixture.detectChanges();
    expect(charts()[1]!.selectedRange()).toEqual({ from: 19, to: 21 });

    const element = fixture.nativeElement as HTMLElement;
    element.querySelector<HTMLButtonElement>('.add-button')!.click();
    fixture.detectChanges();
    element.querySelector<HTMLButtonElement>('.add-button')!.click();
    fixture.detectChanges();
    expect(charts()).toHaveLength(4);

    expect(charts()[2]!.pulses().map((pulse) => pulse.toaNs)).toEqual([1_000_020_000n]);
    expect(charts()[2]!.activeFilters()).toHaveLength(2);

    charts()[2]!.rangeSelected.emit({ from: 9_399, to: 9_401 });
    fixture.detectChanges();
    expect(charts()[3]!.pulses().map((pulse) => pulse.toaNs)).toEqual([1_000_020_000n]);
    expect(charts()[3]!.activeFilters()).toHaveLength(3);
    expect(charts()[3]!.filterEnabled()).toBe(false);
    const chips = Array.from(element.querySelectorAll<HTMLElement>('.detail-card-wrap:nth-child(4) .detail-filter-chip'));
    expect(chips).toHaveLength(3);
    expect(chips[0]!.textContent).toContain('Power über TOA');
    expect(chips[0]!.textContent).toContain('dBm');
    expect(chips[1]!.textContent).toContain('ΔTOA');
    expect(chips[1]!.textContent).toContain('µs');
    expect(chips[2]!.textContent).toContain('Frequenz über TOA');
    expect(chips[2]!.textContent).toContain('MHz');
    charts()[3]!.rangeSelected.emit({ from: 0, to: 10 });
    fixture.detectChanges();
    expect(charts()[3]!.activeFilters()).toHaveLength(3);

    chips[0]!.click();
    fixture.detectChanges();
    expect(charts()[1]!.activeFilters()).toHaveLength(0);
    expect(charts()[2]!.activeFilters()).toHaveLength(1);
    expect(charts()[3]!.activeFilters()).toHaveLength(2);
    expect(element.querySelectorAll('.detail-card-wrap:nth-child(4) .detail-filter-chip')).toHaveLength(2);
    fixture.destroy();
  });

  it('applies pulse-width detail filters and chips in nanoseconds', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, detail } = await setup();
    detail.pulses.set([
      { ...detailPulse(1_000_000_000n), pulseWidthNs: 500 },
      { ...detailPulse(1_000_010_000n), pulseWidthNs: 700 },
    ]);
    fixture.detectChanges();

    const charts = fixture.debugElement.queryAll(By.directive(IntegratedDetailChart))
      .map((debugElement) => debugElement.componentInstance as IntegratedDetailChart);
    charts[0]!.typeChanged.emit('width');
    fixture.detectChanges();
    charts[0]!.rangeSelected.emit({ from: 490, to: 510 });
    fixture.detectChanges();

    expect(charts[1]!.pulses().map((pulse) => pulse.pulseWidthNs)).toEqual([500]);
    expect(charts[1]!.activeFilters()[0]!.label).toContain('490.0–510.0 ns');
    fixture.destroy();
  });

  it('updates detail chart time without receiving another pulse batch', async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, detail } = await setup();
    fixture.detectChanges();
    const chart = fixture.debugElement.query(By.directive(IntegratedDetailChart))
      .componentInstance as IntegratedDetailChart;

    detail.currentToaNs.mockReturnValue(1_000_000_000n);
    await vi.advanceTimersByTimeAsync(33);
    fixture.detectChanges();

    expect(detail.pulses()).toEqual([]);
    expect(chart.currentToaNs()).toBe(1_000_000_000n);
    fixture.destroy();
  });

  it('pauses and resumes the waterfall, AOA and detail views together', async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, detail } = await setup();
    fixture.detectChanges();

    const dashboard = fixture.debugElement.query(By.directive(LiveDashboardPage))
      .componentInstance as LiveDashboardPage;
    const aoaDisplay = fixture.debugElement.query(By.directive(AoaDisplay))
      .componentInstance as AoaDisplay;
    const detailWorkspace = fixture.debugElement.query(By.directive(IntegratedDetailWorkspace))
      .componentInstance as IntegratedDetailWorkspace;
    const detailChart = fixture.debugElement.query(By.directive(IntegratedDetailChart))
      .componentInstance as IntegratedDetailChart;
    const pauseButton = (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('.live-pause-button')!;

    const firstPulse = detailPulse(950_000_000n);
    const nextPulse = detailPulse(1_050_000_000n);
    detail.currentToaNs.mockReturnValue(1_000_000_000n);
    detail.pulses.set([firstPulse]);
    fixture.detectChanges();
    pauseButton.click();
    fixture.detectChanges();

    expect(pauseButton.getAttribute('aria-pressed')).toBe('true');
    expect(dashboard.paused()).toBe(true);
    expect(aoaDisplay.isPaused()).toBe(true);
    expect(detailWorkspace.isPaused()).toBe(true);
    expect(detailChart.currentToaNs()).toBe(1_000_000_000n);

    detail.currentToaNs.mockReturnValue(1_100_000_000n);
    detail.pulses.set([firstPulse, nextPulse]);
    await vi.advanceTimersByTimeAsync(100);
    fixture.detectChanges();
    expect(detailChart.currentToaNs()).toBe(1_000_000_000n);
    expect(detailChart.pulses()).toEqual([firstPulse]);
    expect(detail.update).toHaveBeenLastCalledWith(expect.objectContaining({ paused: true }));

    pauseButton.click();
    fixture.detectChanges();
    expect(pauseButton.getAttribute('aria-pressed')).toBe('false');
    expect(dashboard.paused()).toBe(false);
    expect(aoaDisplay.isPaused()).toBe(false);
    expect(detailWorkspace.isPaused()).toBe(false);
    expect(detailChart.currentToaNs()).toBe(1_100_000_000n);
    expect(detailChart.pulses()).toEqual([firstPulse, nextPulse]);
    await vi.advanceTimersByTimeAsync(100);
    expect(detail.update).toHaveBeenLastCalledWith(expect.objectContaining({ paused: false }));
    fixture.destroy();
  });

  it('moves waterfall rows with time and clears them after the selected window expires', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const fillRect = vi.fn();
    const context = new Proxy({ fillRect }, {
      get(target, property) {
        return property in target ? target[property as keyof typeof target] : vi.fn();
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { fixture, waterfall } = await setup();
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const canvas = element.querySelector<HTMLCanvasElement>('.waterfall-canvas')!;
    mockPlotBounds(canvas, 100, 100);
    vi.spyOn(canvas, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);

    waterfall.rows.set([waterfallRow(Date.now() - 500)]);
    fixture.detectChanges();
    flushAnimationFrames(frames);
    expect(rowPaintY(fillRect.mock.calls)).toBe(4);
    expect(element.querySelector('.empty-plot')).toBeNull();

    await vi.advanceTimersByTimeAsync(1_000);
    fixture.detectChanges();
    flushAnimationFrames(frames);
    expect(rowPaintY(fillRect.mock.calls)).toBe(14);
    expect(element.querySelector('.panel-metrics .metric:nth-child(2) strong')?.textContent).toContain('1,500 ms');

    await vi.advanceTimersByTimeAsync(8_601);
    fixture.detectChanges();
    flushAnimationFrames(frames);
    expect(element.querySelector('.empty-plot')?.textContent).toContain('Keine aktuellen Daten');
    expect(element.querySelector('.panel-metrics .metric:nth-child(2) strong')?.textContent?.trim()).toBe('—');
    await vi.advanceTimersByTimeAsync(1_000);
    fixture.detectChanges();
    expect(element.querySelector('.panel-metrics .metric:nth-child(2) strong')?.textContent?.trim()).toBe('—');
    fillRect.mockClear();
    await vi.advanceTimersByTimeAsync(100);
    fixture.detectChanges();
    flushAnimationFrames(frames);
    expect(rowPaintY(fillRect.mock.calls)).toBeNull();
    fixture.destroy();
  });
});

async function setup() {
  const selectedReceiver = signal('RX-01');
  const timeWindowSeconds = signal(10);
  const aoaSector = signal<AoaSector | null>(null);
  const waterfall = {
    status: signal<'connecting' | 'connected' | 'disconnected' | 'error'>('connected'),
    rows: signal<WaterfallRow[]>([]),
    receivers: signal(['RX-01', 'RX-02']),
    defaultReceiverId: signal('RX-01'),
    selectedReceiver,
    timeWindowSeconds,
    frequencyFromGHz: signal(0),
    frequencyToGHz: signal(60),
    aoaSector,
    udpStatus: signal<'UP' | 'DOWN' | 'UNKNOWN'>('UP'),
    kafkaStatus: signal<'UP' | 'DOWN' | 'UNKNOWN'>('UP'),
    pipelineMetrics: signal({ receivedDatagrams: 1, rejectedDatagrams: 0, decodedPdws: 1, publishedBatches: 1, consumedBatches: 1 }),
    connect: vi.fn(),
    disconnect: vi.fn(),
    configure: vi.fn((receiverId: string, seconds: number) => {
      selectedReceiver.set(receiverId);
      timeWindowSeconds.set(seconds);
    }),
    configureFrequencyRange: vi.fn(),
    configureAoaSector: vi.fn((sector: AoaSector | null) => aoaSector.set(sector)),
    clearRows: vi.fn(),
  };
  const aoaConfiguration = signal({
    receiverIds: ['RX-01'],
    timeWindowSeconds: 10,
    frequencyFromGHz: 0,
    frequencyToGHz: 60,
    amplitudeThresholdDbm: -65,
    minAmplitudeDbm: -80,
    maxAmplitudeDbm: -30,
    radiusMode: 'amplitude' as const,
  });
  const aoa = {
    status: signal<'connecting' | 'connected' | 'disconnected' | 'error'>('connected'),
    tiles: signal<AoaTile[]>([]),
    receivers: signal(['RX-01', 'RX-02']),
    defaultReceiverId: signal('RX-01'),
    configuration: aoaConfiguration,
    connect: vi.fn(),
    disconnect: vi.fn(),
    configure: vi.fn((configuration) => aoaConfiguration.set(configuration)),
  };
  const detail = {
    status: signal<'connecting' | 'connected' | 'disconnected' | 'error'>('connected'),
    pulses: signal<DetailPulse[]>([]),
    revision: signal(0),
    statistics: signal(null),
    loadStatus: signal(null),
    receivers: signal(['RX-01']),
    currentToaNs: vi.fn((): bigint | null => null),
    connect: vi.fn(),
    update: vi.fn(),
    disconnect: vi.fn(),
  };
  await TestBed.configureTestingModule({
    imports: [IntegratedLivePage],
    providers: [
      { provide: WaterfallStreamService, useValue: waterfall },
      { provide: AoaStreamService, useValue: aoa },
      { provide: PulseDetailStreamService, useValue: detail },
      provideRouter([]),
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(IntegratedLivePage);
  return { fixture, waterfall, aoa, detail };
}

function mockPlotBounds(canvas: HTMLCanvasElement, width: number, height: number): void {
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height,
    toJSON: () => ({}),
  } as DOMRect);
  Object.defineProperty(canvas, 'setPointerCapture', { value: vi.fn(), configurable: true });
}

function dragFrequency(canvas: HTMLCanvasElement, startX: number, endX: number, additive = false): void {
  canvas.dispatchEvent(new MouseEvent('pointerdown', {
    clientX: startX,
    clientY: 40,
    button: 0,
    ctrlKey: additive,
    bubbles: true,
  }));
  canvas.dispatchEvent(new MouseEvent('pointerup', {
    clientX: endX,
    clientY: 40,
    button: 0,
    ctrlKey: additive,
    bubbles: true,
  }));
}

function detailPulse(toaNs: bigint): DetailPulse {
  return {
    receiverId: 'RX-01',
    toaNs,
    frequencyKHz: 9_400_000,
    pulseWidthNs: 500,
    powerTenthDbm: -500,
    aoaHundredthDegree: 12_000,
    emitterRef: 1,
  };
}

function aoaTile(startTimeMs: number): AoaTile {
  return {
    receiverId: 'RX-01',
    startTimeMs,
    durationMs: 100,
    inputPulseCount: 1,
    pulseCount: 1,
    angleBinCount: 360,
    radialBinCount: 1,
    radiusMode: 'amplitude',
    radialMinValue: -80,
    radialMaxValue: -30,
    minFrequencyKHz: 9_000_000,
    maxFrequencyKHz: 10_000_000,
    gap: false,
    counts: new Uint16Array(360),
    samples: [],
  };
}

function waterfallRow(startTimeMs: number): WaterfallRow {
  const counts = new Uint16Array(600 * 41);
  counts[15 * 600 + 94] = 1;
  return {
    receiverId: 'RX-01',
    startTimeMs,
    durationMs: 100,
    inputPulseCount: 1,
    frequencyBinCount: 600,
    amplitudeBinCount: 41,
    minFrequencyKHz: 0,
    maxFrequencyKHz: 60_000_000,
    minPowerTenthDbm: -800,
    maxPowerTenthDbm: -400,
    gap: false,
    counts,
  };
}

function flushAnimationFrames(frames: FrameRequestCallback[]): void {
  while (frames.length > 0) frames.shift()!(0);
}

function rowPaintY(calls: unknown[][]): number | null {
  const paint = [...calls].reverse().find(([x, , width, height]) =>
    Number(x) > 40 && Number(x) < 55
      && Number(width) > 0 && Number(width) < 100 && Number(height) > 0 && Number(height) < 100);
  return paint ? Number(paint[1]) : null;
}
