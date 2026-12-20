import { z } from 'zod';
import type {
  AoiAnnotationStatus,
  ClassificationStatus,
  ConditionType,
  CounterbalancingOrder,
  DataOrigin,
  ExperimentalCondition,
  InterruptionReason,
  IsoDate,
  MappingStatus,
  MembershipStatus,
  H3Decision,
  H3DecisionOutcome,
  H3DecisionReason,
  OpenAtMiddle,
  PageTurnCoding,
  PageTurnDirection,
  Participant,
  ParticipantStatus,
  ParticipationStatus,
  PrintedLanguage,
  QualityFlag,
  QualityReviewStatus,
  Questionnaire,
  QuestionnaireStatus,
  Recording,
  RecordingAvailability,
  ReferenceImage,
  ReferenceImageKind,
  ResearchTask,
  Session,
  SessionCompletionReason,
  SessionStatus,
  Sex,
  SpreadSegment,
  StartCaptured,
  StimulusEdition,
  Story,
  StudyDataset,
  StudyRole,
  TaskCategory,
  TaskStatus,
  TurnAssistance,
  WriteEntity,
} from '../models';
import { toIsoDate } from '../utils/dates';
import { AccessError } from './AccessError';

/*
 * שורות המסד (supabase/migrations) והמרתן למודל של האפליקציה (src/models).
 * כל שורה נבדקת מול סכמה: ערך שאינו תואם את אוצר המילים המוכר אינו "מתוקן" ואינו
 * מושמט – הטעינה נכשלת, והמשתמש רואה הודעת שגיאה. המיפוי מתועד ב-docs/database-schema.md.
 */

/** אוצר מילים סגור. `Record<T, true>` מבטיח שהרשימה תואמת בדיוק את טיפוס המודל. */
function vocabulary<T extends string>(values: Record<T, true>) {
  const allowed = new Set<string>(Object.keys(values));
  return z.custom<T>((value) => typeof value === 'string' && allowed.has(value));
}

const studyRole = vocabulary<StudyRole>({ admin: true, researcher: true, viewer: true });
const membershipStatus = vocabulary<MembershipStatus>({ active: true, suspended: true });
const dataOrigin = vocabulary<DataOrigin>({ synthetic: true, imported: true, study: true });
const participantStatus = vocabulary<ParticipantStatus>({
  registered: true,
  active: true,
  completed: true,
  withdrawn: true,
});
const sex = vocabulary<Sex>({ male: true, female: true, unknown: true });
const participation = vocabulary<ParticipationStatus>({
  unknown: true,
  none: true,
  partial: true,
  full: true,
});
const interruptionReason = vocabulary<InterruptionReason>({
  refused_glasses: true,
  removed_glasses: true,
  child_distress: true,
  child_fatigue: true,
  loss_of_interest: true,
  caregiver_request: true,
  technical_failure: true,
  time_limit: true,
  other: true,
});
const sessionStatus = vocabulary<SessionStatus>({ scheduled: true, completed: true, cancelled: true });
const completionReason = vocabulary<SessionCompletionReason>({
  protocol_completed: true,
  ended_early: true,
  not_started: true,
  no_show: true,
  illness: true,
  family_cancelled: true,
  lab_cancelled: true,
});
const counterbalancingOrder = vocabulary<CounterbalancingOrder>({ A: true, B: true, C: true, D: true });
const conditionType = vocabulary<ConditionType>({ fictional_script: true, hebrew: true, english: true });
const printedLanguage = vocabulary<PrintedLanguage>({
  fictional_script: true,
  hebrew: true,
  english: true,
});
const classificationStatus = vocabulary<ClassificationStatus>({
  pending: true,
  verified: true,
  test_clip: true,
  cannot_determine: true,
});
const availability = vocabulary<RecordingAvailability>({
  available: true,
  pending_transfer: true,
  missing: true,
  corrupted: true,
});
const qualityReview = vocabulary<QualityReviewStatus>({
  not_reviewed: true,
  approved: true,
  requires_review: true,
  unusable: true,
});
const mappingStatus = vocabulary<MappingStatus>({
  not_started: true,
  in_progress: true,
  completed: true,
  failed: true,
  not_applicable: true,
});
const aoiStatus = vocabulary<AoiAnnotationStatus>({
  not_started: true,
  in_progress: true,
  completed: true,
  not_applicable: true,
});
const qualityFlag = vocabulary<QualityFlag>({
  glasses_removed: true,
  book_partially_visible: true,
  tracking_interrupted: true,
  incomplete_reading: true,
  manual_review_required: true,
  poor_calibration: true,
  gaze_data_loss: true,
  glasses_displaced: true,
  scene_camera_obstructed: true,
  book_out_of_view: true,
  recording_interrupted: true,
  short_duration: true,
  other: true,
});
const questionnaireStatus = vocabulary<QuestionnaireStatus>({
  not_sent: true,
  sent: true,
  completed: true,
});
const taskCategory = vocabulary<TaskCategory>({
  recruitment: true,
  sessions: true,
  questionnaires: true,
  quality_review: true,
  mapping: true,
});
const taskStatus = vocabulary<TaskStatus>({ open: true, in_progress: true, done: true });
const pageTurnDirection = vocabulary<PageTurnDirection>({
  left_to_right: true,
  right_to_left: true,
  no_turn: true,
  assisted: true,
  unclear: true,
});
const openAtMiddle = vocabulary<OpenAtMiddle>({ yes: true, no: true, unknown: true });
const startCaptured = vocabulary<StartCaptured>({ yes: true, no: true, unknown: true });
const turnAssistance = vocabulary<TurnAssistance>({ independent: true, assisted: true, unknown: true });
const h3Outcome = vocabulary<H3DecisionOutcome>({ approved: true, excluded: true });
const h3Reason = vocabulary<H3DecisionReason>({
  first_observed_turn: true,
  start_verified: true,
  presentation_verified: true,
  first_independent_after_assisted: true,
  consensus_review: true,
  protocol_session: true,
  protocol_deviation: true,
  video_insufficient: true,
  other: true,
});

