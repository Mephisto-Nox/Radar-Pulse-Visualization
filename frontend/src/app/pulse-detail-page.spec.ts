import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PulseDetailPage } from './pulse-detail-page';
import { PulseDetailStreamService } from './pulse-detail-stream.service';
import { WaterfallStreamService } from './waterfall-stream.service';

describe('PulseDetailPage component', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('renders selection, validates frequency input and pauses/resumes the TOA view', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    const detail = {
      status: signal('connected'), pulses: signal([]), revision: signal(0), statistics: signal(null), loadStatus: signal(null),
      receivers: signal(['RX-01']), currentToaNs: () => null, connect: vi.fn(), update: vi.fn(), disconnect: vi.fn(),
    };
    const waterfall = {
      selectedReceiver: signal('RX-01'), timeWindowSeconds: signal(10), configure: vi.fn(),
      connect: vi.fn(), disconnect: vi.fn(),
    };
    await TestBed.configureTestingModule({
      imports: [PulseDetailPage],
      providers: [
        { provide: PulseDetailStreamService, useValue: detail },
        { provide: WaterfallStreamService, useValue: waterfall },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(PulseDetailPage);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')?.textContent).toContain('Detailansicht');
    expect(detail.connect).toHaveBeenCalledWith(expect.objectContaining({ windowMs: 250, receiverId: 'RX-01' }), false);

    element.querySelectorAll<HTMLButtonElement>('.mode button')[1].click();
    fixture.detectChanges();
    expect(element.querySelector('input[type="number"]')).toBeTruthy();
    const until = element.querySelectorAll<HTMLInputElement>('input[type="number"]')[1];
    until.value = '9300';
    until.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('groesser');

    element.querySelector<HTMLButtonElement>('.pause')!.click();
    fixture.detectChanges();
    expect(element.querySelector('.pause')?.textContent).toContain('Live fortsetzen');
    expect(detail.update).toHaveBeenLastCalledWith(expect.objectContaining({ paused: true }));
    element.querySelector<HTMLButtonElement>('.pause')!.click();
    fixture.detectChanges();
    expect(detail.update).toHaveBeenLastCalledWith(expect.objectContaining({ paused: false }));
    fixture.destroy();
  });
});
