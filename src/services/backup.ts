import { z } from 'zod';
import type { BackupErrorCode, DataIssue, StudyDataset } from '../models';
import { RECORDED_AT_PATTERN, recordedAtInstant } from '../utils/researchTime';
import { validateDataset } from './datasetValidation';
import { isConsistentClassification } from './recordingClassification';
import {
  EDITION_CODE_PATTERN,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_SIDE_PX,
  MAX_SEGMENT_TIME_MS,
  MAX_SEQUENCE_POSITION,
  PAGE_LABEL_PATTERN,
} from './stimulusRules';
import type { ExportFile } from './exportCsv';

export const BACKUP_FORMAT = 'reading-lab-backup';
/**
 * גרסת מבנה הגיבוי. יש להעלות אותה בכל שינוי שאינו תואם לאחור במודל הנתונים.
 * גרסה 2: משימות כוללות קישור לחוקר/ת, לנבדק/ת ולהקלטה.
 * גרסה 3: להקלטה מועד התחלה מקורי (`recordedAt`).
 * גרסה 4: קידודי הדפדוף הראשון (`pageTurnCodings`, השערה H3).
 * גרסה 5: סקירת הסיווג של הקלטות (שלב 10B.1).
 * גרסה 6: תצפית דפדוף בגרסת קידוד 2 (תחילת ההצגה, סיוע, מועד סקירה) והכרעות H3
 * (`h3Decisions`, שלב 10C).
 * גרסה 7: ספריית הגירויים – מהדורות, גרסאות של תמונות ייחוס (מטא-נתונים וגיבוב בלבד)
 * ומקטעי ציר הכפולות (שלב 12). התמונות עצמן אינן נכללות בגיבוי לעולם.
 * קבצים בגרסאות 1–6 עדיין משוחזרים: משימות גרסה 1 ללא קישורים, הקלטות גרסאות 1–2
 * ללא מועד התחלה (`null`), הקלטות עד גרסה 4 ממתינות לסיווג, קידודים עד גרסה 5 בלי
 * השדות החדשים (`null`) ובלי הכרעות H3, ועד גרסה 6 בלי ספריית גירויים – דבר אינו מנוחש.
 */
export const BACKUP_SCHEMA_VERSION = 7;
/** גודל מרבי של קובץ גיבוי לשחזור (בתווים). מגן על הדפדפן מפני קובץ חריג. */
export const MAX_BACKUP_LENGTH = 5 * 1024 * 1024;

const id = z.string().min(1).max(64);
const shortText = z.string().max(64);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const participationStatus = z.enum(['unknown', 'none', 'partial', 'full']);
const interruptionReason = z.enum([
  'refused_glasses',
  'removed_glasses',
  'child_distress',
  'child_fatigue',
  'loss_of_interest',
  'caregiver_request',
  'technical_failure',
  'time_limit',
  'other',
]);
const participantStatus = z.enum(['registered', 'active', 'completed', 'withdrawn']);

/**
 * המבנה המותר של מערך הנתונים. כל אובייקט מוגדר במדויק (`strictObject`): שדה שאינו
 * חלק מהמודל – שם, הערה, פרטי קשר – גורם לדחיית הקובץ ואינו נטען.
 */
const participantBase = {
  id,
  dyadId: id,
  familyId: z.nullable(id),
  status: participantStatus,
  registeredOn: z.nullable(isoDate),
  archivedOn: z.nullable(isoDate),
};

