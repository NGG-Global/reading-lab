/*
 * זמנים מדויקים בננושניות. חותמות הזמן של Pupil Cloud הן מספרים שלמים בננושניות מאז
 * 1970 (כ-1.7×10^18), גדולים מהמספר השלם הגדול ביותר ש-`number` מייצג במדויק (2^53).
 * לכן הן נקראות ל-`bigint` ישירות מהטקסט, וכל חישוב של הפרש או חפיפה נעשה עליהן לפני
 * כל המרה. רק הפרש קטן (משך, זמן יחסי) מומר ל-`number`.
 */

/** יחידת זמן של ערך בטקסט. */
export type ExactTimeUnit = 'ns' | 'us' | 'ms' | 's';

const UNIT_EXPONENT: Record<ExactTimeUnit, number> = { ns: 0, us: 3, ms: 6, s: 9 };

/** מעריך מרבי שנקרא (מגן מפני ערכים חריגים כמו `1e400`). */
const MAX_EXPONENT = 40;

const INTEGER = /^-?\d+$/;
const DECIMAL = /^(-?)(\d*)(?:\.(\d*))?(?:[eE]([-+]?\d+))?$/;

/** מספר שלם בננושניות, כפי שנכתב (ללא נקודה וללא מעריך). `null` – לא תקין. */
export function parseIntegerNs(text: string): bigint | null {
  if (!INTEGER.test(text)) return null;
  return BigInt(text);
}

/**
 * ערך עשרוני (אפשר עם מעריך) ביחידה הנתונה, כמספר שלם של ננושניות. ההמרה מדויקת;
 * ספרות מעבר לננושנייה מעוגלות למספר הקרוב (חצי – הרחק מאפס).
 */
export function decimalToNs(text: string, unit: ExactTimeUnit): bigint | null {
  const match = DECIMAL.exec(text);
  if (match === null) return null;
  const [, sign = '', integerPart = '', fractionPart = '', exponentPart] = match;
  if (integerPart === '' && fractionPart === '') return null;
  const exponentValue = exponentPart === undefined ? 0 : Number(exponentPart);
  if (!Number.isInteger(exponentValue) || Math.abs(exponentValue) > MAX_EXPONENT) return null;
  const digits = BigInt(`${integerPart}${fractionPart}` || '0');
  const shift = exponentValue - fractionPart.length + UNIT_EXPONENT[unit];
  let magnitude: bigint;
  if (shift >= 0) {
    magnitude = digits * 10n ** BigInt(shift);
  } else {
    const divisor = 10n ** BigInt(-shift);
    const quotient = digits / divisor;
    const remainder = digits % divisor;
    magnitude = remainder * 2n >= divisor ? quotient + 1n : quotient;
  }
  return sign === '-' ? -magnitude : magnitude;
}

/** הפרש קטן בננושניות, במילישניות (`number`). */
export function nsToMs(value: bigint): number {
  return Number(value) / 1_000_000;
}

/** משך במילישניות (`number`) כמספר שלם של ננושניות. */
export function msToNs(value: number): bigint {
  return BigInt(Math.round(value * 1_000_000));
}

/** הערך המוחלט של הפרש. */
export function absNs(value: bigint): bigint {
  return value < 0n ? -value : value;
}
