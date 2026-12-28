import type {
  ChildParticipant,
  CoverageCell,
  CoverageLanguage,
  CoverageModel,
  CoverageRow,
  CoverageStatus,
  Questionnaire,
  ReadinessAction,
  ReadinessCell,
  ReadinessStatus,
  Session,
  StudyDataset,
} from '../models';
import type { ChildAnalysis } from './analysisExports';
import { excludeArchived } from './archive';
import { h3StatusGroup, type H3StatusGroup } from './h3Assessment';

/*
 * מוכנות הילדים לניתוח (שלב 21A). הזכאות לכל השערה נקבעת ב-`assessAnalysis` בלבד, באותם
 * כללים של עמוד ההכנה לניתוח ושל קובצי JASP. כאן היא רק מתורגמת לסטטוס תפעולי, עם
 * הסיבות המקוריות ועם הפעולה הבאה. שלמות תפעולית וזכאות הן שני דברים שונים: ילד/ה יכול/ה
 * להיות זכאי/ת גם כשיש עוד כפולות שלא אושרו, וזה מסומן כ"כיסוי חלקי".
 */

export interface ChildReadiness {
  child: ChildParticipant;
  analysis: ChildAnalysis;
  /** המפגש שהמוכנות מתייחסת אליו: זה שנבחר לחישוב, או המפגש היחיד. */
  session: Session | null;
  researcherId: string | null;
  rows: Record<CoverageLanguage, CoverageRow | null>;
  hebrew: ReadinessCell;
  english: ReadinessCell;
  questionnaire: ReadinessCell;
  age: ReadinessCell;
  pageTurn: ReadinessCell;
  h1: ReadinessCell;
  h2: ReadinessCell;
  h3: ReadinessCell;
  action: ReadinessAction;
  approvedSpreads: number;
  /** כפולות שהוצגו וטרם אושרו, ושטרם נקבע אם הוצגו. */
  unresolvedSpreads: number;
}

const cell = (status: ReadinessStatus, reasons: readonly string[] = [], isPartial = false): ReadinessCell => ({
  status,
  reasons: [...new Set(reasons)],
  isPartial,
});

const REVIEW: ReadonlySet<CoverageStatus> = new Set(['conflict', 'mapping_problem']);
const WAITING: ReadonlySet<CoverageStatus> = new Set([
  'mapped_pending_review',
  'awaiting_coordinate_verification',
  'partially_complete',
  'missing_aoi',
  'no_valid_fixations',
]);

/** כפולות שמשפיעות על השלמות: שהוצגו ולא הוחרגו, ושאינן מאושרות. */
export function openCells(row: CoverageRow): CoverageCell[] {
  return row.cells.filter(
    (entry) => entry.status !== 'approved' && entry.status !== 'not_presented' && entry.status !== 'excluded' && entry.status !== 'not_applicable',
  );
}

function languageCell(row: CoverageRow | null, ratio: number | null, hasMeasurement: boolean): ReadinessCell {
  if (row === null) return cell('missing', ['no_session']);
  const open = openCells(row);
  const statuses = [...new Set(open.map((entry) => entry.status))];
  const isPartial = open.some((entry) => entry.presentation === 'presented');
  if (statuses.some((status) => REVIEW.has(status))) return cell('needs_review', statuses, ratio !== null && isPartial);
  if (ratio !== null) {
    if (!isPartial) return cell('ready', statuses);
    return cell(statuses.some((status) => WAITING.has(status)) ? 'awaiting_approval' : 'missing', statuses, true);
  }
  if (row.issues.length > 0 && row.edition === null) return cell('missing', row.issues);
  if (row.availableRecordingCount === 0) return cell('missing', ['missing_recording']);
  if (statuses.some((status) => WAITING.has(status))) return cell(hasMeasurement ? 'awaiting_approval' : 'undetermined', statuses);
  if (!hasMeasurement) return cell('undetermined', ['no_run', ...statuses]);
  return cell('missing', statuses.length === 0 ? ['no_approved_sections'] : statuses);
}

