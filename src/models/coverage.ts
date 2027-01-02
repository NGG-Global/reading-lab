import type { SpreadVisit, SpreadVisitStatus } from './dataIntegrity';
import type { SpreadDecision } from './spreadDecision';
import type { AnalysisMeasurementSource } from './analysisRun';
import type { ExperimentalCondition } from './condition';
import type { GazeCategory } from './gaze';
import type { ChildParticipant } from './participant';
import type { StoryId } from './protocol';
import type { Recording } from './recording';
import type { ResearchEnrichment } from './researchFile';
import type { Session } from './session';
import type { ReferenceImage, SpreadSegment, StimulusEdition } from './stimulus';

/*
 * כיסוי נתוני המחקר (שלב 21A). מודל נגזר בלבד: דבר ממנו אינו נשמר, ואינו מחליף את
 * מנגנוני הסיווג, האישור והחישוב הקיימים. הגדרות הסטטוסים וסדר הקדימות שלהם:
 * `docs/phase-21a-coverage.md`.
 */

/** הסטטוס הראשי של כפולה אחת בתנאי אחד. הסדר כאן הוא סדר התצוגה במקרא. */
export type CoverageStatus =
  | 'approved'
  | 'partially_complete'
  | 'mapped_pending_review'
  | 'awaiting_coordinate_verification'
  | 'missing_enrichment'
  | 'missing_aoi'
  | 'missing_recording'
  | 'no_valid_fixations'
  | 'mapping_problem'
  | 'conflict'
  | 'presentation_unknown'
  /** מרשם הקבצים אינו זמין, ולכן אי אפשר לומר אם יובאה העשרה. אינו "חסרה". */
  | 'enrichment_unknown'
  | 'not_presented'
  | 'excluded';

export type CoverageTone = 'approved' | 'data' | 'review' | 'blocking' | 'missing' | 'none';

export type PresentationState = 'presented' | 'not_presented' | 'unknown';

/** על מה נשענת הקביעה. `condition` – התנאי תועד ככזה שלא הוצג כלל. */
export type PresentationBasis = 'decision' | 'timeline' | 'measurement' | 'condition' | null;

/** ממצא משני של תא. אינו משנה דבר בנתונים. */
export type CoverageFinding =
  | 'presentation_unknown'
  | 'missing_enrichment'
  | 'missing_aoi'
  | 'reference_not_stored'
  | 'reference_unconfirmed'
  | 'reference_differs'
  | 'superseded_reference'
  | 'stored_not_opened'
  | 'coordinates_not_verified'
  | 'approval_outdated'
  | 'section_blocked'
  | 'sections_rejected'
  | 'duplicate_source'
  | 'overlapping_sections'
  | 'inconsistent_source'
  | 'additional_enrichment'
  | 'data_despite_not_presented'
  | 'counted_despite_exclusion'
  | 'segment_problem'
  | 'rows_quarantined'
  | 'no_valid_fixations'
  | 'recording_without_mapping'
  // כיסוי לפי ביקור (שלב 21B):
  | 'visits_partial'
  | 'visits_unresolved';

export type CoverageUnitState =
  | 'approved'
  | 'conflict'
  | 'outdated'
  | 'blocked'
  | 'awaiting_coordinates'
  | 'missing_aoi'
  | 'no_fixations'
  | 'pending'
  | 'stored'
  | 'rejected'
  | 'none';

/** מקטע מיפוי אחד (קובץ, הקלטה, העשרה ומקטע) כפי שהניתוח הקיים מתאר אותו. */
export interface CoverageSection {
  key: string;
  recordingId: string;
  /** גרסת התמונה שהמקטע משויך אליה; בלי שיוך מאושר – ההתאמה היחידה לפי תוכן. */
  imageId: string | null;
  isReferenceConfirmed: boolean;
  groupSha256: string | null;
  state: CoverageUnitState;
  /** הקבצים פתוחים בביקור. `false` – הסכומים השמורים בריצה. */
  isLoaded: boolean;
  isCounted: boolean;
  totals: Record<GazeCategory, { ms: number; count: number }>;
  localTotals: { ignore: { ms: number; count: number }; outsideAllAois: { ms: number; count: number } } | null;
  rowCount: number;
  quarantinedRowCount: number;
  findings: CoverageFinding[];
  /** קודי החסימה והממצאים המקוריים, לתיאור המלא במגירה. */
  blockers: string[];
  aoiVersion: string;
}

export interface CoverageUnit {
  recording: Recording;
  /** פרקי הזמן שבהם סומנה הכפולה בהקלטה. שני ביקורים הם שני פרקים. */
  visits: SpreadSegment[];
  sections: CoverageSection[];
  /** ייצואים שמורים של ההקלטה והכפולה שאינם פתוחים בביקור. */
  storedEnrichments: ResearchEnrichment[];
  state: CoverageUnitState;
}

export interface CoverageCell {
  key: string;
  conditionId: string;
  editionId: string;
  sequence: number;
  /** המספר המוצג: המספר המחקרי, או – בלי מבנה מחקרי – המקום בין תמונות הכפולה. */
  ordinal: number;
  /** המקום בין תמונות הכפולה של המהדורה, תמיד. אינו תלוי במבנה המחקרי. */
  position: number;
  /** `null` – לא הוגדר מבנה מחקרי למהדורה. */
  researchNumber: number | null;
  image: ReferenceImage;
  status: CoverageStatus;
  findings: CoverageFinding[];
  presentation: PresentationState;
  presentationBasis: PresentationBasis;
  decision: SpreadDecision | null;
  /** מספר ההחלטה האחרונה, כולל ביטול; 0 – לא הייתה החלטה. */
  decisionRevision: number;
  /** ההקלטות שידוע שהכפולה מופיעה בהן, או שיש להן נתונים עליה. */
  units: CoverageUnit[];
  /** הביקורים בכפולה, כל אחד בנפרד, והמצב של כולם יחד (שלב 21B). */
  visits: SpreadVisit[];
  visitStatus: SpreadVisitStatus;
  hasData: boolean;
  isVerified: boolean;
}

