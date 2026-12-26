import { Component, ElementRef, HostListener, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AoaDisplay } from './aoa-display';
import { AoaRadiusMode, AoaSector } from './aoa-types';
import { IntegratedDetailWorkspace } from './integrated-detail-workspace';
import { LanguageService } from './language.service';
import { LiveDashboardPage, WaterfallFrequencyBand } from './live-dashboard-page';
import { PulseDetailFiltersService } from './pulse-detail-filters.service';
import { WaterfallStreamService } from './waterfall-stream.service';

const MIN_FREQUENCY_GHZ = 0;
const MAX_FREQUENCY_GHZ = 60;
const MIN_FREQUENCY_WIDTH_GHZ = 0.1;

@Component({
  selector: 'app-integrated-live-page',
  imports: [AoaDisplay, IntegratedDetailWorkspace, LiveDashboardPage, RouterLink],
  templateUrl: './integrated-live-page.html',
  styleUrl: './integrated-live-page.scss',
})
export class IntegratedLivePage implements OnInit, OnDestroy {
  protected readonly i18n = inject(LanguageService);
  protected readonly stream = inject(WaterfallStreamService);
  protected readonly filters = inject(PulseDetailFiltersService);
  protected readonly receiverId = this.stream.selectedReceiver;
  protected readonly isPaused = signal(false);
  protected readonly frequencyFromGHz = signal(8.8);
  protected readonly frequencyToGHz = signal(10.2);
  protected readonly amplitudeThresholdDbm = signal(-65);
  protected readonly timeWindowSeconds = signal(10);
  protected readonly radiusMode = signal<AoaRadiusMode>('amplitude');
  protected readonly settingsOpen = signal(false);
  protected readonly draftTimeWindowSeconds = signal(10);
  protected readonly draftRadiusMode = signal<AoaRadiusMode>('amplitude');
  protected readonly settingsDrawer = viewChild<ElementRef<HTMLElement>>('settingsDrawer');
  protected readonly settingsButton = viewChild<ElementRef<HTMLButtonElement>>('settingsButton');
  protected readonly settingsCloseButton = viewChild<ElementRef<HTMLButtonElement>>('settingsCloseButton');
  protected readonly selectedFrequencyBands = computed<WaterfallFrequencyBand[]>(() => {
    const ranges = this.filters.frequencyRangesMHz();
    return ranges.length === 1 && ranges[0].fromMHz <= 0 && ranges[0].toMHz >= 60_000
      ? []
      : ranges.map((range) => ({ fromGHz: range.fromMHz / 1_000, toGHz: range.toMHz / 1_000 }));
  });
  protected readonly frequencyFilterLabel = computed(() => {
    const bands = this.selectedFrequencyBands();
    if (bands.length === 1) {
      return this.i18n.t('integratedFrequencyFilterLabel', {
        from: bands[0].fromGHz.toFixed(3),
        to: bands[0].toGHz.toFixed(3),
      });
    }
    const ranges = bands.map((band) => `${band.fromGHz.toFixed(3)}–${band.toGHz.toFixed(3)} GHz`).join(', ');
    return bands.length > 1 ? this.i18n.t('integratedFrequencyFiltersLabel', { ranges }) : '';
  });
  protected readonly aoaFrequencyRange = computed(() => {
    const selection = this.selectedFrequencyBands();
    const fromGHz = Math.max(this.frequencyFromGHz(), selection[0]?.fromGHz ?? MIN_FREQUENCY_GHZ);
    const toGHz = Math.min(this.frequencyToGHz(), selection.at(-1)?.toGHz ?? MAX_FREQUENCY_GHZ);
    return toGHz > fromGHz
      ? { fromGHz, toGHz, available: true }
      : { fromGHz: this.frequencyFromGHz(), toGHz: this.frequencyToGHz(), available: false };
  });
  protected readonly selectedSector = computed<AoaSector | null>(() => {
    const fromDegrees = this.filters.angleFromDegrees();
    const toDegrees = this.filters.angleToDegrees();
    return fromDegrees === 0 && toDegrees === 360 ? null : { startDegrees: fromDegrees, endDegrees: toDegrees };
  });
  protected readonly sectorFilterLabel = computed(() => {
    const sector = this.selectedSector();
    return sector
      ? this.i18n.t('integratedSectorFilterLabel', {
        from: sector.startDegrees.toFixed(1),
        to: sector.endDegrees.toFixed(1),
      })
      : '';
  });
  protected readonly statusText = computed(() => {
    switch (this.stream.status()) {
      case 'connected': return this.i18n.t('connected');
      case 'connecting': return this.i18n.t('connecting');
      case 'error': return this.i18n.t('streamError');
      default: return this.i18n.t('disconnected');
    }
  });

