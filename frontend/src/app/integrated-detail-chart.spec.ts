import { TestBed } from '@angular/core/testing';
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
