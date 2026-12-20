import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeService } from './theme.service';

describe('ThemeService', () => {
  afterEach(() => {
    localStorage.removeItem('pulse-vision-theme');
    vi.restoreAllMocks();
  });

  it('starts in dark mode when no preference has been saved', () => {
    localStorage.removeItem('pulse-vision-theme');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: false, addEventListener: vi.fn() })),
    });

    const service = TestBed.inject(ThemeService);

    expect(service.theme()).toBe('dark');
    expect(document.documentElement.dataset['theme']).toBe('dark');
  });

  it('restores a saved light preference', () => {
    localStorage.setItem('pulse-vision-theme', 'light');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: true, addEventListener: vi.fn() })),
    });

    expect(TestBed.inject(ThemeService).theme()).toBe('light');
  });
});