const datasetFields = {
  origin: z.enum(['synthetic', 'imported', 'study']),
  asOf: isoDate,
  stories: z.array(
    z.strictObject({ id, titleHe: z.string().max(120), titleEn: z.string().max(120) }),
  ),
  participants: z.array(
    z.discriminatedUnion('role', [
      z.strictObject({
        ...participantBase,
        role: z.literal('child'),
        code: id,
        sex: z.enum(['male', 'female', 'unknown']),
        languageExposure: z.array(
          z.strictObject({ language: z.string().min(1).max(16), percent: z.nullable(z.number()) }),
        ),
      }),
      z.strictObject({ ...participantBase, role: z.literal('caregiver') }),
    ]),
  ),
  sessions: z.array(
    z.strictObject({
      id,
      childId: id,
      sequence: z.number().int(),
      status: z.enum(['scheduled', 'completed', 'cancelled']),
      experimentDate: z.nullable(isoDate),
      ageMonths: z.nullable(z.number()),
      researcherId: z.nullable(shortText),
      protocolVersion: z.nullable(shortText),
      assignedOrder: z.nullable(z.enum(['A', 'B', 'C', 'D'])),
      participation: participationStatus,
      completionReason: z.nullable(
        z.enum([
          'protocol_completed',
          'ended_early',
          'not_started',
          'no_show',
          'illness',
          'family_cancelled',
          'lab_cancelled',
        ]),
      ),
      interruptionReasons: z.array(interruptionReason),
    }),
  ),
  conditions: z.array(
    z.strictObject({
      id,
      sessionId: id,
      type: z.enum(['fictional_script', 'hebrew', 'english']),
      storyId: z.nullable(id),
      printedLanguage: z.nullable(z.enum(['fictional_script', 'hebrew', 'english'])),
      presentationOrder: z.nullable(z.number()),
      participation: participationStatus,
      spreadsPresented: z.nullable(z.number()),
      interruptionReason: z.nullable(interruptionReason),
    }),
  ),
  questionnaires: z.array(
    z.strictObject({
      id,
      childId: id,
      sessionId: z.nullable(id),
      type: z.literal('CDI-III'),
      version: z.nullable(shortText),
      status: z.enum(['not_sent', 'sent', 'completed']),
      completedOn: z.nullable(isoDate),
      vocabularyScore: z.nullable(z.number()),
      grammaticalComplexityScore: z.nullable(z.number()),
      languageUseScore: z.nullable(z.number()),
    }),
  ),
};

const recordingBase = {
  id,
  pupilCloudId: z.nullable(shortText),
  sessionId: id,
  conditionId: z.nullable(id),
  durationSeconds: z.nullable(z.number()),
  availability: z.enum(['available', 'pending_transfer', 'missing', 'corrupted']),
  qualityReview: z.enum(['not_reviewed', 'approved', 'requires_review', 'unusable']),
  mapping: z.enum(['not_started', 'in_progress', 'completed', 'failed', 'not_applicable']),
  aoiAnnotation: z.enum(['not_started', 'in_progress', 'completed', 'not_applicable']),
  qualityFlags: z.array(
    z.enum([
      'short_duration',
      'glasses_removed',
      'glasses_displaced',
      'book_partially_visible',
      'book_out_of_view',
      'tracking_interrupted',
      'recording_interrupted',
      'incomplete_reading',
      'poor_calibration',
      'gaze_data_loss',
      'scene_camera_obstructed',
      'manual_review_required',
      'other',
    ]),
  ),
};

/** מועד ההתחלה המקורי (מגרסה 3), או `null`. */
const recordingWithStart = {
  ...recordingBase,
  // תבנית RFC 3339, ובנוסף מועד שקיים בלוח השנה (לא 30 בפברואר, לא 24:00).
  recordedAt: z.nullable(
    z
      .string()
      .max(40)
      .regex(RECORDED_AT_PATTERN)
      .refine((value) => recordedAtInstant(value) !== null),
  ),
};

/** בגרסאות 1–4 אין סקירת סיווג: בשחזור ההקלטה "ממתינה", ושום דבר אינו נחשב כנצפה. */
const UNREVIEWED = {
  classificationStatus: 'pending',
  observedStoryId: null,
  observedPrintedLanguage: null,
} as const;

const printedLanguageSchema = z.enum(['fictional_script', 'hebrew', 'english']);

/**
 * הקלטה בגרסה 5: כולל סקירת הסיווג (שלב 10B.1). הכללים של מיגרציה 0009 נבדקים גם
 * כאן, כדי שגיבוי לא ישחזר צירוף שהמסד היה דוחה.
 */
const recordingSchema = z
  .strictObject({
    ...recordingWithStart,
    classificationStatus: z.enum(['pending', 'verified', 'test_clip', 'cannot_determine']),
    observedStoryId: z.nullable(id),
    observedPrintedLanguage: z.nullable(printedLanguageSchema),
  })
  .refine(isConsistentClassification);

