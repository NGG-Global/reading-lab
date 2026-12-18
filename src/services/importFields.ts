import type { ColumnMapping, ImportField, MappingErrorCode } from '../models';

interface ImportFieldDefinition {
  field: ImportField;
  /** הכותרות המוכרות של העמודה, כפי שהן מופיעות בגיליון של המעבדה. */
  headers: readonly string[];
  required: boolean;
}

/**
 * רשימת השדות המותרים לייבוא והכותרות המזהות אותם.
 * כל עמודה אחרת – הערות, שמות, פרטי קשר, שם החוקר/ת – אינה נקראת כלל.
 */
export const IMPORT_FIELDS: readonly ImportFieldDefinition[] = [
  { field: 'serialNumber', headers: ['מספר סידורי'], required: false },
  { field: 'participantCode', headers: ['מספר נבדק'], required: true },
  { field: 'ageMonths', headers: ['גיל (בחודשים) ביום הניסוי'], required: false },
  { field: 'sex', headers: ['מין'], required: false },
  { field: 'firstBook', headers: ['ספר ראשון (שם הספר + שפה)'], required: false },
  { field: 'secondBook', headers: ['ספר שני (שם הספר + שפה)'], required: false },
  { field: 'questionnaireCompleted', headers: ['מילאו שאלון?'], required: false },
];

/** כותרות התבנית, לפי סדר העמודות הצפוי בגיליון. */
export const TEMPLATE_HEADERS: readonly string[] = IMPORT_FIELDS.map(
  (definition) => definition.headers[0] ?? '',
);

/** תווי כיווניות ותווים ברוחב אפס, שגיליונות אלקטרוניים מוסיפים לעיתים לטקסט בעברית. */
const INVISIBLE_CHARACTERS = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/** מנקה ערך טקסט: תווים בלתי נראים מוסרים, רצף רווחים מצטמצם ורווחים בקצוות מוסרים. */
export function cleanText(value: string): string {
  return value.normalize('NFC').replace(INVISIBLE_CHARACTERS, '').replace(/\s+/g, ' ').trim();
}

/**
 * מפתח השוואה לכותרת: ללא רווחים, ללא סימן שאלה או נקודתיים בסופה.
 * כך כותרת עם רווח מיותר או בלי סימן השאלה עדיין מזוהה.
 */
function headerKey(header: string): string {
  return cleanText(header)
    .replace(/[?:]+$/, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

const FIELD_BY_HEADER_KEY = new Map<string, ImportField>(
  IMPORT_FIELDS.flatMap((definition) =>
    definition.headers.map((header) => [headerKey(header), definition.field] as const),
  ),
);

/** השדה המותר שהכותרת מזהה, או `null` לכותרת שאינה מוכרת. */
export function recognizeHeader(header: string): ImportField | null {
  return FIELD_BY_HEADER_KEY.get(headerKey(header)) ?? null;
}

export function createEmptyMapping(): ColumnMapping {
  return {
    serialNumber: null,
    participantCode: null,
    ageMonths: null,
    sex: null,
    firstBook: null,
    secondBook: null,
    questionnaireCompleted: null,
  };
}

/** מיפוי התחלתי לפי הכותרות המוכרות. כותרת שמופיעה פעמיים ממופה לעמודה הראשונה. */
export function suggestMapping(headers: readonly string[]): ColumnMapping {
  const mapping = createEmptyMapping();
  headers.forEach((header, index) => {
    const field = recognizeHeader(header);
    if (field && mapping[field] === null) {
      mapping[field] = index;
    }
  });
  return mapping;
}

/** בודק את המיפוי: שדה חובה חייב להיות ממופה, ועמודה אינה יכולה לשמש שני שדות. */
export function validateMapping(mapping: ColumnMapping): Partial<Record<ImportField, MappingErrorCode>> {
  const errors: Partial<Record<ImportField, MappingErrorCode>> = {};
  const usage = new Map<number, number>();
  for (const { field } of IMPORT_FIELDS) {
    const column = mapping[field];
    if (column !== null) usage.set(column, (usage.get(column) ?? 0) + 1);
  }
  for (const { field, required } of IMPORT_FIELDS) {
    const column = mapping[field];
    if (column === null) {
      if (required) errors[field] = 'required_not_mapped';
    } else if ((usage.get(column) ?? 0) > 1) {
      errors[field] = 'column_mapped_twice';
    }
  }
  return errors;
}

/** אות העמודה כפי שהיא מוצגת בגיליון אלקטרוני: A, B, …, Z, AA, AB. */
export function getColumnLetter(index: number): string {
  let label = '';
  for (let rest = index; rest >= 0; rest = Math.floor(rest / 26) - 1) {
    label = String.fromCharCode(65 + (rest % 26)) + label;
  }
  return label;
}

/** העמודות שאינן ממופות לשדה מותר, ולכן אינן נקראות. */
export function listIgnoredColumns(mapping: ColumnMapping, columnCount: number): number[] {
  const mapped = new Set(Object.values(mapping).filter((column) => column !== null));
  return Array.from({ length: columnCount }, (_, index) => index).filter(
    (index) => !mapped.has(index),
  );
}