/** מונה ומכנה. מכנה 0 מוצג כ"–" ולעולם לא כ-0%. */
export interface CoverageRatio {
  numerator: number;
  denominator: number;
}

/** ארבעת המדדים, נפרדים בכוונה, והספירות שמחוץ למכנים. */
export interface CoverageMetrics {
  presentation: CoverageRatio;
  enrichment: CoverageRatio;
  verified: CoverageRatio;
  approved: CoverageRatio;
  spreads: number;
  presented: number;
  notPresented: number;
  excluded: number;
  unknown: number;
}

export type BookBasis = 'documented' | 'observed' | 'planned' | 'unknown';

export type CoverageLanguage = 'hebrew' | 'english';

export type CoverageRowIssue = 'book_unknown' | 'edition_missing' | 'edition_ambiguous' | 'book_deviation';

/** שורה במטריצה: ילד/ה, מפגש ותנאי של ספר מודפס בעברית או באנגלית. */
export interface CoverageRow {
  key: string;
  child: ChildParticipant;
  session: Session;
  condition: ExperimentalCondition;
  language: CoverageLanguage;
  storyId: StoryId | null;
  bookBasis: BookBasis;
  edition: StimulusEdition | null;
  issues: CoverageRowIssue[];
  /** לפי מה ממוספרות הכפולות. `null` – אין מהדורה. */
  numbering: 'research' | 'position' | null;
  /** הקלטות התנאי, בסדר כרונולוגי. */
  recordings: Recording[];
  availableRecordingCount: number;
  cells: CoverageCell[];
  metrics: CoverageMetrics;
  /** מקטעים וייצואים של הקלטות התנאי שאי אפשר לשייך לכפולה במהדורה. */
  unplacedCount: number;
}

/** מצב מרשם הקבצים. `denied` – התפקיד אינו רשאי לראות ייצואים. */
export type CoverageRegistryState = 'ready' | 'loading' | 'unavailable' | 'denied';

export interface CoverageModel {
  rows: CoverageRow[];
  /** `null` – לא נפתחה ריצה ולא נפתחו קבצים: אין מה לומר על אישורים. */
  measurement: { source: AnalysisMeasurementSource; runId: string | null } | null;
  registry: CoverageRegistryState;
  /** ההחלטות על כפולות זמינות (מיגרציה 0020 הורצה). */
  hasDecisions: boolean;
  /** המבנה המחקרי וההחלטות על ממצאים זמינים (מיגרציה 0021 הורצה). */
  hasIntegrityRecords: boolean;
}

/* ---------- מוכנות ---------- */

export type ReadinessStatus =
  | 'ready'
  | 'missing'
  | 'awaiting_approval'
  | 'needs_review'
  | 'not_included'
  | 'undetermined';

export type ReadinessAction =
  | 'none'
  | 'document_session'
  | 'add_recording'
  | 'classify_recordings'
  | 'document_book'
  | 'resolve_conflict'
  | 'document_presentation'
  | 'import_enrichment'
  | 'prepare_reference'
  | 'approve_aoi'
  | 'verify_coordinates'
  | 'review_mapping'
  | 'select_run'
  | 'choose_session'
  | 'complete_questionnaire'
  | 'confirm_cdi_scoring'
  | 'enter_age'
  | 'code_page_turn'
  | 'decide_h3';

export interface ReadinessCell {
  status: ReadinessStatus;
  /** קודי הסיבות, מהכללים הקיימים. */
  reasons: string[];
  /** מוכן לפי הכללים, אך יש כפולות שהוצגו וטרם אושרו. */
  isPartial: boolean;
}

/* ---------- ממצאים ---------- */

export type IssueSeverity = 'blocking' | 'review' | 'info';

export type CoverageIssueType =
  | 'participant_without_recording'
  | 'unclassified_recording'
  | 'missing_book'
  | 'missing_edition'
  | 'missing_reference_image'
  | 'missing_aoi'
  | 'missing_enrichment'
  | 'unconfirmed_reference'
  | 'missing_coordinate_verification'
  | 'mapping_failure'
  | 'missing_fixations'
  | 'duplicate_source'
  | 'overlapping_sections'
  | 'conflicting_enrichments'
  | 'presentation_conflict'
  | 'presentation_unknown'
  | 'pending_review'
  | 'stale_run'
  | 'missing_cdi'
  | 'missing_age'
  | 'unresolved_page_turn';

export interface CoverageIssue {
  /** מזהה יציב בין רינדורים; אינו מוצג ואינו נשמר. */
  key: string;
  type: CoverageIssueType;
  severity: IssueSeverity;
  childId: string | null;
  participantCode: string | null;
  sessionId: string | null;
  researcherId: string | null;
  recordingId: string | null;
  storyId: StoryId | null;
  language: CoverageLanguage | null;
  rowKey: string | null;
  cellKey: string | null;
  imageId: string | null;
  ordinal: number | null;
  /** כמה כפולות או מקטעים אוחדו לממצא. */
  count: number;
}