/** הקלטה בגרסאות 3–4: עם מועד התחלה, ללא סקירת סיווג. */
const recordingSchemaV3 = z
  .strictObject(recordingWithStart)
  .transform((recording) => ({ ...recording, ...UNREVIEWED }));

/** הקלטה בגרסאות 1–2: ללא מועד התחלה. בשחזור הוא `null` – לא מנוחש. */
const legacyRecordingSchema = z
  .strictObject(recordingBase)
  .transform((recording) => ({ ...recording, recordedAt: null, ...UNREVIEWED }));

const taskBase = {
  id,
  title: z.string().max(200),
  category: z.enum(['recruitment', 'sessions', 'questionnaires', 'quality_review', 'mapping']),
  status: z.enum(['open', 'in_progress', 'done']),
  dueOn: z.nullable(isoDate),
};

const linkedTaskSchema = z.strictObject({
  ...taskBase,
  assigneeId: z.nullable(shortText),
  participantId: z.nullable(id),
  recordingId: z.nullable(id),
});

/** מועד ב-RFC 3339 שקיים בלוח השנה. */
const instant = z
  .string()
  .max(40)
  .regex(RECORDED_AT_PATTERN)
  .refine((value) => recordedAtInstant(value) !== null);

const pageTurnCodingBase = {
  id,
  conditionId: id,
  recordingId: z.nullable(id),
  direction: z.enum(['left_to_right', 'right_to_left', 'no_turn', 'assisted', 'unclear']),
  presentedOpenAtMiddle: z.enum(['yes', 'no', 'unknown']),
  firstTurnTimeMs: z.nullable(z.number().int().nonnegative()),
  coderId: id,
  codingVersion: z.string().min(1).max(20),
  codedOn: isoDate,
  archivedOn: z.nullable(isoDate),
};

/**
 * קידוד בגרסה 6 של הגיבוי. הכלל של מיגרציה 0010 נבדק גם כאן: מגרסת קידוד 2 יש
 * תיעוד של תחילת ההצגה ושל הסיוע, והכיוון הוא פיזי בלבד (לא `assisted`).
 */
const pageTurnCodingSchema = z
  .strictObject({
    ...pageTurnCodingBase,
    startCaptured: z.nullable(z.enum(['yes', 'no', 'unknown'])),
    assistance: z.nullable(z.enum(['independent', 'assisted', 'unknown'])),
    reviewedAt: z.nullable(instant),
  })
  .refine(
    (coding) =>
      coding.codingVersion === '1' ||
      (coding.startCaptured !== null && coding.assistance !== null && coding.direction !== 'assisted'),
  );

/** קידוד בגרסאות 4–5 של הגיבוי: גרסת קידוד 1, ללא השדות של 10C (`null`). */
const pageTurnCodingSchemaV4 = z
  .strictObject(pageTurnCodingBase)
  .transform((coding) => ({ ...coding, startCaptured: null, assistance: null, reviewedAt: null }));

/** הכרעת H3. הכללים של מיגרציה 0010: אישור מצביע על תצפית, החרגה – עם נימוק ובלי תצפית. */
const h3DecisionSchema = z
  .strictObject({
    id,
    childId: id,
    outcome: z.enum(['approved', 'excluded']),
    codingId: z.nullable(id),
    reason: z.nullable(
      z.enum([
        'first_observed_turn',
        'start_verified',
        'presentation_verified',
        'first_independent_after_assisted',
        'consensus_review',
        'protocol_session',
        'protocol_deviation',
        'video_insufficient',
        'other',
      ]),
    ),
    decidedBy: id,
    decidedAt: instant,
    archivedOn: z.nullable(isoDate),
  })
  .refine((decision) =>
    decision.outcome === 'approved'
      ? decision.codingId !== null
      : decision.codingId === null && decision.reason !== null,
  );

const printedLanguage = z.enum(['fictional_script', 'hebrew', 'english']);

