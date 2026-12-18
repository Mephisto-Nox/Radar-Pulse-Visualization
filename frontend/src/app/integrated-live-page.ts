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
  protected readonly selectedFrequencyBand = computed<WaterfallFrequencyBand | null>(() => {
    const from = this.filters.frequencyFromMHz() / 1_000;
    const to = this.filters.frequencyToMHz() / 1_000;
    return from <= MIN_FREQUENCY_GHZ && to >= MAX_FREQUENCY_GHZ ? null : { fromGHz: from, toGHz: to };
  });
  protected readonly aoaFrequencyRange = computed(() => {
    const selection = this.selectedFrequencyBand();
    const fromGHz = Math.max(this.frequencyFromGHz(), selection?.fromGHz ?? MIN_FREQUENCY_GHZ);
    const toGHz = Math.min(this.frequencyToGHz(), selection?.toGHz ?? MAX_FREQUENCY_GHZ);
    return toGHz > fromGHz
      ? { fromGHz, toGHz, available: true }
      : { fromGHz: this.frequencyFromGHz(), toGHz: this.frequencyToGHz(), available: false };
  });
  protected readonly selectedSector = computed<AoaSector | null>(() => {
    const fromDegrees = this.filters.angleFromDegrees();
    const toDegrees = this.filters.angleToDegrees();
    return fromDegrees === 0 && toDegrees === 360 ? null : { startDegrees: fromDegrees, endDegrees: toDegrees };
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

  protected setFrequencySelection(band: WaterfallFrequencyBand | null): void {
    if (!band) {
      this.filters.setFrequencyRange(0, 60_000);
      return;
    }
    if (!Number.isFinite(band.fromGHz) || !Number.isFinite(band.toGHz)
      || band.fromGHz < MIN_FREQUENCY_GHZ || band.toGHz > MAX_FREQUENCY_GHZ
      || band.toGHz <= band.fromGHz) return;
    this.filters.setFrequencyRange(band.fromGHz * 1_000, band.toGHz * 1_000);
  }

  protected setSector(sector: AoaSector | null): void {
    this.stream.configureAoaSector(sector);
    this.filters.setAngleRange(sector?.startDegrees ?? 0, sector?.endDegrees ?? 360);
  }

  protected clearFrequencySelection(): void {
    this.setFrequencySelection(null);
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
