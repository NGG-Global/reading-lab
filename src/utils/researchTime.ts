import type { IsoDate } from '../models';

/** אזור הזמן של המחקר. התאריך והשעה המקומיים של הקלטה נגזרים לפיו בלבד. */
export const RESEARCH_TIME_ZONE = 'Asia/Jerusalem';

/**
 * מועד תחילת הקלטה כפי שנשמר: RFC 3339 עם אזור זמן מפורש (Z או ±hh:mm), עד תשע
 * ספרות של שבר שנייה. זהה לבדיקה בצד השרת (supabase/functions/_shared/recordingMetadata.ts).
 */
export const RECORDED_AT_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

const LOCAL_FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: RESEARCH_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * הרגע המדויק של מועד שמור, באלפיות שנייה, או `null` למחרוזת שאינה תקינה.
 * הבדיקות זהות לשרת: שנים 2000–2100, יום שקיים בלוח השנה ושעה עד 23:59:59 – כי
 * מפענח התאריכים של JavaScript מגלגל בשקט 30 בפברואר ל-2 במרץ ומקבל 24:00.
 * השבר מקוצר לאלפיות לפני הפענוח: לא כל דפדפן מפענח תשע ספרות.
 */
export function recordedAtInstant(recordedAt: string | null): number | null {
  if (recordedAt === null) return null;
  const match = RECORDED_AT_PATTERN.exec(recordedAt);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  if (Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59) return null;
  const fraction = (match[7] ?? '').padEnd(3, '0').slice(0, 3);
  const zone = match[8] ?? 'Z';
  const ms = Date.parse(
    `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.${fraction}${zone}`,
  );
  return Number.isNaN(ms) ? null : ms;
}

export interface ResearchLocalTime {
  /** התאריך המקומי בירושלים, למשל 2026-03-28. */
  date: IsoDate;
  /** השעה המקומית בירושלים, hh:mm:ss. */
  time: string;
}

/** התאריך והשעה המקומיים בירושלים של מועד שמור; `null` כשהמועד אינו ידוע או אינו תקין. */
export function researchLocalTime(recordedAt: string | null): ResearchLocalTime | null {
  const instant = recordedAtInstant(recordedAt);
  if (instant === null) return null;
  const parts = new Map<string, string>(
    LOCAL_FORMAT.formatToParts(new Date(instant)).map((part) => [part.type, part.value]),
  );
  const get = (type: string) => parts.get(type) ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}:${get('second')}`,
  };
}

/**
 * סדר כרונולוגי של מועדים שמורים: מוקדם קודם; מועד לא ידוע בסוף. שוויון – לפי
 * המחרוזת, כדי שהסדר יהיה קבוע.
 */
export function compareRecordedAt(a: string | null, b: string | null): number {
  const left = recordedAtInstant(a);
  const right = recordedAtInstant(b);
  if (left === null || right === null) {
    if (left === right) return 0;
    return left === null ? 1 : -1;
  }
  if (left !== right) return left - right;
  return (a ?? '').localeCompare(b ?? '');
}
