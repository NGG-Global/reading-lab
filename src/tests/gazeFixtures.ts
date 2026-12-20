import type {
  ChildParticipant,
  ExperimentalCondition,
  GazeFileKind,
  GazeImportSettings,
  GazeSectionReview,
  Recording,
  ReferenceImage,
  Session,
  StimulusEdition,
  StudyDataset,
} from '../models';
import { toCsv, type CsvCell } from '../services/csv';
import {
  analyzeGazeImport,
  EMPTY_PUPIL_IMPORT,
  parseGazeTable,
  type GazeAnalysis,
  type GazeSourceFile,
  type PupilImportState,
} from '../services/gazeImport';
import { sha256HexSync } from '../utils/sha256';
import {
  at,
  child,
  conditionsFor,
  datasetOf,
  recording,
  referenceImage,
  session,
  stimulusEdition,
  verifiedAs,
} from './fixtures';

/*
 * קובצי מבט סינתטיים לבדיקות (שלב 13). שמות העמודות הם שמות השדות של היישום – לא מבנה
 * של Pupil Cloud, שלא אומת. כל המזהים בדויים.
 */

export const FIXATION_HEADERS = [
  'recording_id',
  'enrichment_id',
  'section_id',
  'fixation_id',
  'start_time',
  'duration',
  'aoi_label',
  'on_reference',
] as const;

export const METRICS_HEADERS = ['recording_id', 'enrichment_id', 'section_id', 'aoi_label', 'total_duration'] as const;

export interface FixationRowSpec {
  recording: string;
  enrichment?: string;
  section: string;
  fixation: string;
  start?: number | string;
  duration: number | string;
  label: string;
  onReference?: string;
}

export function fixationCsv(rows: readonly FixationRowSpec[]): string {
  return toCsv(
    FIXATION_HEADERS,
    rows.map((row): CsvCell[] => [
      row.recording,
      row.enrichment ?? 'enr-1',
      row.section,
      row.fixation,
      row.start ?? '',
      row.duration,
      row.label,
      row.onReference ?? 'yes',
    ]),
  );
}

export interface MetricsRowSpec {
  recording: string;
  enrichment?: string;
  section: string;
  label: string;
  total: number | string;
}

export function metricsCsv(rows: readonly MetricsRowSpec[]): string {
  return toCsv(
    METRICS_HEADERS,
    rows.map((row): CsvCell[] => [row.recording, row.enrichment ?? 'enr-1', row.section, row.label, row.total]),
  );
}

/** קובץ מקור סינכרוני לבדיקות (הגיבוב מחושב במימוש העצמאי). */
export function gazeFile(kind: GazeFileKind, name: string, text: string): GazeSourceFile {
  const bytes = new TextEncoder().encode(text);
  const { table, issue } = parseGazeTable(text);
  return { kind, sha256: sha256HexSync(bytes), displayName: name, byteSize: bytes.byteLength, table, readIssue: issue };
}

/** מיפוי מלא לפי שמות השדות, ביחידות של מילישניות, עם שיוך התוויות של הבדיקות. */
export function canonicalSettings(overrides: Partial<GazeImportSettings> = {}): GazeImportSettings {
  return {
    fixationColumns: Object.fromEntries(FIXATION_HEADERS.map((header) => [header, header])),
    durationUnit: 'ms',
    startUnit: 'ms',
    metricsColumns: Object.fromEntries(METRICS_HEADERS.map((header) => [header, header])),
    metricsUnit: 'ms',
    labelAssignments: {
      PRINT: 'print',
      ILLUSTRATION: 'illustration',
      OTHER: 'other_page',
      '': 'other_page',
      'PRINT;ILLUSTRATION': 'multiple',
    },
    onReferenceAssignments: { yes: 'yes', no: 'no', '': 'missing' },
    pupilLabelAssignments: {},
    ...overrides,
  };
}

/**
 * סקירה מאושרת. `approvedFingerprint: null` – טרם הוטבעה; `analyzeApproved` מטביע אותה
 * בפרשנות הנוכחית, כמו לחיצה על "אישור" במסך. בדיקות של ביטול האישור קוראות ל-
 * `analyzeGazeImport` ישירות.
 */
export function approvedReview(referenceImageId: string, aoiVersion = 'AOI-1'): GazeSectionReview {
  return { status: 'approved', referenceImageId, aoiVersion, reviewerCode: 'RA-01', approvedFingerprint: null, rejectionReason: null, persisted: null };
}

/** מטביע את טביעת הפרשנות הנוכחית בכל סקירה מאושרת שטרם הוטבעה, כמו אישור במסך. */
export function stampApprovals(
  source: StudyDataset,
  files: readonly GazeSourceFile[],
  settings: GazeImportSettings,
  reviews: Readonly<Record<string, GazeSectionReview>>,
  pupil: PupilImportState = EMPTY_PUPIL_IMPORT,
): Record<string, GazeSectionReview> {
  const first = analyzeGazeImport(source, files, settings, reviews, pupil);
  const stamped: Record<string, GazeSectionReview> = { ...reviews };
  for (const section of first.sections) {
    const review = reviews[section.key];
    if (review?.status === 'approved' && review.approvedFingerprint === null) {
      stamped[section.key] = { ...review, approvedFingerprint: section.fingerprint };
    }
  }
  return stamped;
}

