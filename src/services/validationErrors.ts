import type { ValidationErrorCode, ValidationErrors } from '../models';

export type { ValidationErrorCode, ValidationErrors };

export function hasErrors(errors: ValidationErrors): boolean {
  return Object.keys(errors).length > 0;
}

/** מזהה טכני: אותיות לטיניות, ספרות, מקף וקו תחתון. מונע הזנה של שם או טקסט חופשי. */
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const MAX_IDENTIFIER_LENGTH = 24;

export function checkIdentifier(value: string): ValidationErrorCode | null {
  if (value.length > MAX_IDENTIFIER_LENGTH) return 'too_long';
  return IDENTIFIER_PATTERN.test(value) ? null : 'invalid_identifier';
}