/** מהדורה. הכלל של מיגרציה 0011: סיפור חסר רק לספר בכתב המומצא. */
const stimulusEditionSchema = z
  .strictObject({
    id,
    storyId: z.nullable(id),
    printedLanguage,
    editionCode: z.string().regex(EDITION_CODE_PATTERN),
    archivedOn: z.nullable(isoDate),
  })
  .refine((edition) => edition.storyId !== null || edition.printedLanguage === 'fictional_script');

/** גרסה של תמונת ייחוס: מטא-נתונים וגיבוב בלבד, ללא התמונה וללא שם הקובץ. */
const referenceImageSchema = z.strictObject({
  id,
  editionId: id,
  sequence: z.number().int().min(1).max(MAX_SEQUENCE_POSITION),
  kind: z.enum(['cover', 'title', 'spread']),
  revision: z.number().int().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  widthPx: z.number().int().min(1).max(MAX_IMAGE_SIDE_PX),
  heightPx: z.number().int().min(1).max(MAX_IMAGE_SIDE_PX),
  byteSize: z.number().int().min(1).max(MAX_IMAGE_BYTES),
  pageLabel: z.nullable(z.string().regex(PAGE_LABEL_PATTERN)),
});

/** מקטע בציר הכפולות: מילישניות מתחילת הווידאו, וסוף אחרי ההתחלה. */
const spreadSegmentSchema = z
  .strictObject({
    id,
    recordingId: id,
    referenceImageId: id,
    startMs: z.number().int().min(0).max(MAX_SEGMENT_TIME_MS),
    endMs: z.number().int().min(1).max(MAX_SEGMENT_TIME_MS),
    timebase: z.literal('scene_video_ms'),
    reviewerId: id,
    reviewedAt: z.nullable(instant),
    archivedOn: z.nullable(isoDate),
  })
  .refine((segment) => segment.endMs > segment.startMs);

/** גרסאות 1–6 אינן כוללות ספריית גירויים: בשחזור הרשימות ריקות. */
function withoutStimuli<T extends object>(
  dataset: T,
): T & { stimulusEditions: []; referenceImages: []; spreadSegments: [] } {
  return { ...dataset, stimulusEditions: [], referenceImages: [], spreadSegments: [] };
}

/** גרסאות 1–3 אינן כוללות קידודי דפדוף: בשחזור הרשימה ריקה. */
function withoutCodings<T extends object>(dataset: T) {
  return withoutStimuli({ ...dataset, pageTurnCodings: [] as [], h3Decisions: [] as [] });
}

/** גרסאות 4–5 אינן כוללות הכרעות H3: בשחזור הרשימה ריקה. */
function withoutDecisions<T extends object>(dataset: T) {
  return withoutStimuli({ ...dataset, h3Decisions: [] as [] });
}

const datasetSchema = z.strictObject({
  ...datasetFields,
  recordings: z.array(recordingSchema),
  tasks: z.array(linkedTaskSchema),
  pageTurnCodings: z.array(pageTurnCodingSchema),
  h3Decisions: z.array(h3DecisionSchema),
  stimulusEditions: z.array(stimulusEditionSchema),
  referenceImages: z.array(referenceImageSchema),
  spreadSegments: z.array(spreadSegmentSchema),
}) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 6: ללא ספריית גירויים. */
const datasetSchemaV6 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchema),
    tasks: z.array(linkedTaskSchema),
    pageTurnCodings: z.array(pageTurnCodingSchema),
    h3Decisions: z.array(h3DecisionSchema),
  })
  .transform(withoutStimuli) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 5: קידודים בגרסת קידוד 1 בלבד, ללא הכרעות H3. */
const datasetSchemaV5 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchema),
    tasks: z.array(linkedTaskSchema),
    pageTurnCodings: z.array(pageTurnCodingSchemaV4),
  })
  .transform(withoutDecisions) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 4: הקלטות ללא סקירת סיווג. */
const datasetSchemaV4 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchemaV3),
    tasks: z.array(linkedTaskSchema),
    pageTurnCodings: z.array(pageTurnCodingSchemaV4),
  })
  .transform(withoutDecisions) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 3: ללא קידודי דפדוף. */
const datasetSchemaV3 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchemaV3),
    tasks: z.array(linkedTaskSchema),
  })
  .transform(withoutCodings) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 2: הקלטות ללא מועד התחלה. */
