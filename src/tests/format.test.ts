import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatDayMonth,
  formatDuration,
  formatNumber,
  formatPercent,
  toPercent,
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
    expect(toPercent(18, 29)).toBe(62);
    expect(toPercent(0, 0)).toBe(0);
    expect(toPercent(5, 4)).toBe(100);
  });
});
