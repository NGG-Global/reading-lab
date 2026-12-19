import type {
  ChildParticipant,
  CompletionField,
  CompletionNote,
  DatasetChanges,
  ExperimentalCondition,
  ImportedBook,
  ImportMode,
  PrintedLanguage,
  Questionnaire,
  QuestionnaireStatus,
  RecordVersions,
  Session,
  Sex,
  StudyDataset,
} from '../models';
import { createIdAllocator } from './ids';
import { buildImportChanges, type ImportOptions, type ImportPreview } from './importPlan';
import { listChildren } from './participants';

/**
 * השלמת מידע מקובץ CSV לנבדקים קיימים (שלב 10A).
 *
 * - **התאמה מדויקת בלבד**: שורה משלימה נבדק/ת רק כאשר הקוד זהה תו לתו (`existing`
 *   בתצוגה המקדימה). קוד דומה, כפול או לא חד-משמעי אינו משלים דבר.
 * - **אין דריסה שקטה**: ערך ריק במערכת (`null`, מין "לא ידוע") מושלם מהקובץ. ערך
 *   קיים שונה הוא **התנגשות**; ברירת המחדל שומרת את הערך הקיים, והחלפה נעשית רק
 *   לפי בחירה מפורשת, התנגשות אחר התנגשות.
 * - **אין ניחוש**: גיל וספרים מושלמים רק במפגש היחיד של הנבדק/ת. אין מפגש, או יש
 *   כמה – הדבר מדווח ודבר אינו מושלם. שאלון CDI-III שמולא נוצר רק כשאין שאלון.
 * - כל עדכון נשמר מול הגרסה שממנה התחילה הבדיקה, כך ששינוי מקביל אינו נדרס.
 */

export const IMPORT_MODES: readonly ImportMode[] = ['create', 'complete', 'both'];

export function includesCreation(mode: ImportMode): boolean {
  return mode !== 'complete';
}

export function includesCompletion(mode: ImportMode): boolean {
  return mode !== 'create';
}

/** ספר כפי שהוא רשום בתנאי הניסוי. `null` – לא תועד. */
export interface BookValue {
  storyId: string | null;
  printedLanguage: PrintedLanguage | null;
  presentationOrder: number | null;
}

export type CompletionValue =
  | { field: 'sex'; value: Sex }
  | { field: 'ageMonths'; value: number | null }
  | { field: 'firstBook' | 'secondBook'; value: BookValue }
  /** `null` – אין שאלון CDI-III לנבדק/ת. */
  | { field: 'questionnaire'; value: QuestionnaireStatus | null };

/** שדה אחד שהקובץ משלים או מתנגש בו. שדה שערכו זהה לערך השמור אינו נכלל. */
export interface FieldCompletion {
  /** מפתח לבחירת ההחלפה: קוד הנבדק/ת, השדה והערך השמור שהוצג. */
  key: string;
  code: string;
  childId: string;
  lineNumber: number;
  field: CompletionField;
  /** `fill` – הערך השמור ריק (או ריק בחלקו) והקובץ משלים אותו; `conflict` – ערך שמור שונה. */
  kind: 'fill' | 'conflict';
  /** הרשומה שתתעדכן; `null` – תיווצר רשומה חדשה (שאלון). */
  targetId: string | null;
  current: CompletionValue;
  incoming: CompletionValue;
}

export interface ParticipantCompletion {
  code: string;
  childId: string;
  lineNumber: number;
  fields: FieldCompletion[];
  /** שדות שבהם הערך בקובץ זהה לערך השמור. */
  unchanged: number;
  notes: CompletionNote[];
}

export interface CompletionPlan {
  participants: ParticipantCompletion[];
  fills: number;
  conflicts: number;
  unchanged: number;
  /** נבדקים קיימים שיש בהם לפחות שדה אחד להשלמה או להחלטה. */
  participantsWithChanges: number;
  /** נבדקים קיימים שחלק מהשורה שלהם לא הושלם (הערות). */
  participantsWithNotes: number;
}

/** מקום הספר בסדר ההצגה, כמו בייבוא נבדקים חדשים (הספר בכתב המומצא מוצג ראשון). */
const BOOK_POSITIONS = { firstBook: 2, secondBook: 3 } as const;

