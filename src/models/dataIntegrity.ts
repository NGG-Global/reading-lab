import type { AnalysisExportFileName } from './analysisRun';
import type { IssueSeverity } from './coverage';
import type { StoryId } from './protocol';

/*
 * תקינות נתוני המחקר (שלב 21B). שני סוגי רשומות נשמרים, ושניהם אינם משתנים ואינם נמחקים:
 * המבנה המחקרי של מהדורה, והחלטות על ממצאים. הממצאים עצמם נגזרים מהנתונים בכל פעם מחדש.
 * הגדרות: `docs/phase-21b-data-integrity.md`.
 */

/* ---------- מבנה מחקרי של מהדורה ---------- */

/** תפקיד התמונה בספר, כפי שקבע/ה מנהל/ת המחקר. נפרד מהסוג הפיזי (`ReferenceImageKind`). */
export type StructureRole =
  | 'front_cover'
  | 'opening_endpapers'
  | 'title_page'
  | 'story_spread'
  | 'closing_endpapers'
  | 'back_cover'
  | 'other';

export interface EditionStructureEntry {
  /** המקום הפיזי ברצף (`ReferenceImage.sequence`). אינו משתנה לעולם. */
  sequence: number;
  role: StructureRole;
  /** מספר הכפולה במחקר; ייחודי במהדורה. רק לכפולת סיפור. */
  researchNumber: number | null;
  /** האם הכפולה נכללת בכיסוי הנדרש. מחייב מספר מחקרי. */
  isExpected: boolean;
}

/** גרסה אחת של המבנה המלא של מהדורה אחת. הגרסה הגבוהה היא הקובעת. */
export interface EditionStructure {
  id: string;
  editionId: string;
  revision: number;
  /** כל המקומות של המהדורה, כל אחד פעם אחת, לפי הרצף הפיזי. */
  entries: EditionStructureEntry[];
  decidedBy: string;
  decidedAt: string;
}

/* ---------- החלטות על ממצאים ---------- */

/**
 * `visit_*` – היקף המדידה של ביקור אחד בכפולה, כפי שקבע/ה חוקר/ת. `keep` – הנתונים
 * נשארים כפי שהם. `withdrawn` – ההחלטה הקודמת בוטלה והממצא פתוח שוב.
 */
export type IntegrityResolution = 'visit_complete' | 'visit_partial' | 'visit_excluded' | 'keep' | 'withdrawn';

export type VisitCoverageReason = 'video_compared' | 'section_bounds_known' | 'other';
export type VisitExclusionReason = 'recording_fault' | 'mapping_not_possible' | 'protocol_deviation' | 'other';
export type KeepReason =
  | 'distinct_measurements'
  | 'exclusion_scope_differs'
  | 'source_checked'
  | 'protocol_decision'
  | 'other';
export type IntegrityReason = VisitCoverageReason | VisitExclusionReason | KeepReason;

/** סוגי הממצאים שאפשר לרשום עליהם החלטה. */
export type ResolvableFindingType =
  | 'visit_coverage'
  | 'excluded_but_counted'
  | 'not_presented_but_counted'
  | 'excluded_visit_counted'
  | 'unexpected_but_counted'
  | 'possible_duplicate_measurement'
  | 'measurement_outside_spreads'
  | 'outside_recording'
  | 'segment_inconsistent';

export interface IntegrityDecision {
  id: string;
  findingType: ResolvableFindingType;
  /** גיבוב של זהות הממצא (הרשומות שהוא נוגע להן). אינו תלוי בנתונים שהשתנו. */
  subjectSha256: string;
  /** גיבוב הראיות שלפיהן הוחלט. ראיות שונות – ההחלטה אינה חלה עוד. */
  evidenceSha256: string;
  conditionId: string | null;
  recordingId: string | null;
  /** הריצה שההחלטה נוגעת אליה. `null` – אינה תלויה בריצה. */
  runId: string | null;
  revision: number;
  resolution: IntegrityResolution;
  reason: IntegrityReason | null;
  decidedBy: string;
  decidedAt: string;
}

/* ---------- כיסוי לפי ביקור ---------- */

export type VisitStatus = 'complete' | 'partial' | 'missing' | 'excluded' | 'unresolved';
/** `not_marked` – לא סומנו ביקורים בציר הכפולות. */
export type SpreadVisitStatus = VisitStatus | 'not_marked';