function questionnaireCell(questionnaires: readonly Questionnaire[]): ReadinessCell {
  const [only] = questionnaires;
  if (only === undefined) return cell('missing', ['cdi_missing']);
  if (questionnaires.length > 1) return cell('needs_review', ['cdi_multiple']);
  if (only.status !== 'completed') return cell('missing', ['cdi_not_completed']);
  if (only.vocabularyScore === null) return cell('missing', ['cdi_score_missing']);
  return cell('ready');
}

const H3_STATUS: Record<H3StatusGroup, ReadinessStatus> = {
  eligible: 'ready',
  needs_adjudication: 'needs_review',
  pending_approval: 'awaiting_approval',
  not_reviewed: 'missing',
  excluded: 'not_included',
};

/** הסטטוס של השערת מבט שאינה זכאית: נגזר ממה שחסר בשפות, בלי להמציא כלל חדש. */
function gazeStatus(languages: readonly ReadinessCell[], hasMeasurement: boolean): ReadinessStatus {
  if (!hasMeasurement) return 'undetermined';
  const blocking = languages.filter((entry) => entry.status !== 'ready').map((entry) => entry.status);
  for (const status of ['needs_review', 'missing', 'awaiting_approval', 'undetermined'] as const) {
    if (blocking.includes(status)) return status;
  }
  return 'missing';
}

function hypothesisOne(analysis: ChildAnalysis, languages: readonly ReadinessCell[], hasMeasurement: boolean): ReadinessCell {
  const { h1 } = analysis;
  if (h1.eligible) return cell('ready', [], languages.some((entry) => entry.isPartial));
  if (h1.reason === 'withdrawn') return cell('not_included', ['withdrawn']);
  if (h1.reason === 'session_selection_required') return cell('needs_review', [h1.reason]);
  return cell(gazeStatus(languages, hasMeasurement), hasMeasurement ? [h1.reason, ...h1.details] : ['no_run']);
}

function hypothesisTwo(analysis: ChildAnalysis, h1: ReadinessCell, hasMeasurement: boolean): ReadinessCell {
  const { h2 } = analysis;
  if (h2.eligible) return cell('ready', [], h1.isPartial);
  if (h2.reason === 'withdrawn') return cell('not_included', ['withdrawn']);
  const reasons = [h2.reason, ...h2.details].filter((reason) => !reason.startsWith('h1_') && !/^(he|en|session)_/.test(reason));
  const others = reasons.filter((reason) => reason !== 'pa_mean_missing' && reason !== 'cdi_scoring_not_verified');
  const listed = hasMeasurement ? reasons : ['no_run', ...others];
  if (others.length > 0) return cell(others.every((reason) => reason === 'cdi_multiple') ? 'needs_review' : 'missing', listed);
  if (analysis.pa.paMean === null) return cell(h1.status === 'ready' ? 'missing' : h1.status, listed);
  return cell('awaiting_approval', listed);
}

const STATUS_ACTIONS: readonly (readonly [CoverageStatus, ReadinessAction])[] = [
  ['conflict', 'resolve_conflict'],
  ['mapping_problem', 'review_mapping'],
  ['missing_recording', 'add_recording'],
  ['presentation_unknown', 'document_presentation'],
  ['missing_enrichment', 'import_enrichment'],
  ['enrichment_unknown', 'import_enrichment'],
  ['missing_reference', 'prepare_reference'],
  ['missing_aoi', 'approve_aoi'],
  ['awaiting_coordinate_verification', 'verify_coordinates'],
  ['no_valid_fixations', 'review_mapping'],
  ['mapped_pending_review', 'review_mapping'],
  ['partially_complete', 'review_mapping'],
];