function compareBook(current: BookValue, incoming: BookValue): 'fill' | 'conflict' | 'same' {
  let missing = false;
  for (const key of ['storyId', 'printedLanguage', 'presentationOrder'] as const) {
    const wanted = incoming[key];
    if (wanted === null) continue;
    const stored = current[key];
    if (stored === null) missing = true;
    else if (stored !== wanted) return 'conflict';
  }
  return missing ? 'fill' : 'same';
}

function bookOf(condition: ExperimentalCondition): BookValue {
  return {
    storyId: condition.storyId,
    printedLanguage: condition.printedLanguage,
    presentationOrder: condition.presentationOrder,
  };
}

/**
 * בונה את תוכנית ההשלמה לנבדקים הקיימים שבקובץ. הפונקציה אינה משנה דבר.
 * רק שורות במצב `existing` נבדקות: קוד זהה תו לתו, ללא כפילות בקובץ.
 */
export function buildCompletionPlan(dataset: StudyDataset, preview: ImportPreview): CompletionPlan {
  const childByCode = new Map<string, ChildParticipant>(
    listChildren(dataset.participants).map((child) => [child.code, child]),
  );
  const participants: ParticipantCompletion[] = [];

  for (const row of preview.rows) {
    if (row.status !== 'existing' || row.code === null) continue;
    const child = childByCode.get(row.code);
    if (!child) continue;
    const entry: ParticipantCompletion = {
      code: child.code,
      childId: child.id,
      lineNumber: row.lineNumber,
      fields: [],
      unchanged: 0,
      notes: [],
    };
    participants.push(entry);
    if (child.archivedOn !== null) {
      entry.notes.push('participant_archived');
      continue;
    }

    const add = (
      field: CompletionField,
      kind: 'fill' | 'conflict' | 'same',
      targetId: string | null,
      current: CompletionValue,
      incoming: CompletionValue,
    ) => {
      if (kind === 'same') {
        entry.unchanged += 1;
        return;
      }
      entry.fields.push({
        // הערך השמור הוא חלק מהמפתח: בחירה להחליף ערך חלה רק על הערך שהוצג. אם הערך
        // השמור השתנה בינתיים, הבחירה אינה חלה עליו וההתנגשות חוזרת לברירת המחדל.
        key: `${child.code}:${field}:${JSON.stringify(current.value)}`,
        code: child.code,
        childId: child.id,
        lineNumber: row.lineNumber,
        field,
        kind,
        targetId,
        current,
        incoming,
      });
    };

    // מין: "לא ידוע" נחשב לערך ריק.
    if (row.sex !== 'unknown') {
      add(
        'sex',
        child.sex === 'unknown' ? 'fill' : child.sex === row.sex ? 'same' : 'conflict',
        child.id,
        { field: 'sex', value: child.sex },
        { field: 'sex', value: row.sex },
      );
    }

    // גיל וספרים שייכים למפגש: רק כשיש לנבדק/ת מפגש אחד בדיוק.
    const books = (['firstBook', 'secondBook'] as const).filter((field) => {
      const book: ImportedBook = row[field];
      return book.kind === 'book' && book.printedLanguage !== null;
    });
    if (row.ageMonths !== null || books.length > 0) {
      const sessions = dataset.sessions.filter((session) => session.childId === child.id);
      const session = sessions.length === 1 ? sessions[0] : undefined;
      if (!session) {
        entry.notes.push(sessions.length === 0 ? 'no_session' : 'several_sessions');
      } else {
        if (row.ageMonths !== null) {
          add(
            'ageMonths',
            session.ageMonths === null
              ? 'fill'
              : session.ageMonths === row.ageMonths
                ? 'same'
                : 'conflict',
            session.id,
            { field: 'ageMonths', value: session.ageMonths },
            { field: 'ageMonths', value: row.ageMonths },
          );
        }
        // שני ספרים באותה שפה: הראשון בלבד, כמו בייבוא נבדקים חדשים.
        const usedLanguages = new Set<string>();
        for (const field of books) {
          const book = row[field];
          if (book.kind !== 'book' || book.printedLanguage === null) continue;
          if (usedLanguages.has(book.printedLanguage)) continue;
          usedLanguages.add(book.printedLanguage);
          const condition = dataset.conditions.find(
            (candidate) =>
              candidate.sessionId === session.id && candidate.type === book.printedLanguage,
          );
          if (!condition) continue;
          const incoming: BookValue = {
            storyId: book.storyId,
            printedLanguage: book.printedLanguage,
            presentationOrder: BOOK_POSITIONS[field],
          };
          const current = bookOf(condition);
          add(
            field,
            compareBook(current, incoming),
            condition.id,
            { field, value: current },
            { field, value: incoming },
          );
        }
      }
    }

    // שאלון: "מולא" יוצר שאלון שהושלם רק כשאין שאלון; תשובה אחרת אינה משנה דבר.
    if (row.questionnaire === 'completed') {
      const questionnaires = dataset.questionnaires.filter(
        (questionnaire) => questionnaire.childId === child.id && questionnaire.type === 'CDI-III',
      );
      const existing = questionnaires.length === 1 ? questionnaires[0] : undefined;
      if (questionnaires.length === 0) {
        add(
          'questionnaire',
          'fill',
          null,
          { field: 'questionnaire', value: null },
          { field: 'questionnaire', value: 'completed' },
        );
      } else if (!existing) {
        entry.notes.push('several_questionnaires');
      } else {
        add(
          'questionnaire',
          existing.status === 'completed' ? 'same' : 'conflict',
          existing.id,
          { field: 'questionnaire', value: existing.status },
          { field: 'questionnaire', value: 'completed' },
        );
      }
    }
  }

  const fields = participants.flatMap((entry) => entry.fields);
  return {
    participants,
    fills: fields.filter((field) => field.kind === 'fill').length,
    conflicts: fields.filter((field) => field.kind === 'conflict').length,
    unchanged: participants.reduce((sum, entry) => sum + entry.unchanged, 0),
    participantsWithChanges: participants.filter((entry) => entry.fields.length > 0).length,
    participantsWithNotes: participants.filter((entry) => entry.notes.length > 0).length,
  };
}

