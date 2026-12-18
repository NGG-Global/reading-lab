import { z } from 'zod';
import type {
  AoiAnnotationStatus,
  ConditionType,
  CounterbalancingOrder,
  DataOrigin,
  ExperimentalCondition,
  InterruptionReason,
  IsoDate,
  MappingStatus,
  MembershipStatus,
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
  ResearchTask,
  Session,
  SessionCompletionReason,
  SessionStatus,
  Sex,
  Story,
  StudyDataset,
  StudyRole,
  TaskCategory,
  TaskStatus,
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

const id = z.string().min(1);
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
  studyMembers: 'id, researcher_code',
  studies: 'id, name, data_origin, archived_at',
  stories: 'id, code, title_he, title_en',
  participants:
    'id, role, participant_code, dyad_code, family_code, sex, language_exposure, status, registered_on, archived_at',
  sessions:
    'id, participant_id, sequence_number, status, experiment_date, age_months, researcher_member_id, protocol_version, assigned_order, participation, completion_reason, interruption_reasons, archived_at',
  conditions:
    'id, session_id, condition_type, story_id, printed_language, presentation_order, participation, spreads_presented, interruption_reason',
  recordings:
    'id, session_id, condition_id, pupil_cloud_recording_id, duration_seconds, availability, quality_review, mapping_status, aoi_status, quality_flags, archived_at',
  questionnaires:
    'id, participant_id, session_id, questionnaire_type, questionnaire_version, status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score, archived_at',
  tasks: 'id, title, category, status, due_on, archived_at',
} as const;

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

const studyMemberRow = z.object({ id, researcher_code: z.string().nullable() });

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
});

const recordingRow = z.object({
  id,
  session_id: id,
  condition_id: z.string().nullable(),
  pupil_cloud_recording_id: z.string().nullable(),
  duration_seconds: nullableNumber,
  availability,
  quality_review: qualityReview,
  mapping_status: mappingStatus,
  aoi_status: aoiStatus,
  quality_flags: z.array(qualityFlag),
  archived_at: z.string().nullable(),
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
});

const taskRow = z.object({
  id,
  title: z.string(),
  category: taskCategory,
  status: taskStatus,
  due_on: isoDate.nullable(),
  archived_at: z.string().nullable(),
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

/**
 * ממיר את שורות המסד למערך הנתונים של האפליקציה.
 *
 * - המזהים הפנימיים הם מזהי ה-UUID של המסד.
 * - `storyId` הוא קוד הסיפור בקטלוג (`stories.code`), לא מזהה השורה.
 * - `researcherId` הוא קוד החוקר/ת (`study_members.researcher_code`); לחבר צוות ללא
 *   קוד – מזהה החברות, כדי שהקישור לא יאבד.
 * - מודל האפליקציה מכיר ארכיון של נבדקים בלבד. מפגשים, הקלטות, שאלונים ומשימות
 *   שהועברו לארכיון במסד אינם נטענים (וגם התנאים וההקלטות של מפגש בארכיון).
 */
export function mapStudyDataset(rows: StudyRows, asOf: IsoDate): StudyDataset {
  const researcherCodes = new Map(
    parseRows(studyMemberRow, rows.members, 'study_members').map((member) => [
      member.id,
      member.researcher_code ?? member.id,
    ]),
  );

  const storyRows = parseRows(storyRow, rows.stories, 'stories');
  const storyCodes = new Map(storyRows.map((story) => [story.id, story.code]));
  const stories: Story[] = storyRows
    .map((story) => ({ id: story.code, titleHe: story.title_he, titleEn: story.title_en }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const participants = parseRows(participantRow, rows.participants, 'participants').map(
    mapParticipant,
  );

  const sessionRows = parseRows(sessionRow, rows.sessions, 'sessions').filter(
    (session) => session.archived_at === null,
  );
  const sessionIds = new Set(sessionRows.map((session) => session.id));
  const sessions: Session[] = sessionRows.map((row) => ({
    id: row.id,
    childId: row.participant_id,
    sequence: row.sequence_number,
    status: row.status,
    experimentDate: row.experiment_date,
    ageMonths: row.age_months,
    researcherId:
      row.researcher_member_id === null
        ? null
        : (researcherCodes.get(row.researcher_member_id) ?? row.researcher_member_id),
    protocolVersion: row.protocol_version,
    assignedOrder: row.assigned_order,
    participation: row.participation,
    completionReason: row.completion_reason,
    interruptionReasons: row.interruption_reasons,
  }));

  const conditions: ExperimentalCondition[] = parseRows(conditionRow, rows.conditions, 'experimental_conditions')
    .filter((condition) => sessionIds.has(condition.session_id))
    .map((row) => {
      let storyId: string | null = null;
      if (row.story_id !== null) {
        const code = storyCodes.get(row.story_id);
        if (code === undefined) {
          throw new AccessError('unexpected', 'Condition refers to a story that was not loaded');
        }
        storyId = code;
      }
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

  const recordings: Recording[] = parseRows(recordingRow, rows.recordings, 'recordings')
    .filter((recording) => recording.archived_at === null && sessionIds.has(recording.session_id))
    .map((row) => ({
      id: row.id,
      pupilCloudId: row.pupil_cloud_recording_id,
      sessionId: row.session_id,
      conditionId: row.condition_id,
      durationSeconds: row.duration_seconds,
      availability: row.availability,
      qualityReview: row.quality_review,
      mapping: row.mapping_status,
      aoiAnnotation: row.aoi_status,
      qualityFlags: row.quality_flags,
    }));

  const questionnaires: Questionnaire[] = parseRows(questionnaireRow, rows.questionnaires, 'questionnaires')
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

  const tasks: ResearchTask[] = parseRows(taskRow, rows.tasks, 'tasks')
    .filter((task) => task.archived_at === null)
    .map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      status: row.status,
      dueOn: row.due_on,
    }));

  return {
    origin: rows.study.data_origin,
    asOf,
    stories,
    participants,
    sessions,
    conditions,
    recordings,
    questionnaires,
    tasks,
  };
}