  ngOnInit(): void {
    this.stream.configure(this.stream.selectedReceiver(), this.timeWindowSeconds());
    this.stream.configureFrequencyRange(this.frequencyFromGHz(), this.frequencyToGHz());
    this.filters.setPowerRange(this.amplitudeThresholdDbm(), 3_276.7);
  }

  ngOnDestroy(): void {
    window.clearTimeout(this.focusTimer);
  }

  private focusTimer?: number;

  protected setReceiver(receiverId: string): void {
    if (!this.stream.receivers().includes(receiverId)) return;
    this.stream.configure(receiverId, this.timeWindowSeconds());
  }

  protected togglePause(): void {
    this.isPaused.update((paused) => !paused);
  }

  protected setFrequencyFrom(value: string): void {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    const fromGHz = Math.max(MIN_FREQUENCY_GHZ, Math.min(parsed, this.frequencyToGHz() - MIN_FREQUENCY_WIDTH_GHZ));
    this.frequencyFromGHz.set(fromGHz);
    this.stream.configureFrequencyRange(fromGHz, this.frequencyToGHz());
  }

  protected setFrequencyTo(value: string): void {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    const toGHz = Math.min(MAX_FREQUENCY_GHZ, Math.max(parsed, this.frequencyFromGHz() + MIN_FREQUENCY_WIDTH_GHZ));
    this.frequencyToGHz.set(toGHz);
    this.stream.configureFrequencyRange(this.frequencyFromGHz(), toGHz);
  }

  protected setAmplitude(value: string): void {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return;
    const threshold = Math.max(-80, Math.min(-40, parsed));
    this.amplitudeThresholdDbm.set(threshold);
    this.filters.setPowerRange(threshold, 3_276.7);
  }

  protected setFrequencySelection(bands: WaterfallFrequencyBand[]): void {
    if (bands.length === 0) {
      this.filters.setFrequencyRange(0, 60_000);
      return;
    }
    if (bands.some((band) => !Number.isFinite(band.fromGHz) || !Number.isFinite(band.toGHz)
      || band.fromGHz < MIN_FREQUENCY_GHZ || band.toGHz > MAX_FREQUENCY_GHZ
      || band.toGHz <= band.fromGHz)) return;
    this.filters.setFrequencyRanges(bands.map((band) => ({
      fromMHz: band.fromGHz * 1_000,
      toMHz: band.toGHz * 1_000,
    })));
  }

  protected setSector(sector: AoaSector | null): void {
    this.stream.configureAoaSector(sector);
    this.filters.setAngleRange(sector?.startDegrees ?? 0, sector?.endDegrees ?? 360);
  }

  protected clearFrequencySelection(): void {
    this.setFrequencySelection([]);
  }

  protected clearSectorSelection(): void {
    this.setSector(null);
  }

  protected openSettings(): void {
    this.draftTimeWindowSeconds.set(this.timeWindowSeconds());
    this.draftRadiusMode.set(this.radiusMode());
    this.settingsOpen.set(true);
    window.clearTimeout(this.focusTimer);
    this.focusTimer = window.setTimeout(() => this.settingsCloseButton()?.nativeElement.focus());
  }

  protected closeSettings(): void {
    this.settingsOpen.set(false);
    window.clearTimeout(this.focusTimer);
    this.focusTimer = window.setTimeout(() => this.settingsButton()?.nativeElement.focus());
  }

  protected cancelSettings(): void {
    this.closeSettings();
  }

  protected applySettings(): void {
    const seconds = this.draftTimeWindowSeconds();
    if (seconds === 5 || seconds === 10 || seconds === 30) {
      this.timeWindowSeconds.set(seconds);
      this.stream.configure(this.receiverId(), seconds);
    }
    this.radiusMode.set(this.draftRadiusMode());
    this.closeSettings();
  }

  protected setDraftTimeWindow(value: string): void {
    const seconds = Number(value);
    if (seconds === 5 || seconds === 10 || seconds === 30) this.draftTimeWindowSeconds.set(seconds);
  }

  protected setDraftRadiusMode(value: string): void {
    if (value === 'amplitude' || value === 'frequency' || value === 'age') this.draftRadiusMode.set(value);
  }

  @HostListener('document:keydown', ['$event'])
  protected handleDialogKeyboard(event: KeyboardEvent): void {
    if (!this.settingsOpen()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      this.closeSettings();
      return;
    }
    if (event.key !== 'Tab') return;
    const dialog = this.settingsDrawer()?.nativeElement;
    if (!dialog) return;
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button, select, input'))
      .filter((element) => !element.hasAttribute('disabled'));
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (!dialog.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
}
