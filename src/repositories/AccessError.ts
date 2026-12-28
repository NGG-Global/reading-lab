import type { AccessErrorCode } from '../models';

/**
 * תקלה בגישה לשרת. ההודעה טכנית (לא מוצגת למשתמש) ואינה כוללת נתוני מחקר,
 * כתובות דוא"ל או אסימונים.
 */
export class AccessError extends Error {
  readonly code: AccessErrorCode;
  /** הטבלה אינה קיימת במסד: מיגרציה מאוחרת טרם הורצה. */
  readonly missingTable: boolean;

  constructor(code: AccessErrorCode, message: string = code, missingTable = false) {
    super(message);
    this.name = 'AccessError';
    this.code = code;
    this.missingTable = missingTable;
  }
}

/** פעולת כתיבה במאגר לקריאה בלבד. */
export class ReadOnlyRepositoryError extends Error {
  constructor() {
    super('This repository is read-only.');
    this.name = 'ReadOnlyRepositoryError';
  }
}

/** תשובת שגיאה של ה-Data API (PostgREST), בצורה המינימלית הנדרשת לסיווג. */
export interface DataApiErrorLike {
  code?: string;
  message?: string;
}

/**
 * מסווג שגיאה של ה-Data API לפי קוד ה-HTTP וקוד השגיאה.
 * 401 / PGRST30x – ההתחברות אינה תקפה; 403 / 42501 – אין הרשאה; 0 / 5xx – תקשורת.
 */
export function classifyDataApiError(error: DataApiErrorLike, status: number): AccessError {
  const code = error.code ?? '';
  if (status === 401 || /^PGRST30\d$/.test(code)) return new AccessError('session_expired');
  if (status === 403 || code === '42501') return new AccessError('access_revoked');
  if (status === 0 || status >= 500) return new AccessError('network');
  return new AccessError(
    'unexpected',
    `Data API error ${String(status)} ${code}`.trim(),
    code === '42P01' || code === 'PGRST205',
  );
}

/** ממיר כל שגיאה ל-AccessError, בלי לאבד את הסיווג של שגיאה שכבר סווגה. */
export function toAccessError(error: unknown): AccessError {
  if (error instanceof AccessError) return error;
  // fetch נכשל לפני שהתקבלה תשובה (למשל אין רשת, או חסימה של מדיניות האבטחה).
  if (error instanceof TypeError) return new AccessError('network');
  return new AccessError('unexpected');
}
