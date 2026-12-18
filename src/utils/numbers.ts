/** תוצאת פענוח של שדה מספרי אופציונלי בטופס. */
export type OptionalNumber = { valid: true; value: number | null } | { valid: false };

/**
 * מפענח שדה מספרי אופציונלי. שדה ריק מניב `null` – ערך חסר – ולעולם לא אפס.
 * טקסט שאינו מספר מדווח כלא תקין ואינו מומר.
 */
export function parseOptionalNumber(text: string): OptionalNumber {
  const trimmed = text.trim();
  if (trimmed === '') return { valid: true, value: null };
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return { valid: false };
  const value = Number(trimmed);
  return Number.isFinite(value) ? { valid: true, value } : { valid: false };
}

/** ערך מספרי כטקסט לשדה טופס. `null` מוצג כשדה ריק. */
export function numberToInput(value: number | null): string {
  return value === null ? '' : String(value);
}
