import type {
  EnrichmentBatchItem,
  EnrichmentItemPatch,
  EnrichmentItemResult,
  NewResearchAcquisition,
  ResearchEnrichment,
  ResearchFileFailure,
  ResearchFileSnapshot,
  StudyDataset,
} from '../models';
import { toResearchFileFailure, type ArchiveOptions } from '../repositories';
import { sha256Hex } from '../utils/sha256';
import { reviewExport, type ReviewedExport } from './enrichmentImport';
import { PUPIL_EXPORT_PARSER_VERSION, readPupilZip } from './pupilExport';
import { storedEnrichmentOf } from './pupilStorage';
import {
  acquisitionRecordOf,
  cloudProblemOf,
  EMPTY_ACQUISITION,
  reasonCodeOf,
  stopsQueue,
  type AcquisitionProblem,
  type AcquisitionResult,
} from './recordingAcquisition';
import { filesOfEnrichment } from './researchFiles';

/*
 * מנוע האיסוף של אצוות העשרות (שלב 22A). הוא רץ בדפדפן, וכל צעד נרשם במסד לפני הצעד הבא:
 * תפיסה → הורדה → קריאה ובדיקה → שמירה → דיווח. סגירה באמצע אינה פוגעת במה שהסתיים, ופריט
 * שנקטע נקרא שוב: תוכן שכבר שמור מזוהה לפי הגיבוב ואינו נשמר פעמיים.
 *
 * המנוע אינו מאשר דבר. הוא שומר ייצוא רק כשכל הקלטה בו מזוהה במחקר, וכשאינו מחליף תוצאה
 * שכבר אושרה. כל השאר ממתין להחלטה.
 */

export const COLLECTION_CONCURRENCY = 2;
export const MAX_AUTOMATIC_ATTEMPTS = 3;

/** למה פריט ממתין להחלטה של אדם. */
export type CollectionReviewReason =
  | 'changed_revision'
  | 'possible_revision'
  | 'reverted_content'
  | 'several_exports'
  | 'fixations_missing'
  | 'recordings_missing'
  | 'unmatched_recording'
  | 'ambiguous_recording';

/* ---------- החלטה על תוכן ---------- */

/** הגרסה הפעילה האחרונה בשרשרת שמתחילה בייצוא. `null` – הועבר לארכיון. */
export function headOf(snapshot: ResearchFileSnapshot, enrichment: ResearchEnrichment): ResearchEnrichment | null {
  const active = snapshot.enrichments.filter((entry) => entry.archivedAt === null);
  let head = active.find((entry) => entry.id === enrichment.id) ?? null;
  for (let step = 0; head !== null && step < active.length; step += 1) {
    const current: ResearchEnrichment = head;
    const next = active.find((entry) => entry.replacesEnrichmentId === current.id);
    if (next === undefined) break;
    head = next;
  }
  return head;
}

/** הייצוא השמור שנאסף לאחרונה מהעשרה זו, לפי המזהה שלה ב-Pupil Cloud. */
export function collectedEnrichmentOf(snapshot: ResearchFileSnapshot, pupilEnrichmentId: string): ResearchEnrichment | null {
  const imported = (snapshot.collection?.items ?? [])
    .filter((item) => item.pupilEnrichmentId === pupilEnrichmentId && item.status === 'imported')
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
  for (const item of imported) {
    const stored = snapshot.enrichments.find((entry) => entry.id === item.enrichmentId);
    const head = stored === undefined ? null : headOf(snapshot, stored);
    if (head !== null) return head;
  }
  return null;
}

/** יש בריצה פעילה אישור של מקטע בייצוא. החלפה שלו דורשת החלטה מפורשת. */
export function hasApprovedSections(dataset: StudyDataset, groupSha256: string): boolean {
  const active = new Set(dataset.analysisRuns.filter((run) => run.archivedOn === null).map((run) => run.id));
  return dataset.analysisSectionReviews.some(
    (review) => review.decision === 'approved' && review.groupSha256 === groupSha256 && active.has(review.runId),
  );
}

function exportImageShaOf(snapshot: ResearchFileSnapshot, enrichment: ResearchEnrichment): string | null {
  return filesOfEnrichment(snapshot.files, enrichment).files.find((file) => file.kind === 'export_reference_image')?.sha256 ?? null;
}

export type ImportDecision =
  | { action: 'store'; replaces: ResearchEnrichment | null; result: EnrichmentItemResult }
  | { action: 'keep'; enrichment: ResearchEnrichment }
  | { action: 'review'; reason: CollectionReviewReason; candidate: ResearchEnrichment | null }
  | { action: 'refuse'; failure: ResearchFileFailure };

