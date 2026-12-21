import type {
  ColumnMapping,
  DatasetChanges,
  ExperimentalCondition,
  ImportedBook,
  ImportIssueCode,
  ImportRowStatus,
  Questionnaire,
  Session,
  StudyDataset,
} from '../models';
import type { CsvTable } from './csv';
import { normalizeParticipantCode } from './datasetValidation';
import { createIdAllocator } from './ids';
import { hasExperimentData, parseImportRow, type ParsedImportRow } from './importRows';
import {
  buildDyad,
  createChildDraft,
  createDyadNumberAllocator,
  createUnobservedConditions,
} from './participantEditing';
import { listChildren } from './participants';

/** ממצאים שמונעים את ייבוא השורה. כל ממצא אחר מסמן את השורה לבדיקה בלבד. */
const BLOCKING_ISSUES: ReadonlySet<ImportIssueCode> = new Set([
  'malformed_row',
  'missing_code',
  'invalid_code',
  'duplicate_in_file',
  'ambiguous_code_in_file',
  'ambiguous_code_existing',
]);

export function isBlockingIssue(code: ImportIssueCode): boolean {
  return BLOCKING_ISSUES.has(code);
}

/** שורה בתצוגה המקדימה של הייבוא. */
export interface ImportPreviewRow extends ParsedImportRow {
  status: ImportRowStatus;
  /**
   * רשומת הניסוי שתיווצר לנבדק/ת חדש/ה: `completed` – ניסוי שהתקיים, כאשר יש בשורה
   * שדה ניסוי; `none` – שדות הניסוי ריקים, ונוצר הנבדק/ת בלבד. הזימון והרישום מתנהלים
   * במערכת אחרת, ולכן לא נוצרים מפגשים מתוכננים.
   */
  suggestedSession: 'completed' | 'none';
  /** לנבדק/ת קיים/ת: האם כבר רשום מפגש. */
  existingHasSession: boolean;
}

export interface ImportPreviewCounts {
  total: number;
  /** רשומות שעברו את בדיקת התקינות (יש בהן קוד נבדק תקין). */
  valid: number;
  newParticipants: number;
  existingParticipants: number;
  /** מתוך הקיימים: נבדקים שכבר רשום להם מפגש. */
  existingWithSession: number;
  duplicates: number;
  missingRequired: number;
  requiringReview: number;
  /** רשומות חדשות ללא ממצאים. */
  ready: number;
  /** רשומות חדשות עם ממצאים לבדיקה; ייובאו רק אם המשתמש בחר בכך. */
  review: number;
  /** רשומות שהקוד שלהן אינו חד-משמעי; אינן מיובאות. */
  conflicts: number;
}

export interface ImportPreview {
  rows: ImportPreviewRow[];
  counts: ImportPreviewCounts;
}

/**
 * בונה תצוגה מקדימה של הייבוא מול הנתונים הקיימים. הפונקציה אינה משנה דבר.
 *
 * - נבדק/ת שהקוד שלו/ה כבר קיים אינו/ה מתעדכן/ת: רשומות קיימות אינן נדרסות.
 * - קוד שחוזר בקובץ מיובא פעם אחת בלבד; השורות הנוספות מסומנות ככפולות.
 * - קוד שנבדל מקוד אחר רק באפסים מובילים או בגודל האות מסומן לבירור ואינו מיובא.
 */
export function buildImportPreview(
  dataset: StudyDataset | null,
  table: CsvTable,
  mapping: ColumnMapping,
): ImportPreview {
  const stories = dataset?.stories ?? [];
  const children = dataset ? listChildren(dataset.participants) : [];
  const existingByCode = new Map(children.map((child) => [child.code, child]));
  const existingNormalized = new Set(children.map((child) => normalizeParticipantCode(child.code)));
  const childrenWithSession = new Set(dataset?.sessions.map((session) => session.childId) ?? []);
  const malformed = new Set(table.malformedRows);

  const seenCodes = new Set<string>();
  const seenNormalized = new Set<string>();

  const rows = table.rows.map((cells, index): ImportPreviewRow => {
    const parsed = parseImportRow(
      cells,
      mapping,
      stories,
      table.lineNumbers[index] ?? index + 2,
      malformed.has(index),
    );
    const base = {
      ...parsed,
      suggestedSession: hasExperimentData(parsed) ? ('completed' as const) : ('none' as const),
      existingHasSession: false,
    };
    const { code } = parsed;
    if (code === null) return { ...base, status: 'invalid' };

    const normalized = normalizeParticipantCode(code);
    if (seenCodes.has(code)) {
      return { ...base, issues: [...parsed.issues, 'duplicate_in_file'], status: 'duplicate' };
    }
    if (seenNormalized.has(normalized)) {
      seenCodes.add(code);
      return { ...base, issues: [...parsed.issues, 'ambiguous_code_in_file'], status: 'conflict' };
    }
    seenCodes.add(code);
    seenNormalized.add(normalized);

    const existing = existingByCode.get(code);
    if (existing) {
      return { ...base, status: 'existing', existingHasSession: childrenWithSession.has(existing.id) };
    }
    if (existingNormalized.has(normalized)) {
      return { ...base, issues: [...parsed.issues, 'ambiguous_code_existing'], status: 'conflict' };
    }
    return { ...base, status: parsed.issues.length > 0 ? 'review' : 'ready' };
  });

  const count = (status: ImportRowStatus) => rows.filter((row) => row.status === status).length;
  const invalid = count('invalid');
  const ready = count('ready');
  const review = count('review');
  const conflicts = count('conflict');

  return {
    rows,
    counts: {
      total: rows.length,
      valid: rows.length - invalid,
      newParticipants: ready + review,
      existingParticipants: count('existing'),
      existingWithSession: rows.filter((row) => row.status === 'existing' && row.existingHasSession)
        .length,
      duplicates: count('duplicate'),
      missingRequired: invalid,
      requiringReview: review + conflicts,
      ready,
      review,
      conflicts,
    },
  };
}

