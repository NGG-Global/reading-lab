import type {
  CoverageCell,
  CoverageFinding,
  CoverageIssue,
  CoverageIssueType,
  CoverageLanguage,
  CoverageRow,
  IssueSeverity,
  StudyDataset,
  TaskCategory,
} from '../models';
import { codeCollator } from '../utils/collation';
import { excludeArchived } from './archive';
import type { ChildReadiness } from './coverageReadiness';
import { MAX_TASK_TITLE_LENGTH, createTaskDraft, type TaskDraft } from './taskEditing';

/*
 * בעיות לטיפול (שלב 21A): ממצאים נגזרים בלבד. דבר אינו נשמר, ואף משימה אינה נוצרת מעצמה.
 * כפולות של אותה שורה עם אותה בעיה מאוחדות לממצא אחד, כדי שהרשימה תישאר ניתנת לעבודה.
 */

export const ISSUE_SEVERITIES: Record<CoverageIssueType, IssueSeverity> = {
  participant_without_recording: 'review',
  unclassified_recording: 'review',
  missing_book: 'blocking',
  missing_edition: 'blocking',
  missing_reference_image: 'review',
  missing_aoi: 'blocking',
  missing_enrichment: 'review',
  unconfirmed_reference: 'review',
  missing_coordinate_verification: 'review',
  mapping_failure: 'blocking',
  missing_fixations: 'review',
  duplicate_source: 'blocking',
  overlapping_sections: 'blocking',
  conflicting_enrichments: 'review',
  presentation_conflict: 'blocking',
  presentation_unknown: 'info',
  pending_review: 'review',
  stale_run: 'blocking',
  missing_cdi: 'review',
  missing_age: 'review',
  unresolved_page_turn: 'review',
};

export const COVERAGE_ISSUE_TYPES = Object.keys(ISSUE_SEVERITIES) as CoverageIssueType[];

/** הממצאים שהופכים לבעיה לטיפול. ממצא שאינו כאן מוצג בפרטי הכפולה בלבד. */
const FINDING_ISSUES: Partial<Record<CoverageFinding, CoverageIssueType>> = {
  reference_not_stored: 'missing_reference_image',
  missing_aoi: 'missing_aoi',
  reference_unconfirmed: 'unconfirmed_reference',
  coordinates_not_verified: 'missing_coordinate_verification',
  section_blocked: 'mapping_failure',
  no_valid_fixations: 'missing_fixations',
  duplicate_source: 'duplicate_source',
  overlapping_sections: 'overlapping_sections',
  inconsistent_source: 'mapping_failure',
  additional_enrichment: 'conflicting_enrichments',
  data_despite_not_presented: 'presentation_conflict',
  counted_despite_exclusion: 'presentation_conflict',
  presentation_unknown: 'presentation_unknown',
  approval_outdated: 'stale_run',
};

function cellIssues(cell: CoverageCell): CoverageIssueType[] {
  const types = new Set(cell.findings.flatMap((finding) => FINDING_ISSUES[finding] ?? []));
  // העשרה חסרה היא בעיה רק כשתועד שהכפולה הוצגה; אחרת השאלה הראשונה היא אם הוצגה.
  if (cell.status === 'missing_enrichment' || (cell.findings.includes('recording_without_mapping') && cell.presentation === 'presented')) {
    types.add('missing_enrichment');
  }
  if (cell.status === 'mapped_pending_review' || cell.status === 'partially_complete') types.add('pending_review');
  return [...types];
}

type RowFacts = Pick<
  CoverageIssue,
  'childId' | 'participantCode' | 'sessionId' | 'researcherId' | 'recordingId' | 'storyId' | 'language' | 'rowKey' | 'cellKey' | 'imageId' | 'ordinal' | 'count'
>;

const NO_PLACE: RowFacts = {
  childId: null,
  participantCode: null,
  sessionId: null,
  researcherId: null,
  recordingId: null,
  storyId: null,
  language: null,
  rowKey: null,
  cellKey: null,
  imageId: null,
  ordinal: null,
  count: 1,
};

function issue(type: CoverageIssueType, key: string, facts: Partial<RowFacts>): CoverageIssue {
  return { ...NO_PLACE, ...facts, key: `${type}|${key}`, type, severity: ISSUE_SEVERITIES[type] };
}

const SEVERITY_ORDER: Record<IssueSeverity, number> = { blocking: 0, review: 1, info: 2 };

function rowFacts(row: CoverageRow): Partial<RowFacts> {
  return {
    childId: row.child.id,
    participantCode: row.child.code,
    sessionId: row.session.id,
    researcherId: row.session.researcherId,
    storyId: row.storyId,
    language: row.language,
    rowKey: row.key,
  };
}

/** הבעיה מסוג אחד בכפולה אחת או יותר של אותה שורה. */
function cellsIssue(row: CoverageRow, type: CoverageIssueType, cells: readonly CoverageCell[], first: CoverageCell, key: string): CoverageIssue {
  const recordingIds = new Set(cells.flatMap((cell) => cell.units.map((unit) => unit.recording.id)));
  const [onlyRecording] = recordingIds;
  return issue(type, key, {
    ...rowFacts(row),
    cellKey: first.key,
    imageId: first.image.id,
    ordinal: first.ordinal,
    recordingId: recordingIds.size === 1 ? (onlyRecording ?? null) : null,
    count: cells.length,
  });
}