const referenceImageKind = vocabulary<ReferenceImageKind>({ cover: true, title: true, spread: true });

const id = z.string().min(1);
const version = z.number().int().positive();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** PostgREST מחזיר `numeric` כמספר; מחרוזת מספרית מתקבלת גם היא. `null` נשאר `null`. */
const nullableNumber = z
  .union([z.number(), z.string(), z.null()])
  .transform((value, context) => {
    if (value === null) return null;
    const number = typeof value === 'number' ? value : Number(value);
    if (value === '' || !Number.isFinite(number)) {
      context.addIssue({ code: 'custom', message: 'not a finite number' });
      return z.NEVER;
    }
    return number;
  });

/** חותמת זמן (`timestamptz`) כפי שהוחזרה. ערך שאינו מועד תקין – מבנה לא צפוי. */
const timestamp = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()));

/** חותמת זמן של העברה לארכיון → תאריך (לפי אזור הזמן של המשתמש). */
const archivedOn = z
  .string()
  .nullable()
  .transform((value, context): IsoDate | null => {
    if (value === null) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      context.addIssue({ code: 'custom', message: 'not a timestamp' });
      return z.NEVER;
    }
    return toIsoDate(date);
  });

// ---------------------------------------------------------------------------
// עמודות שנבחרות מכל טבלה. אין לבחור `*`: רק העמודות שהמודל צריך יוצאות מהמסד.
// ---------------------------------------------------------------------------

