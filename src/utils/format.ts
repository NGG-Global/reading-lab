import type { IsoDate } from '../models';

const numberFormatter = new Intl.NumberFormat('he-IL');

export function formatNumber(value: number): string {
  return numberFormatter.format(value);
}

const ratioFormatter = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 4 });

/** יחס בין 0 ל-1 לתצוגה, עד ארבע ספרות אחרי הנקודה (הקובץ מכיל את הערך המלא). */
export function formatRatio(value: number | null): string {
  return value === null ? MISSING_VALUE : ratioFormatter.format(value);
}

/** ערך חסר מוצג כקו מפריד ולא כאפס. */
export const MISSING_VALUE = '–';

/**
 * ניסוח של כמות בעברית: ליחיד ניסוח מלא ("נבדק אחד"), ולכל כמות אחרת מספר ושם ברבים.
 */
export function formatCount(count: number, one: string, many: string): string {
  return count === 1 ? one : `${formatNumber(count)} ${many}`;
}

const sizeFormatter = new Intl.NumberFormat('he-IL', { maximumFractionDigits: 1 });

/** גודל קובץ, ביחידות עשרוניות (1MB = 1,000,000 בתים), כמו במגבלות של Supabase. */
export function formatFileSize(bytes: number | null): string {
  if (bytes === null) return MISSING_VALUE;
  if (bytes < 1_000) return `${formatNumber(bytes)}B`;
  if (bytes < 1_000_000) return `${sizeFormatter.format(bytes / 1_000)}KB`;
  if (bytes < 1_000_000_000) return `${sizeFormatter.format(bytes / 1_000_000)}MB`;
  return `${sizeFormatter.format(bytes / 1_000_000_000)}GB`;
}

/** אחוז שלם. `null` – אין בסיס לחישוב; מוצג כערך חסר ולא כ-0%. */
export function formatPercent(value: number | null): string {
  return value === null ? MISSING_VALUE : `${formatNumber(Math.round(value))}%`;
}

const decimalFormatter = new Intl.NumberFormat('he-IL', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** גיל בחודשים בדיוק של ספרה עשרונית אחת, למשל 33.4. */
export function formatAgeMonths(value: number | null): string {
  return value === null ? MISSING_VALUE : decimalFormatter.format(value);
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

/** אחוז שלם בין 0 ל-100, או `null` כאשר אין בסיס לחישוב (להבדיל מאפס אחוזים). */
export function toPercentOrNull(part: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((part / total) * 100)));
}

const clockFormatter = new Intl.DateTimeFormat('he-IL', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

/** שעה מקומית של מועד (ISO, כולל שעה), למשל 14:05:32. */
export function formatClockTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? MISSING_VALUE : clockFormatter.format(date);
}

const dateTimeFormatter = new Intl.DateTimeFormat('he-IL', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** תאריך ושעה מקומיים של מועד (ISO, כולל שעה), למשל 18.12.2026, 14:05. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? MISSING_VALUE : dateTimeFormatter.format(date);
}