/** הפעולה הבאה, לפי סדר העבודה: תיעוד, הקלטה, סיווג, מהדורה, מיפוי, ולבסוף שאלון ו-H3. */
function nextAction(entry: Omit<ChildReadiness, 'action'>, unclassified: number, hasMeasurement: boolean): ReadinessAction {
  if (entry.child.status === 'withdrawn') return 'none';
  if (entry.analysis.pa.selectionRequired) return 'choose_session';
  if (entry.session === null) return 'document_session';
  const rows = [entry.rows.hebrew, entry.rows.english].flatMap((row) => (row === null ? [] : [row]));
  if (unclassified > 0) return 'classify_recordings';
  if (rows.length > 0 && rows.every((row) => row.availableRecordingCount === 0)) return 'add_recording';
  if (rows.some((row) => row.issues.includes('book_unknown'))) return 'document_book';
  if (rows.some((row) => row.issues.includes('edition_missing') || row.issues.includes('edition_ambiguous'))) return 'prepare_reference';
  const statuses = new Set(rows.flatMap(openCells).map((item) => item.status));
  const action = STATUS_ACTIONS.find(([status]) => statuses.has(status))?.[1];
  if (action === 'review_mapping' && !hasMeasurement) return 'select_run';
  if (action !== undefined) return action;
  if (entry.questionnaire.status !== 'ready') return 'complete_questionnaire';
  if (entry.age.status !== 'ready') return 'enter_age';
  if (entry.h2.reasons.includes('cdi_scoring_not_verified')) return 'confirm_cdi_scoring';
  if (entry.h3.status === 'missing') return 'code_page_turn';
  if (entry.h3.status === 'awaiting_approval' || entry.h3.status === 'needs_review') return 'decide_h3';
  return hasMeasurement ? 'none' : 'select_run';
}

export function buildReadiness(source: StudyDataset, model: CoverageModel, analyses: readonly ChildAnalysis[]): ChildReadiness[] {
  const dataset = excludeArchived(source);
  const hasMeasurement = model.measurement !== null;
  const sessionsOf = new Map<string, Session[]>();
  for (const session of dataset.sessions) sessionsOf.set(session.childId, [...(sessionsOf.get(session.childId) ?? []), session]);
  const rowsOf = new Map<string, CoverageRow[]>();
  for (const row of model.rows) rowsOf.set(row.session.id, [...(rowsOf.get(row.session.id) ?? []), row]);
  const unclassified = new Map<string, number>();
  for (const recording of dataset.recordings) {
    if (recording.classificationStatus === 'pending' && recording.conditionId === null) {
      unclassified.set(recording.sessionId, (unclassified.get(recording.sessionId) ?? 0) + 1);
    }
  }

  return analyses.map((analysis) => {
    const { child, pa } = analysis;
    const sessions = sessionsOf.get(child.id) ?? [];
    const [only] = sessions;
    const session = pa.session ?? (sessions.length === 1 && only !== undefined ? only : null);
    const sessionRows = session === null ? [] : (rowsOf.get(session.id) ?? []);
    const rows = {
      hebrew: sessionRows.find((row) => row.language === 'hebrew') ?? null,
      english: sessionRows.find((row) => row.language === 'english') ?? null,
    };
    const hebrew = languageCell(rows.hebrew, pa.hebrew.ratio, hasMeasurement);
    const english = languageCell(rows.english, pa.english.ratio, hasMeasurement);
    const h1 = hypothesisOne(analysis, [hebrew, english], hasMeasurement);
    const { outcome } = analysis.h3;
    const h3 = cell(H3_STATUS[h3StatusGroup(outcome)], outcome.status === 'eligible' ? [] : [outcome.reason]);
    const own = [rows.hebrew, rows.english].flatMap((row) => row?.cells ?? []);
    const entry = {
      child,
      analysis,
      session,
      researcherId: session?.researcherId ?? null,
      rows,
      hebrew,
      english,
      questionnaire: questionnaireCell(dataset.questionnaires.filter((item) => item.childId === child.id && item.type === 'CDI-III')),
      age: session === null ? cell('missing', ['no_session']) : session.ageMonths === null ? cell('missing', ['age_missing']) : cell('ready'),
      pageTurn: h3,
      h1,
      h2: hypothesisTwo(analysis, h1, hasMeasurement),
      h3,
      approvedSpreads: own.filter((item) => item.status === 'approved').length,
      unresolvedSpreads: [rows.hebrew, rows.english].reduce((sum, row) => sum + (row === null ? 0 : openCells(row).length), 0),
    };
    return { ...entry, action: nextAction(entry, session === null ? 0 : (unclassified.get(session.id) ?? 0), hasMeasurement) };
  });
}