export interface ImportOptions {
  /** לייבא גם רשומות שסומנו לבדיקה; ערכים שלא זוהו נשמרים כחסרים. */
  includeReviewRows: boolean;
}

/** מספר הרשומות שייובאו בהתאם לבחירת המשתמש. */
export function countImportableRows(preview: ImportPreview, options: ImportOptions): number {
  return preview.counts.ready + (options.includeReviewRows ? preview.counts.review : 0);
}

/**
 * מקום הספר בסדר ההצגה של המפגש. הפרוטוקול קובע שהספר בכתב המומצא מוצג ראשון,
 * ולכן "ספר ראשון" ו"ספר שני" בגיליון הם המקומות השני והשלישי.
 */
const FIRST_STORYBOOK_POSITION = 2;

function applyBook(
  conditions: ExperimentalCondition[],
  book: ImportedBook,
  presentationOrder: number,
  alreadyUsed: Set<string>,
): void {
  if (book.kind !== 'book' || book.printedLanguage === null) return;
  // שני ספרים באותה שפה: הראשון נרשם, והשני נשאר לבדיקה ידנית.
  if (alreadyUsed.has(book.printedLanguage)) return;
  alreadyUsed.add(book.printedLanguage);

  const condition = conditions.find((candidate) => candidate.type === book.printedLanguage);
  if (!condition) return;
  condition.storyId = book.storyId;
  condition.printedLanguage = book.printedLanguage;
  condition.presentationOrder = presentationOrder;
}

export interface BuiltImport {
  changes: DatasetChanges;
  importedCount: number;
}

/**
 * בונה את השינויים לייבוא הרשומות החדשות. רשומות קיימות אינן משתנות.
 *
 * מה שאינו מופיע בקובץ אינו מומצא:
 * - תאריך הרישום ותאריך הניסוי נשארים `null`; תאריך הניסוי נקבע לפי ההקלטה.
 * - שורה עם שדה ניסוי נרשמת כניסוי שהתקיים, ומידת ההשתתפות בו אינה ידועה.
 *   שדות ניסוי ריקים – נוצר הנבדק/ת בלבד, ללא רשומת ניסוי. התאריך הנוכחי אינו
 *   משמש להסקה.
 * - לא נוצרת הפניה להקלטה: ספר שמופיע בגיליון אינו ראיה לקיום הקלטה או לאיכותה.
 * - שאלון שמולא נרשם כהושלם, ללא תאריך וללא ציונים. לתשובה "לא" או לתא ריק
 *   לא נוצרת רשומת שאלון, משום שלא ידוע אם השאלון נשלח.
 */
export function buildImportChanges(
  dataset: StudyDataset,
  preview: ImportPreview,
  options: ImportOptions,
): BuiltImport {
  const allocateDyadNumber = createDyadNumberAllocator(dataset);
  const allocateSessionId = createIdAllocator(
    'S',
    4,
    dataset.sessions.map((session) => session.id),
  );
  const allocateConditionId = createIdAllocator(
    'X',
    4,
    dataset.conditions.map((condition) => condition.id),
  );
  const allocateQuestionnaireId = createIdAllocator(
    'Q',
    3,
    dataset.questionnaires.map((questionnaire) => questionnaire.id),
  );

  const changes: Required<
    Pick<DatasetChanges, 'participants' | 'sessions' | 'conditions' | 'questionnaires'>
  > &
    DatasetChanges = {
    origin: 'imported',
    participants: [],
    sessions: [],
    conditions: [],
    questionnaires: [],
  };
  let importedCount = 0;

  for (const row of preview.rows) {
    const isIncluded =
      row.status === 'ready' || (row.status === 'review' && options.includeReviewRows);
    if (!isIncluded || row.code === null) continue;
    importedCount += 1;

    const [child, caregiver] = buildDyad(allocateDyadNumber(), {
      ...createChildDraft(null),
      code: row.code,
      sex: row.sex,
    });
    changes.participants.push(child, caregiver);

    if (row.suggestedSession === 'completed') {
      const sessionId = allocateSessionId();
      const session: Session = {
        id: sessionId,
        childId: child.id,
        sequence: 1,
        status: 'completed',
        experimentDate: null,
        ageMonths: row.ageMonths,
        researcherId: null,
        protocolVersion: null,
        assignedOrder: null,
        participation: 'unknown',
        completionReason: null,
        interruptionReasons: [],
      };
      const conditions = createUnobservedConditions(sessionId, allocateConditionId);
      const usedLanguages = new Set<string>();
      applyBook(conditions, row.firstBook, FIRST_STORYBOOK_POSITION, usedLanguages);
      applyBook(conditions, row.secondBook, FIRST_STORYBOOK_POSITION + 1, usedLanguages);
      changes.sessions.push(session);
      changes.conditions.push(...conditions);
    }

    if (row.questionnaire === 'completed') {
      const questionnaire: Questionnaire = {
        id: allocateQuestionnaireId(),
        childId: child.id,
        sessionId: null,
        type: 'CDI-III',
        version: null,
        status: 'completed',
        completedOn: null,
        vocabularyScore: null,
        grammaticalComplexityScore: null,
        languageUseScore: null,
      };
      changes.questionnaires.push(questionnaire);
    }
  }

  return { changes, importedCount };
}