const datasetSchemaV2 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(legacyRecordingSchema),
    tasks: z.array(linkedTaskSchema),
  })
  .transform(withoutCodings) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 1: משימות ללא קישורים. בשחזור הקישורים ריקים (`null`) – לא מנוחשים. */
const datasetSchemaV1 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(legacyRecordingSchema),
    tasks: z.array(
      z.strictObject(taskBase).transform((task) => ({
        ...task,
        assigneeId: null,
        participantId: null,
        recordingId: null,
      })),
    ),
  })
  .transform(withoutCodings) satisfies z.ZodType<StudyDataset, unknown>;

const backupSchema = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(BACKUP_SCHEMA_VERSION),
  exportedAt: z.string().max(40),
  dataset: datasetSchema,
});

const backupSchemaV6 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(6),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV6,
});

const backupSchemaV5 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(5),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV5,
});

const backupSchemaV4 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(4),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV4,
});

const backupSchemaV3 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(3),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV3,
});

const backupSchemaV2 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(2),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV2,
});

const backupSchemaV1 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(1),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV1,
});

/** קובץ גיבוי מלא של מערך הנתונים. */
export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  /** מועד הייצוא, בתבנית ISO 8601. */
  exportedAt: string;
  dataset: StudyDataset;
}

export function createBackup(dataset: StudyDataset, exportedAt: Date): BackupFile {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: exportedAt.toISOString(),
    dataset,
  };
}

/** בונה קובץ גיבוי JSON להורדה. שם הקובץ כולל את תאריך הייצוא בלבד. */
export function buildBackupExport(dataset: StudyDataset, exportedAt: Date): ExportFile {
  return {
    filename: `reading-lab-backup-${exportedAt.toISOString().slice(0, 10)}.json`,
    mimeType: 'application/json',
    content: `${JSON.stringify(createBackup(dataset, exportedAt), null, 2)}\n`,
  };
}

export type BackupParseResult =
  | {
      ok: true;
      dataset: StudyDataset;
      exportedAt: string;
      /** ממצאי עקביות במערך המשוחזר. הם מדווחים בלבד ואינם מונעים שחזור. */
      issues: DataIssue[];
    }
  | {
      ok: false;
      error: BackupErrorCode;
      /** מיקומי השדות שנדחו, ללא ערכיהם. */
      paths: string[];
    };

function reject(error: BackupErrorCode, paths: string[] = []): BackupParseResult {
  return { ok: false, error, paths };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * קורא ובודק קובץ גיבוי. קובץ שאינו JSON תקין, שאינו גיבוי של המערכת, שגרסתו אינה
 * נתמכת או שמבנהו חורג מהמודל המותר נדחה במלואו – דבר אינו נטען חלקית.
 * הפונקציה אינה זורקת שגיאה ואינה משנה נתונים.
 */
export function parseBackup(text: string): BackupParseResult {
  if (text.length > MAX_BACKUP_LENGTH) return reject('too_large');

  let parsed: unknown;
  try {
    parsed = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text);
  } catch {
    return reject('not_json');
  }
  if (!isRecord(parsed) || parsed.format !== BACKUP_FORMAT) return reject('not_a_backup');
  const schemas = new Map<unknown, z.ZodType<{ dataset: StudyDataset; exportedAt: string }, unknown>>([
    [BACKUP_SCHEMA_VERSION, backupSchema],
    [6, backupSchemaV6],
    [5, backupSchemaV5],
    [4, backupSchemaV4],
    [3, backupSchemaV3],
    [2, backupSchemaV2],
    [1, backupSchemaV1],
  ]);
  const schema = schemas.get(parsed.schemaVersion);
  if (schema === undefined) return reject('unsupported_version');

  const result = schema.safeParse(parsed);
  if (!result.success) {
    // מדווחים מיקומים בלבד: ערכים שנדחו עלולים להכיל מידע שאינו מותר.
    const paths = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
    return reject('invalid_structure', paths.slice(0, 10));
  }

  const { dataset, exportedAt } = result.data;
  return { ok: true, dataset, exportedAt, issues: validateDataset(dataset) };
}
