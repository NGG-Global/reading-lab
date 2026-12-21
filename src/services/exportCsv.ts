import type { IsoDate, StudyDataset, Story } from '../models';
import {
  AOI_ANNOTATION_LABELS,
  CONDITION_TYPE_LABELS,
  getLanguageLabel,
  INTERRUPTION_REASON_LABELS,
  MAPPING_STATUS_LABELS,
  PARTICIPATION_STATUS_LABELS,
  PRINTED_LANGUAGE_LABELS,
  PUPIL_CLOUD_LINK_LABELS,
  QUALITY_FLAG_LABELS,
  QUALITY_REVIEW_LABELS,
  QUESTIONNAIRE_STATUS_LABELS,
  RECORDING_AVAILABILITY_LABELS,
  CLASSIFICATION_STATUS_LABELS,
  RESEARCH_STATUS_LABELS,
  SESSION_COMPLETION_REASON_LABELS,
  SESSION_STATUS_LABELS,
  SEX_LABELS,
} from '../utils/labels';
import { toCsv, type CsvCell } from './csv';
import { buildExperimentDates } from './experimentDate';
import { buildParticipantTableRows } from './participantTable';
import { listChildren } from './participants';
import type { RecordingRow } from './recordingTable';
import { CONDITION_TYPES } from './studyProtocol';

/** קובץ שנוצר בזיכרון הדפדפן להורדה. דבר אינו נשלח לשרת. */
export interface ExportFile {
  filename: string;
  mimeType: string;
  content: string;
}

export type CsvExportKind = 'participants' | 'sessions' | 'recordings' | 'questionnaires';

export const CSV_EXPORT_KINDS: readonly CsvExportKind[] = [
  'participants',
  'sessions',
  'recordings',
  'questionnaires',
];

interface CsvSheet {
  headers: string[];
  rows: CsvCell[][];
}

const LIST_SEPARATOR = '; ';

function storyTitle(stories: readonly Story[], storyId: string | null): string | null {
  if (storyId === null) return null;
  return stories.find((story) => story.id === storyId)?.titleHe ?? storyId;
}

/** סיכום נבדקים: שורה אחת לכל ילד/ה, כולל רשומות בארכיון. */
export function buildParticipantsSheet(dataset: StudyDataset): CsvSheet {
  return {
    headers: [
      'קוד נבדק',
      'מזהה פנימי',
      'קוד הצמד',
      'מזהה משפחה',
      'מין',
      'פרש/ה מהמחקר',
      'חשיפה לשפות',
      'מספר רשומות ניסוי',
      'תאריך הניסוי',
      'גיל בחודשים בניסוי',
      'מידת ההשתתפות בניסוי',
      'שאלון CDI-III',
      'סטטוס מחקרי',
      'תאריך ההעברה לארכיון',
    ],
    rows: buildParticipantTableRows(dataset).map((row) => {
      const { child } = row;
      const view = row.sessions.find((entry) => entry.session.id === row.relevantSessionId);
      const session = view?.session ?? null;
      return [
        child.code,
        child.id,
        child.dyadId,
        child.familyId,
        SEX_LABELS[child.sex],
        child.status === 'withdrawn' ? 'כן' : 'לא',
        child.languageExposure.length === 0
          ? null
          : child.languageExposure
              .map((entry) =>
                entry.percent === null
                  ? getLanguageLabel(entry.language)
                  : `${getLanguageLabel(entry.language)} ${String(entry.percent)}%`,
              )
              .join(LIST_SEPARATOR),
        row.sessions.length,
        view?.date.date ?? null,
        session?.ageMonths ?? null,
        session ? PARTICIPATION_STATUS_LABELS[session.participation] : null,
        row.questionnaire ? QUESTIONNAIRE_STATUS_LABELS[row.questionnaire.status] : 'אין רשומה',
        RESEARCH_STATUS_LABELS[row.researchStatus],
        child.archivedOn,
      ];
    }),
  };
}

/**
 * מפגשים: שורה אחת לכל מפגש, עם שלושת תנאי הניסוי שלו. תאריך הניסוי הוא תאריך
 * ההקלטה המוקדמת (`deriveExperimentDate`).
 */