/** השדות שיישמרו: כל ההשלמות, וההתנגשויות שנבחרה בהן החלפה. */
export function selectAppliedCompletions(
  plan: CompletionPlan,
  replace: ReadonlySet<string>,
): FieldCompletion[] {
  return plan.participants
    .flatMap((entry) => entry.fields)
    .filter((field) => field.kind === 'fill' || replace.has(field.key));
}

function mergedBook(current: BookValue, incoming: BookValue, replace: boolean): BookValue {
  // השלמה ממלאת רק חלקים ריקים; החלפה מחליפה כל חלק שהקובץ מציין.
  const pick = <K extends keyof BookValue>(key: K): BookValue[K] =>
    incoming[key] !== null && (replace || current[key] === null) ? incoming[key] : current[key];
  return {
    storyId: pick('storyId'),
    printedLanguage: pick('printedLanguage'),
    presentationOrder: pick('presentationOrder'),
  };
}

export interface ReconciliationOptions extends ImportOptions {
  mode: ImportMode;
  /** מפתחות ההתנגשויות שבהן נבחר להחליף את הערך השמור בערך מהקובץ. */
  replace: ReadonlySet<string>;
  /** הגרסאות שמהן התחילה הבדיקה. כל רשומה שמתעדכנת נשמרת מול גרסתה כאן. */
  versions: RecordVersions;
}

export interface ReconciledImport {
  changes: DatasetChanges;
  /** נבדקים חדשים שייווצרו. */
  createdCount: number;
  /** נבדקים קיימים שיתעדכנו. */
  completedParticipants: number;
  /** שדות שיושלמו (ערך ריק בלבד). */
  filledFields: number;
  /** ערכים קיימים שיוחלפו לפי בחירה מפורשת. */
  replaced: FieldCompletion[];
}

/** רשומה שמתעדכנת חייבת גרסה; בלעדיה היא הייתה נשמרת כרשומה חדשה. */
function versionOf(versions: RecordVersions, id: string): number {
  const version = versions[id];
  if (version === undefined) {
    throw new RangeError('A record to update has no known version');
  }
  return version;
}

/**
 * בונה את השינויים של הייבוא לפי האופן שנבחר: יצירת נבדקים חדשים, השלמת מידע
 * לנבדקים קיימים, או שניהם – כאצווה אחת (הכול או כלום).
 */
