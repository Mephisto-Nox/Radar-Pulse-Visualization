import { Component, OnDestroy, OnInit, computed, effect, inject, input, signal, untracked } from '@angular/core';
import {
  INTEGRATED_DETAIL_WINDOW_MS,
  IntegratedDetailChart,
  DetailChartFilterChip,
  DetailChartRange,
  INTEGRATED_DETAIL_CHARTS,
  IntegratedDetailChartType,
} from './integrated-detail-chart';
import { LanguageService } from './language.service';
import { PulseDetailFiltersService } from './pulse-detail-filters.service';
import { DetailPulse, DetailSubscription, PulseDetailStreamService } from './pulse-detail-stream.service';

interface DetailPanel {
  id: number;
  type: IntegratedDetailChartType;
  filter: DetailValueFilter | null;
}

type DetailValueFilter = DetailChartRange;

interface DetailPanelView extends DetailPanel {
  pulses: DetailPulse[];
  activeFilters: DetailChartFilterChip[];
  filterEnabled: boolean;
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
    { id: 1, type: 'power', filter: null },
    { id: 2, type: 'pri', filter: null },
  ]);
  protected readonly chartNowNs = signal<bigint | null>(null);
  private readonly pausedPulses = signal<DetailPulse[] | null>(null);
  protected readonly displayPulses = computed(() => this.pausedPulses() ?? this.detail.pulses());
  protected readonly panelViews = computed<DetailPanelView[]>(() => {
    const panels = this.panels();
    const views: DetailPanelView[] = [];
    const activeFilters: DetailChartFilterChip[] = [];
    let pulses = this.displayPulses();

    panels.forEach((panel, index) => {
      views.push({
        ...panel,
        pulses,
        activeFilters: [...activeFilters],
        filterEnabled: index < 3,
      });
      if (panel.filter) {
        const filter = { panelId: panel.id, type: panel.type, ...panel.filter };
        activeFilters.push(this.filterChip(filter));
        pulses = filterDetailPulses(pulses, filter);
      }
    });

    return views;
  });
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
    this.panels.update((panels) => [...panels, { id: this.nextPanelId++, type: next.type, filter: null }]);
  }

  protected availableTypesFor(): IntegratedDetailChartType[] {
    return INTEGRATED_DETAIL_CHARTS.map((chart) => chart.type);
  }

  protected setPanelType(panelId: number, type: IntegratedDetailChartType): void {
    if (!INTEGRATED_DETAIL_CHARTS.some((chart) => chart.type === type)) return;
    this.panels.update((panels) => panels.map((panel) => panel.id === panelId
      ? { ...panel, type, filter: panel.type === type ? panel.filter : null }
      : panel));
  }

  protected setPanelFilter(panelId: number, range: DetailChartRange): void {
    if (!Number.isFinite(range.from) || !Number.isFinite(range.to) || range.from >= range.to) return;
    const panel = this.panelViews().find((view) => view.id === panelId);
    if (!panel?.filterEnabled) return;
    this.panels.update((panels) => panels.map((item) => item.id === panelId ? { ...item, filter: range } : item));
  }

  protected removePanelFilter(panelId: number): void {
    this.panels.update((panels) => panels.map((panel) => panel.id === panelId ? { ...panel, filter: null } : panel));
  }

  protected removePanel(id: number): void {
    if (this.panels().length <= 1) return;
    this.panels.update((panels) => panels.filter((panel) => panel.id !== id));
  }

  protected removeLabel(type: IntegratedDetailChartType): string {
    const chart = INTEGRATED_DETAIL_CHARTS.find((item) => item.type === type) ?? INTEGRATED_DETAIL_CHARTS[0];
    return this.i18n.t('integratedRemoveDetail', { view: this.i18n.t(chart.titleKey) });
  }

  private filterChip(filter: DetailValueFilter & { panelId: number; type: IntegratedDetailChartType }): DetailChartFilterChip {
    const chart = INTEGRATED_DETAIL_CHARTS.find((item) => item.type === filter.type) ?? INTEGRATED_DETAIL_CHARTS[0];
    const label = this.i18n.t('integratedDetailFilterChip', {
      view: this.i18n.t(chart.titleKey),
      from: formatFilterValue(filter.type, filter.from),
      to: formatFilterValue(filter.type, filter.to),
      unit: FILTER_UNITS[filter.type],
    });
    return {
      sourcePanelId: filter.panelId,
      label,
      removeLabel: this.i18n.t('integratedRemoveDetailFilter', { filter: label }),
    };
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

const FILTER_UNITS: Record<IntegratedDetailChartType, string> = {
  power: 'dBm',
  pri: 'µs',
  frequency: 'MHz',
  angle: '°',
  width: 'ns',
};

function formatFilterValue(type: IntegratedDetailChartType, value: number): string {
  return value.toFixed(type === 'frequency' ? 3 : 1);
}

function filterDetailPulses(
  pulses: DetailPulse[],
  filter: DetailValueFilter & { type: IntegratedDetailChartType },
): DetailPulse[] {
  return pulses.filter((pulse, index) => {
    let value: number;
    switch (filter.type) {
      case 'power':
        value = pulse.powerTenthDbm / 10;
        break;
      case 'frequency':
        value = pulse.frequencyKHz / 1_000;
        break;
      case 'angle':
        value = pulse.aoaHundredthDegree / 100;
        break;
      case 'width':
        value = pulse.pulseWidthNs;
        break;
      case 'pri':
        if (index === 0) return false;
        value = Number(pulse.toaNs - pulses[index - 1].toaNs) / 1_000;
        if (value <= 0) return false;
        break;
    }
    return value >= filter.from && value <= filter.to;
  });
}