/** מדוע היקף המדידה של הביקור אינו ידוע, או מדוע הוא חסר. */
export type VisitFinding =
  /** זמן הווידאו וזמני הפיקסציות אינם באותו שעון, ואין החלטה של חוקר/ת. */
  | 'no_shared_clock'
  /** יותר ביקורים ממקטעים שנספרו: ייתכן שביקור לא נמדד. */
  | 'fewer_measurements_than_visits'
  | 'measurement_not_counted'
  | 'measurement_unknown'
  | 'export_not_opened'
  | 'measurement_rejected'
  | 'overlapping_visits'
  | 'beyond_recording'
  | 'invalid_time'
  /** הראיות השתנו אחרי ההחלטה, ולכן היא אינה חלה. */
  | 'decision_outdated';

export interface SpreadVisit {
  segmentId: string;
  recordingId: string;
  /** 1, 2, ... בין הביקורים של אותה כפולה בתנאי, לפי סדר ההקלטות והזמן. */
  number: number;
  /** זמן הווידאו, מילישניות שלמות: כולל ההתחלה, לא כולל הסוף. */
  startMs: number;
  endMs: number;
  status: VisitStatus;
  findings: VisitFinding[];
  decision: IntegrityDecision | null;
  decisionRevision: number;
  subjectSha256: string;
  /** הראיות לקביעת היקף המדידה: פרק הזמן והמקטעים שנספרו. */
  evidenceSha256: string;
  /** הראיות להחרגת הביקור: פרק הזמן בלבד. */
  intervalSha256: string;
}

/* ---------- ממצאי תקינות ---------- */

export type IntegrityFindingType =
  | Exclude<ResolvableFindingType, 'visit_coverage'>
  // כפילויות
  | 'duplicate_import'
  | 'overlapping_sections'
  | 'double_counted_fixations'
  | 'overlap_not_checked'
  | 'duplicate_rows'
  // ערכים לא תקינים
  | 'invalid_durations'
  | 'missing_time'
  | 'invalid_coordinates'
  | 'missing_identifiers'
  | 'unresolved_classification'
  | 'totals_mismatch'
  // שיוך ועקיבות
  | 'recording_not_matched'
  | 'edition_mismatch'
  | 'reference_mismatch'
  | 'aoi_mismatch'
  | 'aoi_missing'
  | 'approval_outdated'
  | 'insufficient_provenance'
  | 'inconsistent_identifiers'
  | 'numbering_not_defined'
  // כיסוי
  | 'visit_missing'
  | 'visit_partial'
  | 'visit_unresolved'
  | 'measurement_missing';

/** הקבוצות של כרטיסי הסיכום והסינון. */
export type IntegrityGroup = 'duplicates' | 'values' | 'association' | 'conflicts' | 'visits' | 'missing';

export type IntegrityState = 'open' | 'resolved';

export interface IntegrityFinding {
  /** מזהה יציב בין רינדורים. אינו מוצג. */
  key: string;
  type: IntegrityFindingType;
  group: IntegrityGroup;
  severity: IssueSeverity;
  state: IntegrityState;
  childId: string | null;
  participantCode: string | null;
  sessionId: string | null;
  sessionNumber: number | null;
  conditionId: string | null;
  recordingId: string | null;
  storyId: StoryId | null;
  language: 'hebrew' | 'english' | 'fictional_script' | null;
  editionId: string | null;
  /** מספר הכפולה כפי שהוא מוצג בכיסוי. */
  ordinal: number | null;
  cellKey: string | null;
  /** מספר השורות, המקטעים או הכפולות שהממצא נוגע אליהם. */
  count: number;
  /** ההשערות שהנתון משפיע עליהן כרגע. H3 אינה נשענת על נתוני מבט. */
  hypotheses: ('h1' | 'h2')[];
  /** הממצא חוסם את הקבצים שהנתון נכלל בהם, עד להכרעה. */
  blocksExport: boolean;
  /** מה צריך כדי לרשום החלטה. `null` – הממצא נפתר רק בתיקון המקור. */
  resolvable: {
    findingType: ResolvableFindingType;
    subjectSha256: string;
    evidenceSha256: string;
    runId: string | null;
    decision: IntegrityDecision | null;
    revision: number;
  } | null;
  /** המקטעים השמורים שאפשר להוציא מהספירה כדי לפתור את הממצא. */
  sectionSha256s: string[];
}

/** קובץ ניתוח חסום, והממצאים הפתוחים שחוסמים אותו. */
export interface BlockedExport {
  filename: AnalysisExportFileName;
  findingKeys: string[];
}
