import type { IsoDate } from '../models';

const numberFormatter = new Intl.NumberFormat('he-IL');

export function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

export function formatPercent(value: number): string {
  return `${formatNumber(Math.round(value))}%`;
}

/** תאריך מלא בתבנית המקובלת בישראל: DD.MM.YYYY. */
export function formatDate(iso: IsoDate): string {
  const [year, month, day] = iso.split('-');
  return `${day}.${month}.${year}`;
}

/** תאריך מקוצר לצירי תרשים: DD.MM. */
export function formatDayMonth(iso: IsoDate): string {
  const [, month, day] = iso.split('-');
  return `${day}.${month}`;
}

/** משך בדקות ושניות, למשל 12:05. */
export function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** אחוז שלם בין 0 ל-100. מחזיר 0 כאשר אין בסיס לחישוב. */
export function toPercent(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((part / total) * 100)));
}
