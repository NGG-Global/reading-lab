import type { IsoDate } from '../models';

const MS_PER_DAY = 86_400_000;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** ממיר תאריך ISO לחותמת זמן ב-UTC. כל חישובי התאריכים נעשים ב-UTC כדי להימנע מסטיות של אזור זמן. */
function toUtcMs(iso: IsoDate): number {
  const match = ISO_DATE_PATTERN.exec(iso);
  if (!match) {
    throw new RangeError(`תאריך ISO לא תקין: ${iso}`);
  }
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function fromUtcMs(ms: number): IsoDate {
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

export function isIsoDate(value: string): boolean {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) return false;
  return fromUtcMs(toUtcMs(value)) === value;
}

/** התאריך המקומי של המשתמש כ-ISO. */
export function toIsoDate(date: Date): IsoDate {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(iso: IsoDate, days: number): IsoDate {
  return fromUtcMs(toUtcMs(iso) + days * MS_PER_DAY);
}

/** מספר הימים מ-`from` עד `to` (חיובי כאשר `to` מאוחר יותר). */
export function diffInDays(from: IsoDate, to: IsoDate): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / MS_PER_DAY);
}

/** יום ראשון של השבוע שבו חל התאריך (שבוע העבודה בישראל מתחיל ביום ראשון). */
export function startOfWeek(iso: IsoDate): IsoDate {
  const dayOfWeek = new Date(toUtcMs(iso)).getUTCDay();
  return addDays(iso, -dayOfWeek);
}