/**
 * מה לעשות בתוכן שהורד. סדר הבדיקה: זהות לפי גיבוב; המזהה של ההעשרה ב-Pupil Cloud; ולבסוף
 * הקלטה משותפת עם אותה תמונה בדיוק, שהיא רמז בלבד ולכן תמיד ממתינה להחלטה.
 */
export function decideImport(
  dataset: StudyDataset,
  snapshot: ResearchFileSnapshot,
  item: Pick<EnrichmentBatchItem, 'pupilEnrichmentId' | 'decision' | 'groupSha256' | 'candidateEnrichmentId'>,
  review: ReviewedExport,
): ImportDecision {
  const { blocker, group } = review;
  if (blocker === 'too_large') return { action: 'refuse', failure: 'too_large' };
  if (blocker !== null) return { action: 'review', reason: blocker, candidate: null };

  const same = storedEnrichmentOf(snapshot, group.id);
  if (same !== null) {
    const head = headOf(snapshot, same);
    if (head !== null && head.id !== same.id) return { action: 'review', reason: 'reverted_content', candidate: head };
    return review.stored === null ? { action: 'store', replaces: null, result: 'imported' } : { action: 'keep', enrichment: same };
  }

  const known = collectedEnrichmentOf(snapshot, item.pupilEnrichmentId);
  const imageSha = group.referenceImage?.sha256 ?? null;
  const [similar] =
    known !== null || imageSha === null
      ? []
      : review.candidates
          .filter((entry) => exportImageShaOf(snapshot, entry) === imageSha)
          .sort((a, b) => b.storedAt.localeCompare(a.storedAt));
  const candidate = known ?? similar ?? null;
  if (candidate === null) return { action: 'store', replaces: null, result: 'imported' };

  // החלטה תקפה רק לתוכן ולייצוא שעליהם ניתנה.
  if (item.decision !== null && item.groupSha256 === group.id && item.candidateEnrichmentId === candidate.id) {
    return item.decision === 'replace'
      ? { action: 'store', replaces: candidate, result: 'revision' }
      : { action: 'store', replaces: null, result: 'imported' };
  }
  if (known === null) return { action: 'review', reason: 'possible_revision', candidate };
  return hasApprovedSections(dataset, known.groupSha256)
    ? { action: 'review', reason: 'changed_revision', candidate }
    : { action: 'store', replaces: known, result: 'revision' };
}

/* ---------- תקלות ---------- */

const TRANSIENT_CLOUD = new Set([
  'upstream_timeout',
  'upstream_unavailable',
  'service_unreachable',
  'rate_limited',
  'transfer_interrupted',
  'export_not_ready',
  'study_data_unavailable',
  'membership_check_unavailable',
]);

/** תקלה חולפת של קריאה: מותר לנסות שוב אוטומטית. הקריאות אינן משנות דבר ב-Pupil Cloud. */
export function isTransient(problem: AcquisitionProblem): boolean {
  if (problem.source === 'archive') return false;
  if (problem.source === 'storage') return ['network', 'rate_limited', 'conflict'].includes(problem.failure);
  return problem.reason === null ? problem.failure === 'unavailable' : TRANSIENT_CLOUD.has(problem.reason);
}

/** ההמתנה לפני הניסיון הבא, בשניות. בקשה מפורשת של Pupil Cloud קובעת את המינימום. */
export function retryDelaySeconds(problem: AcquisitionProblem, attempt: number): number {
  const asked = problem.source === 'cloud' ? (problem.retryAfterSeconds ?? 0) : 0;
  const base = problem.source === 'cloud' && problem.reason === 'export_not_ready' ? 60 : 10;
  return Math.min(Math.max(asked, base * 2 ** Math.max(attempt - 1, 0)), 86_400);
}

/** תקלה שתפגע גם בפריט הבא: כל ההורדות ממתינות, לא רק הפריט. */
function holdsAll(problem: AcquisitionProblem): boolean {
  if (problem.source === 'archive') return false;
  if (problem.source === 'storage') return problem.failure !== 'conflict';
  return problem.reason === null || ['rate_limited', 'upstream_unavailable', 'service_unreachable'].includes(problem.reason);
}

/* ---------- המנוע ---------- */

export type CollectionPhase = 'downloading' | 'reading' | 'storing';

export interface CollectionProgress {
  phase: CollectionPhase;
  received: number;
  total: number | null;
}

export interface StoreResult {
  stored: number;
  alreadyStored: number;
  failed: number;
  failure: ResearchFileFailure | null;
}

