import { Injectable, signal } from '@angular/core';

export interface FrequencyRangeMHz {
  fromMHz: number;
  toMHz: number;
}

/** Shared filter handoff from the waterfall/AOA controls to the pulse detail stream. */
@Injectable({ providedIn: 'root' })
export class PulseDetailFiltersService {
  readonly frequencyFromMHz = signal(0);
  readonly frequencyToMHz = signal(60_000);
  readonly frequencyRangesMHz = signal<FrequencyRangeMHz[]>([{ fromMHz: 0, toMHz: 60_000 }]);
  readonly angleFromDegrees = signal(0);
  readonly angleToDegrees = signal(360);
  readonly pulseWidthFromUs = signal(0);
  readonly pulseWidthToUs = signal(4_294.967);
  readonly powerFromDbm = signal(-3_276.8);
  readonly powerToDbm = signal(3_276.7);

  setFrequencyRange(fromMHz: number, toMHz: number): void {
    if (!Number.isFinite(fromMHz) || !Number.isFinite(toMHz)) return;
    const from = Math.max(0, Math.min(60_000, fromMHz));
    const to = Math.max(0, Math.min(60_000, toMHz));
    if (from < to) {
      this.frequencyFromMHz.set(from);
      this.frequencyToMHz.set(to);
      this.frequencyRangesMHz.set([{ fromMHz: from, toMHz: to }]);
    }
  }

  setFrequencyRanges(ranges: FrequencyRangeMHz[]): void {
    const bounded = ranges
      .filter((range) => Number.isFinite(range.fromMHz) && Number.isFinite(range.toMHz))
      .map((range) => ({
        fromMHz: Math.max(0, Math.min(60_000, range.fromMHz)),
        toMHz: Math.max(0, Math.min(60_000, range.toMHz)),
      }))
      .filter((range) => range.fromMHz < range.toMHz)
      .sort((left, right) => left.fromMHz - right.fromMHz);
    const merged: FrequencyRangeMHz[] = [];
    for (const range of bounded) {
      const previous = merged.at(-1);
      if (previous && range.fromMHz <= previous.toMHz) {
        previous.toMHz = Math.max(previous.toMHz, range.toMHz);
      } else {
        merged.push({ ...range });
      }
    }
    if (merged.length === 0) return;
    this.frequencyRangesMHz.set(merged);
    this.frequencyFromMHz.set(merged[0].fromMHz);
    this.frequencyToMHz.set(merged[merged.length - 1].toMHz);
  }

  setAngleRange(fromDegrees: number, toDegrees: number): void {
    if (!Number.isFinite(fromDegrees) || !Number.isFinite(toDegrees)) return;
    this.angleFromDegrees.set(Math.max(0, Math.min(360, fromDegrees)));
    this.angleToDegrees.set(Math.max(0, Math.min(360, toDegrees)));
  }

  setPulseWidthRange(fromUs: number, toUs: number): void {
    if (!Number.isFinite(fromUs) || !Number.isFinite(toUs)) return;
    const from = Math.max(0, Math.min(4_294.967, fromUs));
    const to = Math.max(0, Math.min(4_294.967, toUs));
    if (from < to) { this.pulseWidthFromUs.set(from); this.pulseWidthToUs.set(to); }
  }

  setPowerRange(fromDbm: number, toDbm: number): void {
    if (!Number.isFinite(fromDbm) || !Number.isFinite(toDbm)) return;
    const from = Math.max(-3_276.8, Math.min(3_276.7, fromDbm));
    const to = Math.max(-3_276.8, Math.min(3_276.7, toDbm));
    if (from < to) { this.powerFromDbm.set(from); this.powerToDbm.set(to); }
  }
}