export const COLUMNS = {
  ownMemberships: 'id, study_id, role, status, researcher_code',
  membershipCheck: 'id, role, status',
  studyMembers: 'id, researcher_code, status',
  studies: 'id, name, data_origin, archived_at',
  stories: 'id, code, title_he, title_en',
  participants:
    'id, role, participant_code, dyad_code, family_code, sex, language_exposure, status, registered_on, archived_at, version',
  sessions:
    'id, participant_id, sequence_number, status, experiment_date, age_months, researcher_member_id, protocol_version, assigned_order, participation, completion_reason, interruption_reasons, archived_at, version',
  conditions:
    'id, session_id, condition_type, story_id, printed_language, presentation_order, participation, spreads_presented, interruption_reason, version',
  recordings:
    'id, session_id, condition_id, pupil_cloud_recording_id, duration_seconds, recorded_at, availability, quality_review, mapping_status, aoi_status, quality_flags, classification_status, observed_story_id, observed_printed_language, archived_at, version',
  questionnaires:
    'id, participant_id, session_id, questionnaire_type, questionnaire_version, status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score, archived_at, version',
  tasks:
    'id, title, category, status, due_on, assignee_member_id, participant_id, recording_id, archived_at, version',
  pageTurnCodings:
    'id, condition_id, recording_id, direction, presented_open_at_middle, first_turn_time_ms, start_captured, assistance, coder_member_id, coding_version, coded_on, reviewed_at, archived_at, version',
  h3Decisions:
    'id, participant_id, outcome, coding_id, reason, decided_by_member_id, decided_at, archived_at, version',
  stimulusEditions: 'id, story_id, printed_language, edition_code, archived_at, version',
  referenceImages:
    'id, edition_id, sequence_position, image_kind, revision, content_sha256, width_px, height_px, byte_size, page_label, version',
  spreadSegments:
    'id, recording_id, reference_image_id, start_ms, end_ms, timebase, reviewer_member_id, reviewed_at, archived_at, version',
} as const;

/** הטבלאות שהאפליקציה כותבת אליהן, והעמודות שנקראות מכל אחת. */
export const WRITABLE_TABLES = {
  participants: COLUMNS.participants,
  sessions: COLUMNS.sessions,
  experimental_conditions: COLUMNS.conditions,
  recordings: COLUMNS.recordings,
  questionnaires: COLUMNS.questionnaires,
  tasks: COLUMNS.tasks,
  page_turn_codings: COLUMNS.pageTurnCodings,
  h3_decisions: COLUMNS.h3Decisions,
  stimulus_editions: COLUMNS.stimulusEditions,
  reference_images: COLUMNS.referenceImages,
  spread_segments: COLUMNS.spreadSegments,
} as const;

export type WritableTable = keyof typeof WRITABLE_TABLES;

/** הטבלה של כל סוג רשומה. */
export const ENTITY_TABLES = {
  participant: 'participants',
  session: 'sessions',
  condition: 'experimental_conditions',
  recording: 'recordings',
  questionnaire: 'questionnaires',
  task: 'tasks',
  pageTurnCoding: 'page_turn_codings',
  h3Decision: 'h3_decisions',
  stimulusEdition: 'stimulus_editions',
  referenceImage: 'reference_images',
  spreadSegment: 'spread_segments',
} as const satisfies Record<WriteEntity, WritableTable>;

/** עמודות יומן הביקורת שהאפליקציה קוראת (ללא `details`). */
export const AUDIT_COLUMNS = 'occurred_at, actor_id, action, changed_columns, record_version';

export const auditRow = z.object({
  occurred_at: z.string(),
  actor_id: z.string().nullable(),
  action: z.enum(['insert', 'update', 'archive', 'restore', 'delete']),
  changed_columns: z.array(z.string()).nullable(),
  record_version: z.number().int().nullable(),
});

export const memberUserRow = z.object({
  user_id: z.string(),
  researcher_code: z.string().nullable(),
});

/** עמודות ניהול שאינן מוצגות בהיסטוריה. */
const BOOKKEEPING_COLUMNS = new Set([
  'id',
  'study_id',
  'version',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  'archived_by',
]);

/** שמות העמודות של הקלטה לפי שמות השדות במודל. */
const RECORDING_FIELDS: Readonly<Record<string, string>> = {
  session_id: 'sessionId',
  condition_id: 'conditionId',
  pupil_cloud_recording_id: 'pupilCloudId',
  duration_seconds: 'durationSeconds',
  availability: 'availability',
  quality_review: 'qualityReview',
  mapping_status: 'mapping',
  aoi_status: 'aoiAnnotation',
  quality_flags: 'qualityFlags',
  classification_status: 'classificationStatus',
  observed_story_id: 'observedStoryId',
  observed_printed_language: 'observedPrintedLanguage',
  archived_at: 'archivedAt',
};