export interface CollectorDeps {
  dataset: () => StudyDataset | null;
  /** המרשם העדכני, כפי שנקרא לאחרונה. */
  snapshot: () => ResearchFileSnapshot | null;
  refresh: () => Promise<void>;
  updateItem: (item: Pick<EnrichmentBatchItem, 'id' | 'version'>, patch: EnrichmentItemPatch) => Promise<void>;
  download: (pupilEnrichmentId: string, options: ArchiveOptions) => Promise<Uint8Array>;
  /** שומר את קובצי הייצוא ואז רושם אותו. המרשם נקרא מחדש לפני שהפעולה חוזרת. */
  store: (review: ReviewedExport, replaces: ResearchEnrichment | null, signal: AbortSignal) => Promise<StoreResult>;
  recordAcquisition: (record: NewResearchAcquisition) => Promise<void>;
  onProgress: (itemId: string, progress: CollectionProgress | null) => void;
  /** המועד שעד אליו כל ההורדות ממתינות. `null` – אין המתנה. */
  onHold: (until: number | null) => void;
  now: () => number;
  wait: (ms: number, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
}

export type CollectionEnd =
  | { status: 'finished' }
  /** פריטים שנותרו נמצאים בעבודה אצל חבר/ה אחר/ת. */
  | { status: 'busy_elsewhere' }
  | { status: 'stopped' }
  | { status: 'paused'; problem: AcquisitionProblem };

const DEFER_MS = 5_000;
const MAX_DEFERRALS = 3;

/** מעבד את הפריטים הפתוחים של אצווה עד שאין עוד מה לעשות, או עד תקלה שמצריכה אדם. */
export async function runCollection(batchId: string, deps: CollectorDeps): Promise<CollectionEnd> {
  const items = new Map<string, EnrichmentBatchItem>();
  const active = new Map<string, Promise<void>>();
  const deferred = new Map<string, { until: number; count: number }>();
  const settled = new Set<string>();
  let hold = 0;
  let stop: AcquisitionProblem | null = null;

  const sync = () => {
    for (const item of deps.snapshot()?.collection?.items ?? []) {
      if (item.batchId !== batchId) continue;
      const known = items.get(item.id);
      if (known === undefined || item.version > known.version) items.set(item.id, item);
    }
  };
  sync();
  // פריט שנקטע אצל אותו/ה חבר/ה (רענון, לשונית אחרת) נתפס שוב פעם אחת בלבד, בהמשך יזום.
  const interrupted = new Set([...items.values()].filter((item) => item.status === 'running' && item.isClaimedByMe).map((item) => item.id));

  /** מתי אפשר לתפוס את הפריט. `null` – לא בריצה זו. */
  const dueAt = (item: EnrichmentBatchItem): number | null => {
    if (active.has(item.id) || settled.has(item.id)) return null;
    const later = deferred.get(item.id)?.until ?? 0;
    if (item.status === 'queued') return Math.max(later, item.nextAttemptAt === null ? 0 : Date.parse(item.nextAttemptAt));
    if (item.status !== 'running') return null;
    if (interrupted.has(item.id)) return later;
    return item.claimedUntil !== null && Date.parse(item.claimedUntil) <= deps.now() ? later : null;
  };

  const defer = (id: string) => {
    const count = (deferred.get(id)?.count ?? 0) + 1;
    deferred.set(id, { until: deps.now() + DEFER_MS, count });
    if (count >= MAX_DEFERRALS) settled.add(id);
  };
  const problemOf = (error: unknown): AcquisitionProblem => ({ source: 'storage', failure: toResearchFileFailure(error) });

  /** מדווח, ושומר את הגרסה החדשה בזיכרון כדי שלא תידרש קריאה מחדש אחרי כל צעד. */
  const update = async (id: string, patch: EnrichmentItemPatch): Promise<AcquisitionProblem | null> => {
    const item = items.get(id);
    if (item === undefined) return { source: 'storage', failure: 'failed' };
    try {
      await deps.updateItem(item, patch);
    } catch (error) {
      return problemOf(error);
    }
    items.set(id, {
      ...item,
      status: patch.status,
      nextAttemptAt: patch.status === 'queued' ? new Date(deps.now() + (patch.retryAfterSeconds ?? 0) * 1000).toISOString() : null,
      version: item.version + 1,
    });
    return null;
  };
  /** דיווח בסוף העבודה על פריט. תקלת רשת חולפת אינה מאבדת את התוצאה. */
  const report = async (id: string, patch: EnrichmentItemPatch) => {
    for (let attempt = 1; ; attempt += 1) {
      const problem = await update(id, patch);
      if (problem === null) {
        if (patch.status !== 'queued') settled.add(id);
        return;
      }
      if (attempt < MAX_AUTOMATIC_ATTEMPTS && problem.source === 'storage' && problem.failure === 'network' && !deps.signal.aborted) {
        await deps.wait(2_000 * attempt, deps.signal);
        continue;
      }
      // הפריט השתנה בידי אחר/ת (או בוטל), או שהדיווח נכשל: הוא אינו נתפס שוב בריצה זו.
      settled.add(id);
      if (problem.source === 'storage' && !['conflict', 'forbidden'].includes(problem.failure)) stop ??= problem;
      await deps.refresh();
      return;
    }
  };

  const fail = async (id: string, problem: AcquisitionProblem, patch: Omit<EnrichmentItemPatch, 'status'>) => {
    const reasonCode = reasonCodeOf(problem) ?? 'failed';
    const attempt = items.get(id)?.attemptCount ?? MAX_AUTOMATIC_ATTEMPTS;
    if (isTransient(problem)) {
      const seconds = retryDelaySeconds(problem, attempt);
      if (holdsAll(problem)) {
        hold = Math.max(hold, deps.now() + seconds * 1000);
        deps.onHold(hold);
      }
      await report(id, attempt < MAX_AUTOMATIC_ATTEMPTS ? { ...patch, status: 'queued', reasonCode, retryAfterSeconds: seconds } : { ...patch, status: 'failed', reasonCode });
      return;
    }
    if (stopsQueue(problem)) {
      // התחברות, הגדרות או מכסה: הפריט חוזר לתור, וההמשך ביוזמת החוקר/ת.
      stop ??= problem;
      await report(id, { ...patch, status: 'queued', reasonCode });
      return;
    }
    await report(id, { ...patch, status: 'failed', reasonCode });
  };

  const record = async (pupilEnrichmentId: string, result: AcquisitionResult) => {
    const entry = acquisitionRecordOf({ enrichmentId: pupilEnrichmentId }, result);
    if (entry === null || (deps.snapshot()?.acquisitions ?? null) === null) return;
    // היומן משני לפריט עצמו: כישלון ברישום אינו מבטל תוצאה.
    await deps.recordAcquisition(entry).catch(() => undefined);
  };

  const collect = async (item: EnrichmentBatchItem): Promise<void> => {
    const { id, pupilEnrichmentId } = item;
    const release = () => report(id, { status: 'queued' });
    deps.onProgress(id, { phase: 'downloading', received: 0, total: null });
    let bytes: Uint8Array;
    try {
      bytes = await deps.download(pupilEnrichmentId, {
        signal: deps.signal,
        onProgress: ({ received, total }) => {
          deps.onProgress(id, { phase: 'downloading', received, total });
        },
      });
    } catch (error) {
      const problem = cloudProblemOf(error, deps.signal);
      if (problem === null) return release();
      await record(pupilEnrichmentId, { ...EMPTY_ACQUISITION, outcome: 'failed', problem });
      return fail(id, problem, {});
    }
    deps.onProgress(id, { phase: 'reading', received: bytes.byteLength, total: bytes.byteLength });
    // חידוש התפיסה לפני השמירה: אם האצווה בוטלה או שחבר/ה אחר/ת המשיך/ה, דבר אינו נשמר.
    const renewal = deps.signal.aborted ? null : await update(id, { status: 'running' });
    if (renewal !== null) {
      if (renewal.source === 'storage' && ['conflict', 'forbidden'].includes(renewal.failure)) {
        settled.add(id);
        return deps.refresh();
      }
      return fail(id, renewal, {});
    }
    const archive = { archiveSha256: await sha256Hex(bytes), archiveBytes: bytes.byteLength, parserVersion: PUPIL_EXPORT_PARSER_VERSION };
    const read = await readPupilZip(bytes, '');
    if (deps.signal.aborted) return release();
    const [group, ...others] = read.groups;
    if (group === undefined) {
      const problem: AcquisitionProblem = { source: 'archive', reason: read.issue === null ? 'files_not_found' : 'archive_unreadable' };
      await record(pupilEnrichmentId, { ...EMPTY_ACQUISITION, archiveSha256: archive.archiveSha256, archiveBytes: archive.archiveBytes, outcome: 'failed', problem });
      return fail(id, problem, archive);
    }
    if (others.length > 0) return report(id, { ...archive, status: 'needs_review', reasonCode: 'several_exports' satisfies CollectionReviewReason });

    const dataset = deps.dataset();
    const before = deps.snapshot();
    if (dataset === null || before === null) return fail(id, { source: 'storage', failure: 'not_ready' }, archive);
    const review = reviewExport(dataset, before, group);
    const facts = {
      ...archive,
      groupSha256: group.id,
      recordingCount: review.recordings.length,
      unmatchedCount: new Set(review.files.flatMap((entry) => entry.match.unmatchedRefs)).size,
    };
    const decision = decideImport(dataset, before, item, review);
    const found = review.files.filter((entry) => entry.match.blocker === null).length;
    const result: AcquisitionResult = {
      ...EMPTY_ACQUISITION,
      archiveSha256: archive.archiveSha256,
      archiveBytes: archive.archiveBytes,
      found,
      outcome: 'nothing_new',
      problem: null,
    };
    if (decision.action === 'refuse') return fail(id, { source: 'storage', failure: decision.failure }, facts);
    if (decision.action === 'review') {
      return report(id, { ...facts, status: 'needs_review', reasonCode: decision.reason, candidateEnrichmentId: decision.candidate?.id ?? null });
    }
    if (decision.action === 'keep') {
      await record(pupilEnrichmentId, { ...result, alreadyStored: found });
      return report(id, { ...facts, status: 'imported', result: 'already_imported', enrichmentId: decision.enrichment.id });
    }

    deps.onProgress(id, { phase: 'storing', received: bytes.byteLength, total: bytes.byteLength });
    const stored = await deps.store(review, decision.replaces, deps.signal);
    const enrichment = storedEnrichmentOf(deps.snapshot(), group.id);
    if (enrichment !== null && (stored.failure === null || stored.failure === 'duplicate')) {
      const isNew = stored.failure === null;
      await record(pupilEnrichmentId, { ...result, stored: stored.stored, alreadyStored: stored.alreadyStored, outcome: stored.stored > 0 ? 'stored' : 'nothing_new' });
      return report(id, { ...facts, status: 'imported', result: isNew ? decision.result : 'already_imported', enrichmentId: enrichment.id });
    }
    if (deps.signal.aborted || stored.failure === 'cancelled') return release();
    const problem: AcquisitionProblem = { source: 'storage', failure: stored.failure ?? 'failed' };
    await record(pupilEnrichmentId, {
      ...result,
      stored: stored.stored,
      alreadyStored: stored.alreadyStored,
      failed: stored.failed,
      outcome: stored.stored > 0 ? 'partial' : 'failed',
      problem,
    });
    return fail(id, problem, facts);
  };

  const start = async (item: EnrichmentBatchItem): Promise<void> => {
    interrupted.delete(item.id);
    const problem = await update(item.id, { status: 'running' });
    if (problem === null) {
      const claimed = items.get(item.id);
      if (claimed !== undefined) items.set(item.id, { ...claimed, attemptCount: item.attemptCount + (item.status === 'queued' ? 1 : 0) });
      await collect(claimed ?? item);
    } else if (problem.source === 'storage' && problem.failure === 'conflict') {
      defer(item.id);
      await deps.refresh();
    } else if (isTransient(problem)) {
      defer(item.id);
    } else {
      stop ??= problem;
    }
  };

  const openItems = () => [...items.values()].filter((item) => item.status === 'queued' || item.status === 'running');
  const isStopped = () => stop !== null || deps.signal.aborted;
  for (;;) {
    sync();
    if (!isStopped()) {
      const due = [...items.values()]
        .flatMap((item) => {
          const at = dueAt(item);
          return at === null ? [] : [{ item, at: Math.max(at, hold) }];
        })
        .sort((a, b) => a.at - b.at || (a.item.id < b.item.id ? -1 : 1));
      for (const { item, at } of due) {
        if (active.size >= COLLECTION_CONCURRENCY || at > deps.now()) break;
        active.set(
          item.id,
          start(item).finally(() => {
            active.delete(item.id);
            deps.onProgress(item.id, null);
          }),
        );
      }
      const [next] = due;
      if (active.size === 0 && next !== undefined) {
        await deps.wait(Math.max(next.at - deps.now(), 0), deps.signal);
        deps.onHold(null);
        continue;
      }
    }
    if (active.size === 0) break;
    await Promise.race(active.values());
  }
  deps.onHold(null);
  await deps.refresh();
  sync();
  if (stop !== null) return { status: 'paused', problem: stop };
  if (deps.signal.aborted) return { status: 'stopped' };
  return openItems().length === 0 ? { status: 'finished' } : { status: 'busy_elsewhere' };
}
