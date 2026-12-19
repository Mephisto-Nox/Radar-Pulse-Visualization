import { Component, OnDestroy, OnInit, computed, effect, inject, input, signal, untracked } from '@angular/core';
import {
  INTEGRATED_DETAIL_WINDOW_MS,
  IntegratedDetailChart,
  INTEGRATED_DETAIL_CHARTS,
  IntegratedDetailChartType,
} from './integrated-detail-chart';
import { LanguageService } from './language.service';
import { PulseDetailFiltersService } from './pulse-detail-filters.service';
import { DetailPulse, DetailSubscription, PulseDetailStreamService } from './pulse-detail-stream.service';

interface DetailPanel {
  id: number;
  type: IntegratedDetailChartType;
}

@Component({
  selector: 'app-integrated-detail-workspace',
  imports: [IntegratedDetailChart],
  templateUrl: './integrated-detail-workspace.html',
  styleUrl: './integrated-detail-workspace.scss',
})
export class IntegratedDetailWorkspace implements OnInit, OnDestroy {
  protected readonly detail = inject(PulseDetailStreamService);
  protected readonly filters = inject(PulseDetailFiltersService);
  protected readonly i18n = inject(LanguageService);
  readonly receiverId = input('RX-01');
  readonly isPaused = input(false);
  readonly waterfallWindowSeconds = input(10);
  protected readonly panels = signal<DetailPanel[]>([
    { id: 1, type: 'power' },
    { id: 2, type: 'pri' },
  ]);
  protected readonly chartNowNs = signal<bigint | null>(null);
  private readonly pausedPulses = signal<DetailPulse[] | null>(null);
  protected readonly displayPulses = computed(() => this.pausedPulses() ?? this.detail.pulses());
  protected readonly availableCharts = computed(() => {
    const active = new Set(this.panels().map((panel) => panel.type));
    return INTEGRATED_DETAIL_CHARTS.filter((chart) => !active.has(chart.type));
  });
  private nextPanelId = 3;
  private initialized = false;
  private chartClockTimer?: number;
  private filterUpdateTimer?: number;
  private readonly pauseEffect = effect(() => {
    if (this.isPaused()) {
      this.pausedPulses.set(untracked(() => this.detail.pulses()));
      this.chartNowNs.set(untracked(() => this.detail.currentToaNs()));
    } else {
      this.pausedPulses.set(null);
      this.chartNowNs.set(this.detail.currentToaNs());
    }
  });
  private readonly syncFilters = effect(() => {
    this.receiverId();
    this.isPaused();
    this.filters.frequencyFromMHz();
    this.filters.frequencyToMHz();
    this.filters.frequencyRangesMHz();
    this.filters.angleFromDegrees();
    this.filters.angleToDegrees();
    this.filters.pulseWidthFromUs();
    this.filters.pulseWidthToUs();
    this.filters.powerFromDbm();
    this.filters.powerToDbm();
    if (this.initialized) untracked(() => this.scheduleFilterUpdate());
  });

  ngOnInit(): void {
    const mock = new URLSearchParams(window.location.search).get('mock') === '1';
    this.detail.connect(this.subscription(), mock);
    this.chartNowNs.set(this.detail.currentToaNs());
    this.chartClockTimer = window.setInterval(() => {
      if (!this.isPaused()) this.chartNowNs.set(this.detail.currentToaNs());
    }, 33);
    this.initialized = true;
  }

  ngOnDestroy(): void {
    window.clearInterval(this.chartClockTimer);
    window.clearTimeout(this.filterUpdateTimer);
    this.detail.disconnect();
  }

  protected addPanel(): void {
    const next = this.availableCharts()[0];
    if (!next || this.panels().length >= 4) return;
    this.panels.update((panels) => [...panels, { id: this.nextPanelId++, type: next.type }]);
  }

  protected availableTypesFor(panelId: number): IntegratedDetailChartType[] {
    const selectedElsewhere = new Set(this.panels()
      .filter((panel) => panel.id !== panelId)
      .map((panel) => panel.type));
    return INTEGRATED_DETAIL_CHARTS
      .filter((chart) => !selectedElsewhere.has(chart.type))
      .map((chart) => chart.type);
  }

  protected setPanelType(panelId: number, type: IntegratedDetailChartType): void {
    if (!this.availableTypesFor(panelId).includes(type)) return;
    this.panels.update((panels) => panels.map((panel) => panel.id === panelId ? { ...panel, type } : panel));
  }

  protected removePanel(id: number): void {
    if (this.panels().length <= 1) return;
    this.panels.update((panels) => panels.filter((panel) => panel.id !== id));
  }

  protected removeLabel(type: IntegratedDetailChartType): string {
    const chart = INTEGRATED_DETAIL_CHARTS.find((item) => item.type === type) ?? INTEGRATED_DETAIL_CHARTS[0];
    return this.i18n.t('integratedRemoveDetail', { view: this.i18n.t(chart.titleKey) });
  }

  private subscription(): DetailSubscription {
    return {
      receiverId: this.receiverId(),
      windowMs: INTEGRATED_DETAIL_WINDOW_MS,
      selectionMode: 'range',
      emitterRef: 0,
      frequencyFromMHz: 0,
      frequencyToMHz: 60_000,
      frequenciesMHz: [],
      toleranceMHz: 0,
      filterFrequencyFromMHz: this.filters.frequencyFromMHz(),
      filterFrequencyToMHz: this.filters.frequencyToMHz(),
      filterFrequencyRangesMHz: this.filters.frequencyRangesMHz(),
      angleFromDegrees: this.filters.angleFromDegrees(),
      angleToDegrees: this.filters.angleToDegrees(),
      pulseWidthFromUs: this.filters.pulseWidthFromUs(),
      pulseWidthToUs: this.filters.pulseWidthToUs(),
      powerFromDbm: this.filters.powerFromDbm(),
      powerToDbm: this.filters.powerToDbm(),
      paused: this.isPaused(),
    };
  }

  private scheduleFilterUpdate(): void {
    window.clearTimeout(this.filterUpdateTimer);
    this.filterUpdateTimer = window.setTimeout(() => this.detail.update(this.subscription()), 100);
  }
}