/**
 * ממיר שמות עמודות שהשתנו לשמות השדות במודל. עמודות ניהול מושמטות. בהקלטות השמות
 * ממופים במלואם; בשאר הרשומות נשמר שם העמודה.
 */
export function toHistoryFields(entity: WriteEntity, columns: readonly string[] | null): string[] {
  return (columns ?? [])
    .filter((column) => !BOOKKEEPING_COLUMNS.has(column))
    .map((column) => (entity === 'recording' ? (RECORDING_FIELDS[column] ?? column) : column));
}

export const membershipRow = z.object({
  id,
  study_id: id,
  role: studyRole,
  status: membershipStatus,
  researcher_code: z.string().nullable(),
});

export const membershipCheckRow = z.object({ id, role: studyRole, status: membershipStatus });

export const studyRow = z.object({
  id,
  name: z.string(),
  data_origin: dataOrigin,
  archived_at: z.string().nullable(),
});

const studyMemberRow = z.object({
  id,
  researcher_code: z.string().nullable(),
  status: membershipStatus,
});

const storyRow = z.object({ id, code: z.string(), title_he: z.string(), title_en: z.string() });

const participantRow = z.object({
  id,
  role: z.enum(['child', 'caregiver']),
  participant_code: z.string().nullable(),
  dyad_code: z.string(),
  family_code: z.string().nullable(),
  sex: sex.nullable(),
  language_exposure: z
    .array(z.strictObject({ language: z.string(), percent: z.number().nullable() }))
    .nullable(),
  status: participantStatus,
  registered_on: isoDate.nullable(),
  archived_at: archivedOn,
  version,
});

const sessionRow = z.object({
  id,
  participant_id: id,
  sequence_number: z.number().int(),
  status: sessionStatus,
  experiment_date: isoDate.nullable(),
  age_months: nullableNumber,
  researcher_member_id: z.string().nullable(),
  protocol_version: z.string().nullable(),
  assigned_order: counterbalancingOrder.nullable(),
  participation,
  completion_reason: completionReason.nullable(),
  interruption_reasons: z.array(interruptionReason),
  archived_at: z.string().nullable(),
  version,
});

const conditionRow = z.object({
  id,
  session_id: id,
  condition_type: conditionType,
  story_id: z.string().nullable(),
  printed_language: printedLanguage.nullable(),
  presentation_order: z.number().int().nullable(),
  participation,
  spreads_presented: z.number().int().nullable(),
  interruption_reason: interruptionReason.nullable(),
  version,
});

const recordingRow = z.object({
  id,
  session_id: id,
  condition_id: z.string().nullable(),
  pupil_cloud_recording_id: z.string().nullable(),
  duration_seconds: nullableNumber,
  recorded_at: z.string().nullable(),
  availability,
  quality_review: qualityReview,
  mapping_status: mappingStatus,
  aoi_status: aoiStatus,
  quality_flags: z.array(qualityFlag),
  classification_status: classificationStatus,
  observed_story_id: z.string().nullable(),
  observed_printed_language: printedLanguage.nullable(),
  archived_at: z.string().nullable(),
  version,
});

const questionnaireRow = z.object({
  id,
  participant_id: id,
  session_id: z.string().nullable(),
  questionnaire_type: z.literal('CDI-III'),
  questionnaire_version: z.string().nullable(),
  status: questionnaireStatus,
  completed_on: isoDate.nullable(),
  vocabulary_score: nullableNumber,
  grammatical_complexity_score: nullableNumber,
  language_use_score: nullableNumber,
  archived_at: z.string().nullable(),
  version,
});

const taskRow = z.object({
  id,
  title: z.string(),
  category: taskCategory,
  status: taskStatus,
  due_on: isoDate.nullable(),
  assignee_member_id: z.string().nullable(),
  participant_id: z.string().nullable(),
  recording_id: z.string().nullable(),
  archived_at: z.string().nullable(),
  version,
});