export function buildReconciledImport(
  dataset: StudyDataset,
  preview: ImportPreview,
  plan: CompletionPlan,
  options: ReconciliationOptions,
): ReconciledImport {
  const created = includesCreation(options.mode)
    ? buildImportChanges(dataset, preview, options)
    : { changes: { origin: 'imported' as const }, importedCount: 0 };
  const changes: DatasetChanges = { ...created.changes };
  if (!includesCompletion(options.mode)) {
    return {
      changes,
      createdCount: created.importedCount,
      completedParticipants: 0,
      filledFields: 0,
      replaced: [],
    };
  }

  const applied = selectAppliedCompletions(plan, options.replace);
  const participantUpdates = new Map<string, ChildParticipant>();
  const sessionUpdates = new Map<string, Session>();
  const conditionUpdates = new Map<string, ExperimentalCondition>();
  const questionnaireUpdates = new Map<string, Questionnaire>();
  const newQuestionnaires: Questionnaire[] = [];
  const allocateQuestionnaireId = createIdAllocator('Q', 3, [
    ...dataset.questionnaires.map((questionnaire) => questionnaire.id),
    ...(changes.questionnaires ?? []).map((questionnaire) => questionnaire.id),
  ]);
  const children = new Map(listChildren(dataset.participants).map((child) => [child.id, child]));

  for (const completion of applied) {
    const replace = completion.kind === 'conflict';
    const { incoming } = completion;
    switch (incoming.field) {
      case 'sex': {
        const child = participantUpdates.get(completion.childId) ?? children.get(completion.childId);
        if (!child) throw new RangeError('Unknown participant');
        participantUpdates.set(child.id, { ...child, sex: incoming.value });
        break;
      }
      case 'ageMonths': {
        const id = completion.targetId ?? '';
        const session = sessionUpdates.get(id) ?? dataset.sessions.find((entry) => entry.id === id);
        if (!session) throw new RangeError('Unknown session');
        sessionUpdates.set(id, { ...session, ageMonths: incoming.value });
        break;
      }
      case 'firstBook':
      case 'secondBook': {
        const id = completion.targetId ?? '';
        const condition =
          conditionUpdates.get(id) ?? dataset.conditions.find((entry) => entry.id === id);
        if (!condition) throw new RangeError('Unknown condition');
        conditionUpdates.set(id, {
          ...condition,
          ...mergedBook(bookOf(condition), incoming.value, replace),
        });
        break;
      }
      case 'questionnaire': {
        if (completion.targetId === null) {
          newQuestionnaires.push({
            id: allocateQuestionnaireId(),
            childId: completion.childId,
            sessionId: null,
            type: 'CDI-III',
            version: null,
            status: 'completed',
            completedOn: null,
            vocabularyScore: null,
            grammaticalComplexityScore: null,
            languageUseScore: null,
          });
        } else {
          const id = completion.targetId;
          const questionnaire = dataset.questionnaires.find((entry) => entry.id === id);
          if (!questionnaire) throw new RangeError('Unknown questionnaire');
          // רק המצב משתנה: תאריך וציונים אינם מומצאים.
          questionnaireUpdates.set(id, { ...questionnaire, status: 'completed' });
        }
        break;
      }
    }
  }

  const updatedIds = [
    ...participantUpdates.keys(),
    ...sessionUpdates.keys(),
    ...conditionUpdates.keys(),
    ...questionnaireUpdates.keys(),
  ];
  const expectedVersions: Record<string, number> = { ...changes.expectedVersions };
  for (const id of updatedIds) expectedVersions[id] = versionOf(options.versions, id);

  return {
    changes: {
      ...changes,
      participants: [...(changes.participants ?? []), ...participantUpdates.values()],
      sessions: [...(changes.sessions ?? []), ...sessionUpdates.values()],
      conditions: [...(changes.conditions ?? []), ...conditionUpdates.values()],
      questionnaires: [
        ...(changes.questionnaires ?? []),
        ...questionnaireUpdates.values(),
        ...newQuestionnaires,
      ],
      expectedVersions,
    },
    createdCount: created.importedCount,
    completedParticipants: new Set(applied.map((completion) => completion.childId)).size,
    filledFields: applied.filter((completion) => completion.kind === 'fill').length,
    replaced: applied.filter((completion) => completion.kind === 'conflict'),
  };
}