export function buildSessionsSheet(dataset: StudyDataset): CsvSheet {
  const experimentDates = buildExperimentDates(dataset);
  const codeByChildId = new Map(
    listChildren(dataset.participants).map((child) => [child.id, child.code]),
  );
  const conditionHeaders = CONDITION_TYPES.flatMap((type) => {
    const label = CONDITION_TYPE_LABELS[type];
    return [
      `${label} – ספר`,
      `${label} – שפת ההדפסה`,
      `${label} – מקום בסדר ההצגה`,
      `${label} – השתתפות`,
      `${label} – כפולות שהוצגו`,
      `${label} – סיבת ההפסקה`,
    ];
  });

  return {
    headers: [
      'קוד נבדק',
      'מזהה מפגש',
      'מספר המפגש',
      'סטטוס הרשומה',
      'תאריך הניסוי',
      'גיל בחודשים',
      'מזהה חוקר/ת',
      'גרסת הפרוטוקול',
      'סדר האיזון שהוקצה',
      'השתתפות במפגש',
      'אופן סיום המפגש',
      'סיבות להפסקה',
      ...conditionHeaders,
    ],
    rows: dataset.sessions.map((session) => [
      codeByChildId.get(session.childId) ?? null,
      session.id,
      session.sequence,
      SESSION_STATUS_LABELS[session.status],
      experimentDates.get(session.id)?.date ?? null,
      session.ageMonths,
      session.researcherId,
      session.protocolVersion,
      session.assignedOrder,
      PARTICIPATION_STATUS_LABELS[session.participation],
      session.completionReason ? SESSION_COMPLETION_REASON_LABELS[session.completionReason] : null,
      session.interruptionReasons.length === 0
        ? null
        : session.interruptionReasons
            .map((reason) => INTERRUPTION_REASON_LABELS[reason])
            .join(LIST_SEPARATOR),
      ...CONDITION_TYPES.flatMap((type): CsvCell[] => {
        const condition = dataset.conditions.find(
          (candidate) => candidate.sessionId === session.id && candidate.type === type,
        );
        // תנאי שחסרה לו רשומה נכתב כתאים ריקים, ולא כ"ללא השתתפות".
        if (!condition) return [null, null, null, null, null, null];
        return [
          storyTitle(dataset.stories, condition.storyId),
          condition.printedLanguage ? PRINTED_LANGUAGE_LABELS[condition.printedLanguage] : null,
          condition.presentationOrder,
          PARTICIPATION_STATUS_LABELS[condition.participation],
          condition.spreadsPresented,
          condition.interruptionReason
            ? INTERRUPTION_REASON_LABELS[condition.interruptionReason]
            : null,
        ];
      }),
    ]),
  };
}

/** הקלטות: שורה אחת לכל הפניה להקלטה. */
export function buildRecordingsSheet(dataset: StudyDataset): CsvSheet {
  const codeByChildId = new Map(
    listChildren(dataset.participants).map((child) => [child.id, child.code]),
  );
  const childIdBySession = new Map(dataset.sessions.map((session) => [session.id, session.childId]));
  const conditionById = new Map(dataset.conditions.map((condition) => [condition.id, condition]));

  return {
    headers: [
      'קוד נבדק',
      'מזהה מפגש',
      'תנאי הניסוי',
      'מזהה הקלטה',
      'מזהה ב-Pupil Cloud',
      'משך (שניות)',
      'זמינות הקובץ',
      'בקרת איכות',
      'מיפוי',
      'סימון אזורי עניין',
      'הערות איכות',
    ],
    rows: dataset.recordings.map((recording) => {
      const condition =
        recording.conditionId === null ? undefined : conditionById.get(recording.conditionId);
      return [
        codeByChildId.get(childIdBySession.get(recording.sessionId) ?? '') ?? null,
        recording.sessionId,
        condition ? CONDITION_TYPE_LABELS[condition.type] : null,
        recording.id,
        recording.pupilCloudId,
        recording.durationSeconds,
        RECORDING_AVAILABILITY_LABELS[recording.availability],
        QUALITY_REVIEW_LABELS[recording.qualityReview],
        MAPPING_STATUS_LABELS[recording.mapping],
        AOI_ANNOTATION_LABELS[recording.aoiAnnotation],
        recording.qualityFlags.length === 0
          ? null
          : recording.qualityFlags.map((flag) => QUALITY_FLAG_LABELS[flag]).join(LIST_SEPARATOR),
      ];
    }),
  };
}

