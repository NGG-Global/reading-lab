import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatDayMonth,
  formatDuration,
  formatNumber,
  formatAgeMonths,
  formatPercent,
  toPercentOrNull,
} from '../utils/format';

describe('format', () => {
  it('formats dates in the Israeli day-first convention', () => {
    expect(formatDate('2026-12-18')).toBe('18.12.2026');
    expect(formatDayMonth('2026-12-06')).toBe('06.12');
  });

  it('formats numbers with thousands separators', () => {
    expect(formatNumber(1234)).toBe('1,234');
    expect(formatNumber(80)).toBe('80');
  });

  it('formats percentages and durations', () => {
    expect(formatPercent(61.6)).toBe('62%');
    expect(formatDuration(725)).toBe('12:05');
  });

  it('computes a bounded whole percentage', () => {
    expect(toPercentOrNull(18, 29)).toBe(62);
    expect(toPercentOrNull(5, 4)).toBe(100);
    expect(toPercentOrNull(0, 7)).toBe(0);
  });

  it('distinguishes a missing value from zero', () => {
    expect(toPercentOrNull(0, 0)).toBeNull();
    expect(formatPercent(null)).toBe('–');
    expect(formatPercent(0)).toBe('0%');
    expect(formatAgeMonths(null)).toBe('–');
  });

  it('formats age in months with one decimal place', () => {
    expect(formatAgeMonths(33.4)).toBe('33.4');
    expect(formatAgeMonths(36)).toBe('36.0');
  });
});