/** הבעיות של כפולה אחת, מהחמורה לקלה. */
export function issuesOfCell(row: CoverageRow, cell: CoverageCell): CoverageIssue[] {
  return cellIssues(cell)
    .map((type) => cellsIssue(row, type, [cell], cell, cell.key))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

export function buildCoverageIssues(source: StudyDataset, rows: readonly CoverageRow[], readiness: readonly ChildReadiness[]): CoverageIssue[] {
  const dataset = excludeArchived(source);
  const issues: CoverageIssue[] = [];
  const sessions = new Map(dataset.sessions.map((session) => [session.id, session]));
  const readinessOf = new Map(readiness.filter((entry) => entry.child.status !== 'withdrawn').map((entry) => [entry.child.id, entry]));
  const recordingsOf = new Map<string, number>();
  for (const recording of dataset.recordings) {
    const session = sessions.get(recording.sessionId);
    const entry = session === undefined ? undefined : readinessOf.get(session.childId);
    if (session === undefined || entry === undefined) continue;
    recordingsOf.set(session.childId, (recordingsOf.get(session.childId) ?? 0) + 1);
    if (recording.classificationStatus === 'pending') {
      issues.push(
        issue('unclassified_recording', recording.id, {
          childId: session.childId,
          participantCode: entry.child.code,
          sessionId: session.id,
          researcherId: session.researcherId,
          recordingId: recording.id,
        }),
      );
    }
  }

  for (const entry of readinessOf.values()) {
    const facts = { childId: entry.child.id, participantCode: entry.child.code, sessionId: entry.session?.id ?? null, researcherId: entry.researcherId };
    if ((recordingsOf.get(entry.child.id) ?? 0) === 0) issues.push(issue('participant_without_recording', entry.child.id, facts));
    if (entry.questionnaire.status !== 'ready') issues.push(issue('missing_cdi', entry.child.id, facts));
    if (entry.session !== null && entry.age.status !== 'ready') issues.push(issue('missing_age', entry.child.id, facts));
    if (['missing', 'needs_review', 'awaiting_approval'].includes(entry.h3.status) && entry.session !== null) {
      issues.push(issue('unresolved_page_turn', entry.child.id, facts));
    }
  }

  for (const row of rows) {
    if (row.child.status === 'withdrawn' || row.recordings.length === 0) continue;
    const facts = rowFacts(row);
    if (row.issues.includes('book_unknown') || row.issues.includes('book_deviation')) issues.push(issue('missing_book', row.key, facts));
    if (row.issues.includes('edition_missing') || row.issues.includes('edition_ambiguous')) issues.push(issue('missing_edition', row.key, facts));
    if (row.unplacedCount > 0) issues.push(issue('unconfirmed_reference', `${row.key}|unplaced`, { ...facts, count: row.unplacedCount }));
    const byType = new Map<CoverageIssueType, CoverageCell[]>();
    for (const cell of row.cells) for (const type of cellIssues(cell)) byType.set(type, [...(byType.get(type) ?? []), cell]);
    for (const [type, cells] of byType) {
      const [first] = cells;
      if (first === undefined) continue;
      issues.push(cellsIssue(row, type, cells, first, row.key));
    }
  }
  return issues.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      codeCollator.compare(a.participantCode ?? '', b.participantCode ?? '') ||
      COVERAGE_ISSUE_TYPES.indexOf(a.type) - COVERAGE_ISSUE_TYPES.indexOf(b.type) ||
      (a.key < b.key ? -1 : 1),
  );
}

/* ---------- סינון ---------- */

export interface IssueFilters {
  search: string;
  severity: IssueSeverity | '';
  type: CoverageIssueType | '';
  researcherId: string;
  storyId: string;
  language: CoverageLanguage | '';
}

export const EMPTY_ISSUE_FILTERS: IssueFilters = { search: '', severity: '', type: '', researcherId: '', storyId: '', language: '' };

export function filterIssues(issues: readonly CoverageIssue[], filters: IssueFilters): CoverageIssue[] {
  const search = filters.search.trim().toLowerCase();
  return issues.filter(
    (entry) =>
      (search === '' || (entry.participantCode ?? '').toLowerCase().includes(search)) &&
      (filters.severity === '' || entry.severity === filters.severity) &&
      (filters.type === '' || entry.type === filters.type) &&
      (filters.researcherId === '' || entry.researcherId === filters.researcherId) &&
      (filters.storyId === '' || entry.storyId === filters.storyId) &&
      (filters.language === '' || entry.language === filters.language),
  );
}

/* ---------- משימה מתוך ממצא ---------- */

const TASK_CATEGORIES: Partial<Record<CoverageIssueType, TaskCategory>> = {
  participant_without_recording: 'sessions',
  unclassified_recording: 'quality_review',
  missing_book: 'sessions',
  missing_age: 'sessions',
  missing_cdi: 'questionnaires',
  unresolved_page_turn: 'quality_review',
  presentation_unknown: 'quality_review',
  presentation_conflict: 'quality_review',
};

/**
 * טיוטת משימה מממצא. הכותרת קבועה לכל ממצא ואינה כוללת את קוד הנבדק/ת (הקישור לילד/ה
 * נשמר בשדה משלו), ולכן היא גם המפתח למניעת כפילות.
 */
export function taskDraftOf(entry: CoverageIssue, title: string): TaskDraft {
  return {
    ...createTaskDraft(null),
    title: title.slice(0, MAX_TASK_TITLE_LENGTH),
    category: TASK_CATEGORIES[entry.type] ?? 'mapping',
    participantId: entry.childId ?? '',
    recordingId: entry.recordingId ?? '',
  };
}

/** משימה פתוחה שכבר קיימת לאותו ממצא. `null` – אפשר ליצור. */
export function findOpenTask(dataset: StudyDataset, draft: TaskDraft) {
  return (
    dataset.tasks.find(
      (task) =>
        task.status !== 'done' &&
        task.title === draft.title &&
        (task.participantId ?? '') === draft.participantId &&
        (task.recordingId ?? '') === draft.recordingId,
    ) ?? null
  );
}