/** שאלונים: שורה אחת לכל רשומת שאלון. הציונים הם ערכים גולמיים כפי שהוזנו. */
export function buildQuestionnairesSheet(dataset: StudyDataset): CsvSheet {
  const codeByChildId = new Map(
    listChildren(dataset.participants).map((child) => [child.id, child.code]),
  );
  return {
    headers: [
      'קוד נבדק',
      'מזהה שאלון',
      'סוג השאלון',
      'גרסה',
      'סטטוס',
      'תאריך המילוי',
      'ציון גולמי – אוצר מילים',
      'ציון גולמי – מורכבות דקדוקית',
      'ציון גולמי – שימוש בשפה',
    ],
    rows: dataset.questionnaires.map((questionnaire) => [
      codeByChildId.get(questionnaire.childId) ?? null,
      questionnaire.id,
      questionnaire.type,
      questionnaire.version,
      QUESTIONNAIRE_STATUS_LABELS[questionnaire.status],
      questionnaire.completedOn,
      questionnaire.vocabularyScore,
      questionnaire.grammaticalComplexityScore,
      questionnaire.languageUseScore,
    ]),
  };
}

const SHEET_BUILDERS: Record<CsvExportKind, (dataset: StudyDataset) => CsvSheet> = {
  participants: buildParticipantsSheet,
  sessions: buildSessionsSheet,
  recordings: buildRecordingsSheet,
  questionnaires: buildQuestionnairesSheet,
};

export const CSV_MIME_TYPE = 'text/csv;charset=utf-8';

/** בונה קובץ CSV לייצוא. שם הקובץ כולל את סוג הנתונים ואת תאריך הייצוא בלבד. */
export function buildCsvExport(
  kind: CsvExportKind,
  dataset: StudyDataset,
  exportedOn: IsoDate,
): ExportFile {
  const sheet = SHEET_BUILDERS[kind](dataset);
  return {
    filename: `reading-lab-${kind}-${exportedOn}.csv`,
    mimeType: CSV_MIME_TYPE,
    content: toCsv(sheet.headers, sheet.rows),
  };
}

/**
 * ייצוא השורות המוצגות בטבלת ההקלטות (לאחר סינון ומיון). הקובץ כולל רק את שדות
 * המטא-דאטה שבטבלה: קודים, תאריך, תנאי, סטטוסים ודגלים. שורת "הקלטה צפויה חסרה"
 * מסומנת ככזו ואין בה ערכי הקלטה.
 */
export function buildRecordingTableExport(
  rows: readonly RecordingRow[],
  stories: readonly Story[],
  exportedOn: IsoDate,
): ExportFile {
  const headers = [
    'סוג השורה',
    'קוד נבדק',
    'מספר מפגש',
    'תאריך הניסוי',
    'תאריך תחילת ההקלטה',
    'שעת תחילת ההקלטה',
    'סקירת הסיווג',
    'תנאי הניסוי',
    'ספר',
    'שפת הטקסט המודפס',
    'מזהה הקלטה',
    'משך (שניות)',
    'זמינות הקובץ',
    'בקרת איכות',
    'מיפוי',
    'סימון אזורי עניין',
    'דגלי איכות',
    'קישור ל-Pupil Cloud',
  ];
  const body: CsvCell[][] = rows.map((row) => [
    row.kind === 'recording' ? 'הקלטה' : 'הקלטה צפויה חסרה',
    row.participantCode,
    row.sessionSequence,
    row.experimentDate,
    row.startDate,
    row.startTime,
    row.classification === null ? null : CLASSIFICATION_STATUS_LABELS[row.classification],
    row.conditionType === null ? null : CONDITION_TYPE_LABELS[row.conditionType],
    storyTitle(stories, row.storyId),
    row.printedLanguage === null ? null : PRINTED_LANGUAGE_LABELS[row.printedLanguage],
    row.recordingId,
    row.durationSeconds,
    row.availability === null ? null : RECORDING_AVAILABILITY_LABELS[row.availability],
    row.qualityReview === null ? null : QUALITY_REVIEW_LABELS[row.qualityReview],
    row.mapping === null ? null : MAPPING_STATUS_LABELS[row.mapping],
    row.aoiAnnotation === null ? null : AOI_ANNOTATION_LABELS[row.aoiAnnotation],
    row.qualityFlags.length === 0
      ? null
      : row.qualityFlags.map((flag) => QUALITY_FLAG_LABELS[flag]).join(LIST_SEPARATOR),
    row.pupilCloud === null ? null : PUPIL_CLOUD_LINK_LABELS[row.pupilCloud],
  ]);
  return {
    filename: `reading-lab-recordings-view-${exportedOn}.csv`,
    mimeType: CSV_MIME_TYPE,
    content: toCsv(headers, body),
  };
}
