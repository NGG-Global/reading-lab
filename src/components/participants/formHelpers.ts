import type { ValidationErrors } from '../../models';
import { VALIDATION_ERROR_LABELS } from '../../utils/labels';

/** הודעת השגיאה בעברית לשדה, או `null` כאשר השדה תקין. */
export function errorText(errors: ValidationErrors, field: string): string | null {
  const code = errors[field];
  return code ? VALIDATION_ERROR_LABELS[code] : null;
}

export function toOptions<T extends string>(
  labels: Record<T, string>,
  order: readonly T[],
): { value: T; label: string }[] {
  return order.map((value) => ({ value, label: labels[value] }));
}

/** אפשרויות בחירה שבראשן ערך ריק – "לא תועד". */
export function withEmptyOption<T extends string>(
  options: readonly { value: T; label: string }[],
  emptyLabel: string,
): { value: T | ''; label: string }[] {
  return [{ value: '', label: emptyLabel }, ...options];
}

/**
 * לאחר ניסיון שמירה שנכשל בבדיקה, המיקוד עובר לשדה השגוי הראשון,
 * כך שהשגיאה נראית גם כאשר השדה נמצא מחוץ לאזור הנראה במסך קטן.
 */
export function focusFirstInvalidField(form: HTMLFormElement): void {
  // סימון השדות השגויים מתעדכן ברינדור הבא, ולכן המיקוד נדחה.
  window.setTimeout(() => {
    form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, 0);
}