/** ניתוח שבו כל סקירה מאושרת שטרם הוטבעה מאושרת על הפרשנות הנוכחית. */
export function analyzeApproved(
  source: StudyDataset,
  files: readonly GazeSourceFile[],
  settings: GazeImportSettings,
  reviews: Readonly<Record<string, GazeSectionReview>>,
  pupil: PupilImportState = EMPTY_PUPIL_IMPORT,
): GazeAnalysis {
  return analyzeGazeImport(source, files, settings, stampApprovals(source, files, settings, reviews, pupil), pupil);
}

/**
 * מקטע אחד: קיבוע טקסט וקיבוע איור (קיבוע במשך 0 אינו נכתב), החל מזמן ההתחלה הנתון.
 * מזהי הקיבועים נגזרים מהמקטע, כדי שלא יחזרו בין מקטעים.
 */
export function segmentRows(
  recordingRef: string,
  section: string,
  printMs: number,
  illustrationMs: number,
  startMs: number,
  enrichment = 'enr-1',
): FixationRowSpec[] {
  const rows: FixationRowSpec[] = [];
  let start = startMs;
  if (printMs > 0) {
    rows.push({ recording: recordingRef, enrichment, section, fixation: `${section}-p`, start, duration: printMs, label: 'PRINT' });
    start += printMs;
  }
  if (illustrationMs > 0) {
    rows.push({
      recording: recordingRef,
      enrichment,
      section,
      fixation: `${section}-i`,
      start,
      duration: illustrationMs,
      label: 'ILLUSTRATION',
    });
  }
  return rows;
}

export interface GazeChildFixture {
  childId: string;
  code: string;
  sessionId: string;
  hebrew: ExperimentalCondition;
  english: ExperimentalCondition;
  /** מזהי Pupil Cloud הסינתטיים של הקלטות העברית והאנגלית. */
  hebrewRef: string;
  englishRef: string;
  /** כפולה ראשונה של המהדורה המתאימה בכל שפה. */
  hebrewImageId: string;
  englishImageId: string;
}

/**
 * מערך נתונים עם ילדים שלכל אחד מפגש שהושלם, הקלטה מאומתת בתנאי העברית ובתנאי האנגלית,
 * ומהדורה עם תמונות ייחוס לכל ספר ושפה של התנאים.
 */
export function gazeDataset(codes: readonly string[]): { dataset: StudyDataset; children: GazeChildFixture[] } {
  const participants: ChildParticipant[] = [];
  const sessions: Session[] = [];
  const conditions: ExperimentalCondition[] = [];
  const recordings: Recording[] = [];
  const fixtures: GazeChildFixture[] = [];
  const editions = new Map<string, string>();
  const editionList: StimulusEdition[] = [];
  const images: ReferenceImage[] = [];
  const imageOf = (condition: ExperimentalCondition): string => {
    const key = `${String(condition.storyId)}|${String(condition.printedLanguage)}`;
    let editionId = editions.get(key);
    if (editionId === undefined) {
      editionId = `ED-${String(editions.size + 1)}`;
      editions.set(key, editionId);
      editionList.push(
        stimulusEdition(editionId, {
          storyId: condition.storyId,
          printedLanguage: condition.printedLanguage ?? 'hebrew',
          editionCode: `TEST-${String(editions.size)}`,
        }),
      );
      images.push(referenceImage(`${editionId}-IMG-1`, editionId, 1), referenceImage(`${editionId}-IMG-2`, editionId, 2));
    }
    return `${editionId}-IMG-1`;
  };

  for (const code of codes) {
    const childId = `C-${code}`;
    const sessionId = `S-${code}`;
    participants.push(child(childId, { code }));
    sessions.push(session(sessionId, childId, { ageMonths: 34.5 }));
    const sessionConditions = conditionsFor(sessionId, 'A');
    conditions.push(...sessionConditions);
    const hebrew = at(sessionConditions.filter((entry) => entry.type === 'hebrew'), 0);
    const english = at(sessionConditions.filter((entry) => entry.type === 'english'), 0);
    const hebrewRef = `pc-${code}-he`;
    const englishRef = `pc-${code}-en`;
    recordings.push(
      recording(`R-${code}-HE`, sessionId, null, {
        ...verifiedAs(hebrew),
        pupilCloudId: hebrewRef,
        qualityReview: 'approved',
        recordedAt: '2026-12-01T09:10:00+02:00',
      }),
      recording(`R-${code}-EN`, sessionId, null, {
        ...verifiedAs(english),
        pupilCloudId: englishRef,
        qualityReview: 'approved',
        recordedAt: '2026-12-01T09:20:00+02:00',
      }),
    );
    fixtures.push({
      childId,
      code,
      sessionId,
      hebrew,
      english,
      hebrewRef,
      englishRef,
      hebrewImageId: imageOf(hebrew),
      englishImageId: imageOf(english),
    });
  }
  return {
    dataset: datasetOf({
      participants,
      sessions,
      conditions,
      recordings,
      stimulusEditions: editionList,
      referenceImages: images,
    }),
    children: fixtures,
  };
}