const pageTurnCodingRow = z.object({
  id,
  condition_id: id,
  recording_id: z.string().nullable(),
  direction: pageTurnDirection,
  presented_open_at_middle: openAtMiddle,
  first_turn_time_ms: z.number().int().nonnegative().nullable(),
  start_captured: startCaptured.nullable(),
  assistance: turnAssistance.nullable(),
  coder_member_id: id,
  coding_version: z.string().min(1),
  coded_on: isoDate,
  reviewed_at: timestamp.nullable(),
  archived_at: archivedOn,
  version,
});

const h3DecisionRow = z.object({
  id,
  participant_id: id,
  outcome: h3Outcome,
  coding_id: z.string().nullable(),
  reason: h3Reason.nullable(),
  decided_by_member_id: id,
  decided_at: timestamp,
  archived_at: archivedOn,
  version,
});

const stimulusEditionRow = z.object({
  id,
  story_id: z.string().nullable(),
  printed_language: printedLanguage,
  edition_code: z.string().min(1),
  archived_at: archivedOn,
  version,
});

const referenceImageRow = z.object({
  id,
  edition_id: id,
  sequence_position: z.number().int().positive(),
  image_kind: referenceImageKind,
  revision: z.number().int().positive(),
  content_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  width_px: z.number().int().positive(),
  height_px: z.number().int().positive(),
  byte_size: z.number().int().positive(),
  page_label: z.string().nullable(),
  version,
});

const spreadSegmentRow = z.object({
  id,
  recording_id: id,
  reference_image_id: id,
  start_ms: z.number().int().nonnegative(),
  end_ms: z.number().int().positive(),
  timebase: z.literal('scene_video_ms'),
  reviewer_member_id: id,
  reviewed_at: timestamp,
  archived_at: archivedOn,
  version,
});

/** בודק את השורות מול הסכמה. כישלון – `AccessError('unexpected')`, ללא ציטוט ערכים. */
export function parseRows<T extends z.ZodType>(schema: T, data: unknown, table: string): z.output<T>[] {
  const result = z.array(schema).safeParse(data);
  if (!result.success) {
    throw new AccessError('unexpected', `Unexpected row structure in ${table}`);
  }
  return result.data;
}

/** הנתונים הגולמיים של מחקר אחד, כפי שנקראו מהמסד. */
export interface StudyRows {
  study: z.output<typeof studyRow>;
  members: unknown;
  stories: unknown;
  participants: unknown;
  sessions: unknown;
  conditions: unknown;
  recordings: unknown;
  questionnaires: unknown;
  tasks: unknown;
  pageTurnCodings: unknown;
  h3Decisions: unknown;
  stimulusEditions: unknown;
  referenceImages: unknown;
  spreadSegments: unknown;
}

function mapParticipant(row: z.output<typeof participantRow>): Participant {
  const base = {
    id: row.id,
    dyadId: row.dyad_code,
    familyId: row.family_code,
    status: row.status,
    registeredOn: row.registered_on,
    archivedOn: row.archived_at,
  };
  if (row.role === 'caregiver') return { ...base, role: 'caregiver' };
  // אילוצי המסד מחייבים קוד, מין ורשימת חשיפה לילד/ה; היעדרם מעיד על מבנה לא צפוי.
  if (row.participant_code === null || row.sex === null || row.language_exposure === null) {
    throw new AccessError('unexpected', 'Child record without code, sex or language exposure');
  }
  return {
    ...base,
    role: 'child',
    code: row.participant_code,
    sex: row.sex,
    languageExposure: row.language_exposure.map((entry) => ({
      language: entry.language,
      percent: entry.percent,
    })),
  };
}

/** מילונים לתרגום ערכי המודל בחזרה לשורות המסד בעת כתיבה. */
export interface WriteLookups {
  /** קוד סיפור → מזהה השורה בקטלוג. */
  storyIdsByCode: ReadonlyMap<string, string>;
  /** קוד חוקר/ת → מזהה החברות במחקר. */
  memberIdsByCode: ReadonlyMap<string, string>;
  /** מזהי החברות במחקר (לחבר/ת צוות ללא קוד, שמוצג לפי מזהה החברות). */
  memberIds: ReadonlySet<string>;
  /** מזהי הרשומות הקיימות (כולל רשומות בארכיון), כדי שרשומה קיימת לא תיווצר מחדש. */
  recordIds: ReadonlySet<string>;
}

