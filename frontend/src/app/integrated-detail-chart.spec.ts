import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IntegratedDetailChart } from './integrated-detail-chart';
import { LanguageService } from './language.service';
import { DetailPulse } from './pulse-detail-stream.service';

describe('IntegratedDetailChart', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('moves unchanged pulse points across a rolling time window as TOA advances', async () => {
    const animationFrames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const arc = vi.fn();
    const context = {
      setTransform: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
      arc,
      fill: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D);
    await TestBed.configureTestingModule({
      imports: [IntegratedDetailChart],
      providers: [{ provide: LanguageService, useValue: { t: (key: string) => key } }],
    }).compileComponents();

    const fixture = TestBed.createComponent(IntegratedDetailChart);
    fixture.componentRef.setInput('type', 'power');
    fixture.componentRef.setInput('pulses', [pulse(900_000_000n), pulse(950_000_000n)]);
    fixture.componentRef.setInput('currentToaNs', 1_000_000_000n);
    fixture.detectChanges();

    const canvas = fixture.nativeElement.querySelector('canvas') as HTMLCanvasElement;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100,
      toJSON: () => ({}),
    } as DOMRect);
    flushAnimationFrames(animationFrames);
    const firstPositions = arc.mock.calls.map(([x]) => Number(x));

    fixture.componentRef.setInput('currentToaNs', 1_100_000_000n);
    fixture.detectChanges();
    flushAnimationFrames(animationFrames);
    const nextPositions = arc.mock.calls.slice(firstPositions.length).map(([x]) => Number(x));

    expect(firstPositions).toHaveLength(2);
    expect(nextPositions).toHaveLength(2);
    expect(nextPositions[0]).toBeCloseTo(firstPositions[0] - 62.4);
    expect(nextPositions[1]).toBeCloseTo(firstPositions[1] - 62.4);
    fixture.destroy();
  });

  it('keeps PRI axis peaks for the configured memory window and then eases back', async () => {
    const animationFrames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const fillText = vi.fn();
    const context = {
      setTransform: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillText,
      arc: vi.fn(),
      fill: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D);
    await TestBed.configureTestingModule({
      imports: [IntegratedDetailChart],
      providers: [{ provide: LanguageService, useValue: { t: (key: string) => key } }],
    }).compileComponents();

    const fixture = TestBed.createComponent(IntegratedDetailChart);
    fixture.componentRef.setInput('type', 'pri');
    fixture.componentRef.setInput('memoryWindowMs', 1_000);
    fixture.componentRef.setInput('pulses', pulsesAt([0n, 10_000n, 21_000n, 30_000n]));
    fixture.componentRef.setInput('currentToaNs', 30_000n);
    fixture.detectChanges();

    const canvas = fixture.nativeElement.querySelector('canvas') as HTMLCanvasElement;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100,
      toJSON: () => ({}),
    } as DOMRect);
    flushAnimationFrames(animationFrames);
    const initialMax = readAxisMax(fillText);

    const spikePulses = pulsesAt([
      0n, 10_000n, 21_000n, 121_000n, 131_000n, 141_000n,
      499_970_000n, 499_980_000n, 499_990_000n, 500_000_000n,
    ]);
    setChartData(fixture, animationFrames, spikePulses, 500_000_000n);
    const rememberedMax = readAxisMax(fillText);
    expect(rememberedMax).toBeGreaterThan(initialMax * 5);

    setChartData(fixture, animationFrames, pulsesAt([
      1_249_970_000n, 1_249_980_000n, 1_249_990_000n, 1_250_000_000n,
    ]), 1_250_000_000n);
    const firstDecayMax = readAxisMax(fillText);
    expect(firstDecayMax).toBeLessThan(rememberedMax);
    expect(firstDecayMax).toBeGreaterThan(initialMax);

    setChartData(fixture, animationFrames, pulsesAt([
      1_499_970_000n, 1_499_980_000n, 1_499_990_000n, 1_500_000_000n,
    ]), 1_500_000_000n);
    const nextDecayMax = readAxisMax(fillText);
    expect(nextDecayMax).toBeLessThan(firstDecayMax);
    expect(nextDecayMax).toBeGreaterThan(initialMax);
    fixture.destroy();
  });

  it('labels pulse-width axis values in nanoseconds', async () => {
    const animationFrames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const fillText = vi.fn();
    const context = {
      setTransform: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillText,
      arc: vi.fn(),
      fill: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D);
    await TestBed.configureTestingModule({
      imports: [IntegratedDetailChart],
      providers: [{ provide: LanguageService, useValue: { t: (key: string) => key } }],
    }).compileComponents();

    const fixture = TestBed.createComponent(IntegratedDetailChart);
    fixture.componentRef.setInput('type', 'width');
    fixture.componentRef.setInput('pulses', [pulse(900_000_000n), pulse(950_000_000n)]);
    fixture.componentRef.setInput('currentToaNs', 1_000_000_000n);
    fixture.detectChanges();

    const canvas = fixture.nativeElement.querySelector('canvas') as HTMLCanvasElement;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100,
      toJSON: () => ({}),
    } as DOMRect);
    flushAnimationFrames(animationFrames);

    expect(fillText.mock.calls.some(([label]) => String(label).includes('500 ns'))).toBe(true);
    expect(fillText.mock.calls.some(([label]) => String(label).includes('µs'))).toBe(false);
    fixture.destroy();
  });

  it('emits the value range selected by a vertical drag', async () => {
    const animationFrames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      animationFrames.push(callback);
      return animationFrames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const fillRect = vi.fn();
    const context = {
      setTransform: vi.fn(),
      fillRect,
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fillText: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D);
    await TestBed.configureTestingModule({
      imports: [IntegratedDetailChart],
      providers: [{ provide: LanguageService, useValue: { t: (key: string) => key } }],
    }).compileComponents();

    const fixture = TestBed.createComponent(IntegratedDetailChart);
    const chart = fixture.componentInstance;
    const selectedRanges: Array<{ from: number; to: number }> = [];
    chart.rangeSelected.subscribe((range) => selectedRanges.push(range));
    fixture.componentRef.setInput('type', 'frequency');
    fixture.componentRef.setInput('filterEnabled', true);
    fixture.componentRef.setInput('pulses', [pulse(900_000_000n), pulse(950_000_000n)]);
    fixture.componentRef.setInput('currentToaNs', 1_000_000_000n);
    fixture.detectChanges();

    const canvas = fixture.nativeElement.querySelector('canvas') as HTMLCanvasElement;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100,
      toJSON: () => ({}),
    } as DOMRect);
    Object.defineProperty(canvas, 'setPointerCapture', { value: vi.fn(), configurable: true });
    flushAnimationFrames(animationFrames);

    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientY: 20, button: 0, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('pointermove', { clientY: 70, bubbles: true }));
    canvas.dispatchEvent(new MouseEvent('pointerup', { clientY: 70, bubbles: true }));
    fixture.detectChanges();

    expect(selectedRanges).toHaveLength(1);
    expect(selectedRanges[0]!.from).toBeGreaterThan(9_399);
    expect(selectedRanges[0]!.to).toBeLessThan(9_401);
    expect(selectedRanges[0]!.from).toBeLessThan(selectedRanges[0]!.to);

    fixture.componentRef.setInput('selectedRange', selectedRanges[0]);
    fixture.detectChanges();
    flushAnimationFrames(animationFrames);
    expect(fillRect.mock.calls.some(([, y, width, height]) =>
      Number(y) > 0 && width === 156 && Number(height) > 0)).toBe(true);
    fixture.destroy();
  });
});

function pulse(toaNs: bigint): DetailPulse {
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

function flushAnimationFrames(frames: FrameRequestCallback[]): void {
  while (frames.length > 0) frames.shift()!(0);
}

function pulsesAt(times: bigint[]): DetailPulse[] {
  return times.map((toaNs) => pulse(toaNs));
}

function setChartData(
  fixture: ComponentFixture<IntegratedDetailChart>,
  animationFrames: FrameRequestCallback[],
  pulses: DetailPulse[],
  currentToaNs: bigint,
): void {
  fixture.componentRef.setInput('pulses', pulses);
  fixture.componentRef.setInput('currentToaNs', currentToaNs);
  fixture.detectChanges();
  flushAnimationFrames(animationFrames);
}

function readAxisMax(fillText: ReturnType<typeof vi.fn>): number {
  const labels = fillText.mock.calls.slice(-4).map(([label]) => Number(label));
  return labels[0];
}