/** תוצאת המיפוי של מחקר אחד: הנתונים, הגרסאות והמילונים לכתיבה. */
export interface MappedStudy {
  dataset: StudyDataset;
  versions: Record<string, number>;
  /** קודי החוקרים הפעילים במחקר, ממוינים. */
  researcherCodes: string[];
  lookups: WriteLookups;
}

/**
 * ממיר את שורות המסד למערך הנתונים של האפליקציה.
 *
 * - המזהים הפנימיים הם מזהי ה-UUID של המסד.
 * - `storyId` הוא קוד הסיפור בקטלוג (`stories.code`), לא מזהה השורה.
 * - `researcherId` ו-`assigneeId` הם קוד החוקר/ת (`study_members.researcher_code`); לחבר
 *   צוות ללא קוד – מזהה החברות, כדי שהקישור לא יאבד.
 * - מודל האפליקציה מכיר ארכיון של נבדקים ושל קידודי דפדוף. מפגשים, הקלטות, שאלונים
 *   ומשימות שהועברו לארכיון במסד אינם נטענים (וגם התנאים, ההקלטות וקידודי הדפדוף של
 *   מפגש בארכיון). קידוד בארכיון נטען עם `archivedOn`: הוא נשאר עדות לקידוד שבוטל.
 * - `coderId` של קידוד דפדוף ו-`decidedBy` של הכרעת H3 הם קוד החוקר/ת, כמו `researcherId`.
 * - הכרעות H3 בארכיון נטענות עם `archivedOn`, כמו קידודים.
 * - ספריית הגירויים (מיגרציה 0011) נטענת במלואה: מהדורות בארכיון עם `archivedOn`, וכל
 *   הגרסאות של תמונות הייחוס. מקטעי ציר הכפולות נטענים להקלטות שנטענו, ומקטע בארכיון
 *   עם `archivedOn`. `reviewerId` של מקטע הוא קוד החוקר/ת.
 * - `versions` – הגרסה של כל רשומה שנטענה, לבקרת עריכה מקבילה.
 */
export function mapStudyRows(rows: StudyRows, asOf: IsoDate): MappedStudy {
  const memberRows = parseRows(studyMemberRow, rows.members, 'study_members');
  const researcherCodes = new Map(
    memberRows.map((member) => [member.id, member.researcher_code ?? member.id]),
  );
  const toResearcherCode = (memberId: string | null): string | null =>
    memberId === null ? null : (researcherCodes.get(memberId) ?? memberId);
  const versions: Record<string, number> = {};
  const recordIds = new Set<string>();
  const track = (row: { id: string; version: number }) => {
    versions[row.id] = row.version;
    recordIds.add(row.id);
  };

  const storyRows = parseRows(storyRow, rows.stories, 'stories');
  const storyCodes = new Map(storyRows.map((story) => [story.id, story.code]));
  const stories: Story[] = storyRows
    .map((story) => ({ id: story.code, titleHe: story.title_he, titleEn: story.title_en }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const participantRows = parseRows(participantRow, rows.participants, 'participants');
  participantRows.forEach(track);
  const participants = participantRows.map(mapParticipant);

  const allSessionRows = parseRows(sessionRow, rows.sessions, 'sessions');
  allSessionRows.forEach(track);
  const sessionRows = allSessionRows.filter((session) => session.archived_at === null);
  const sessionIds = new Set(sessionRows.map((session) => session.id));
  const sessions: Session[] = sessionRows.map((row) => ({
    id: row.id,
    childId: row.participant_id,
    sequence: row.sequence_number,
    status: row.status,
    experimentDate: row.experiment_date,
    ageMonths: row.age_months,
    researcherId: toResearcherCode(row.researcher_member_id),
    protocolVersion: row.protocol_version,
    assignedOrder: row.assigned_order,
    participation: row.participation,
    completionReason: row.completion_reason,
    interruptionReasons: row.interruption_reasons,
  }));

  const conditionRows = parseRows(conditionRow, rows.conditions, 'experimental_conditions');
  conditionRows.forEach(track);
  /** מזהה שורת סיפור ← קוד הסיפור בקטלוג. סיפור שלא נטען הוא תקלה, לא ערך חסר. */
  const storyCode = (storyRowId: string | null, entity: string): string | null => {
    if (storyRowId === null) return null;
    const code = storyCodes.get(storyRowId);
    if (code === undefined) {
      throw new AccessError('unexpected', `${entity} refers to a story that was not loaded`);
    }
    return code;
  };

  const conditions: ExperimentalCondition[] = conditionRows
    .filter((condition) => sessionIds.has(condition.session_id))
    .map((row) => {
      const storyId = storyCode(row.story_id, 'Condition');
      return {
        id: row.id,
        sessionId: row.session_id,
        type: row.condition_type,
        storyId,
        printedLanguage: row.printed_language,
        presentationOrder: row.presentation_order,
        participation: row.participation,
        spreadsPresented: row.spreads_presented,
        interruptionReason: row.interruption_reason,
      };
    });

  const recordingRows = parseRows(recordingRow, rows.recordings, 'recordings');
  recordingRows.forEach(track);
  const recordings: Recording[] = recordingRows
    .filter((recording) => recording.archived_at === null && sessionIds.has(recording.session_id))
    .map((row) => ({
      id: row.id,
      pupilCloudId: row.pupil_cloud_recording_id,
      sessionId: row.session_id,
      conditionId: row.condition_id,
      durationSeconds: row.duration_seconds,
      recordedAt: row.recorded_at,
      availability: row.availability,
      qualityReview: row.quality_review,
      mapping: row.mapping_status,
      aoiAnnotation: row.aoi_status,
      qualityFlags: row.quality_flags,
      classificationStatus: row.classification_status,
      observedStoryId: storyCode(row.observed_story_id, 'Recording'),
      observedPrintedLanguage: row.observed_printed_language,
    }));

  const questionnaireRows = parseRows(questionnaireRow, rows.questionnaires, 'questionnaires');
  questionnaireRows.forEach(track);
  const questionnaires: Questionnaire[] = questionnaireRows
    .filter((questionnaire) => questionnaire.archived_at === null)
    .map((row) => ({
      id: row.id,
      childId: row.participant_id,
      sessionId: row.session_id,
      type: row.questionnaire_type,
      version: row.questionnaire_version,
      status: row.status,
      completedOn: row.completed_on,
      vocabularyScore: row.vocabulary_score,
      grammaticalComplexityScore: row.grammatical_complexity_score,
      languageUseScore: row.language_use_score,
    }));

  const taskRows = parseRows(taskRow, rows.tasks, 'tasks');
  taskRows.forEach(track);
  const tasks: ResearchTask[] = taskRows
    .filter((task) => task.archived_at === null)
    .map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      status: row.status,
      dueOn: row.due_on,
      assigneeId: toResearcherCode(row.assignee_member_id),
      participantId: row.participant_id,
      recordingId: row.recording_id,
    }));

  const conditionIds = new Set(conditions.map((condition) => condition.id));
  const codingRows = parseRows(pageTurnCodingRow, rows.pageTurnCodings, 'page_turn_codings');
  codingRows.forEach(track);
  const pageTurnCodings: PageTurnCoding[] = codingRows
    .filter((coding) => conditionIds.has(coding.condition_id))
    .map((row) => ({
      id: row.id,
      conditionId: row.condition_id,
      recordingId: row.recording_id,
      direction: row.direction,
      presentedOpenAtMiddle: row.presented_open_at_middle,
      firstTurnTimeMs: row.first_turn_time_ms,
      startCaptured: row.start_captured,
      assistance: row.assistance,
      coderId: toResearcherCode(row.coder_member_id) ?? row.coder_member_id,
      codingVersion: row.coding_version,
      codedOn: row.coded_on,
      reviewedAt: row.reviewed_at,
      archivedOn: row.archived_at,
    }));

  const childIds = new Set(participants.filter((p) => p.role === 'child').map((p) => p.id));
  const decisionRows = parseRows(h3DecisionRow, rows.h3Decisions, 'h3_decisions');
  decisionRows.forEach(track);
  const h3Decisions: H3Decision[] = decisionRows
    .filter((decision) => childIds.has(decision.participant_id))
    .map((row) => ({
      id: row.id,
      childId: row.participant_id,
      outcome: row.outcome,
      codingId: row.coding_id,
      reason: row.reason,
      decidedBy: toResearcherCode(row.decided_by_member_id) ?? row.decided_by_member_id,
      decidedAt: row.decided_at,
      archivedOn: row.archived_at,
    }));

  const editionRows = parseRows(stimulusEditionRow, rows.stimulusEditions, 'stimulus_editions');
  editionRows.forEach(track);
  const stimulusEditions: StimulusEdition[] = editionRows.map((row) => ({
    id: row.id,
    storyId: storyCode(row.story_id, 'Edition'),
    printedLanguage: row.printed_language,
    editionCode: row.edition_code,
    archivedOn: row.archived_at,
  }));

  const editionIds = new Set(stimulusEditions.map((edition) => edition.id));
  const imageRows = parseRows(referenceImageRow, rows.referenceImages, 'reference_images');
  imageRows.forEach(track);
  const referenceImages: ReferenceImage[] = imageRows
    .filter((image) => editionIds.has(image.edition_id))
    .map((row) => ({
      id: row.id,
      editionId: row.edition_id,
      sequence: row.sequence_position,
      kind: row.image_kind,
      revision: row.revision,
      sha256: row.content_sha256,
      widthPx: row.width_px,
      heightPx: row.height_px,
      byteSize: row.byte_size,
      pageLabel: row.page_label,
    }));

  const loadedRecordingIds = new Set(recordings.map((recording) => recording.id));
  const imageIds = new Set(referenceImages.map((image) => image.id));
  const segmentRows = parseRows(spreadSegmentRow, rows.spreadSegments, 'spread_segments');
  segmentRows.forEach(track);
  const spreadSegments: SpreadSegment[] = segmentRows
    .filter(
      (segment) =>
        loadedRecordingIds.has(segment.recording_id) && imageIds.has(segment.reference_image_id),
    )
    .map((row) => ({
      id: row.id,
      recordingId: row.recording_id,
      referenceImageId: row.reference_image_id,
      startMs: row.start_ms,
      endMs: row.end_ms,
      timebase: row.timebase,
      reviewerId: toResearcherCode(row.reviewer_member_id) ?? row.reviewer_member_id,
      reviewedAt: row.reviewed_at,
      archivedOn: row.archived_at,
    }));

  const memberIdsByCode = new Map<string, string>();
  for (const member of memberRows) {
    if (member.researcher_code !== null) memberIdsByCode.set(member.researcher_code, member.id);
  }

  return {
    dataset: {
      origin: rows.study.data_origin,
      asOf,
      stories,
      participants,
      sessions,
      conditions,
      recordings,
      questionnaires,
      tasks,
      pageTurnCodings,
      h3Decisions,
      stimulusEditions,
      referenceImages,
      spreadSegments,
    },
    versions,
    researcherCodes: memberRows
      .filter((member) => member.status === 'active' && member.researcher_code !== null)
      .map((member) => member.researcher_code ?? '')
      .sort((a, b) => a.localeCompare(b)),
    lookups: {
      storyIdsByCode: new Map(storyRows.map((story) => [story.code, story.id])),
      memberIdsByCode,
      memberIds: new Set(memberRows.map((member) => member.id)),
      recordIds,
    },
  };
}

/** הנתונים בלבד. */
export function mapStudyDataset(rows: StudyRows, asOf: IsoDate): StudyDataset {
  return mapStudyRows(rows, asOf).dataset;
}
