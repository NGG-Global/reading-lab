import type {
  CloudEnrichment,
  CoverageLanguage,
  EnrichmentBatch,
  EnrichmentBatchItem,
  ResearchEnrichment,
  ResearchFileSnapshot,
  StoryId,
} from '../models';
import { codeCollator } from '../utils/collation';
import { collectedEnrichmentOf } from './enrichmentCollector';
import { lastImportOf } from './enrichmentImport';
import type { EnrichmentInventoryRow } from './enrichmentInventory';
import { parseEnrichmentName, type BookAlias } from './enrichmentNames';
import { replacedEnrichmentIds } from './researchFiles';

/*
 * השורות של עמוד "ניהול העשרות" (שלב 22A): מה שיש ב-Pupil Cloud, מה שנאסף ומה ששמור,
 * בשורה אחת לכל העשרה. דבר אינו נגזר משם בלבד: המקום נקבע מהתמונה, והשם הוא הצעה מסומנת.
 */

/**
 * האם העיבוד ב-Pupil Cloud הסתיים. ערכי המצב אינם מתועדים, ולכן מצב שאינו מוכר הוא
 * `unknown`, ולא "מוכן".
 */
export type CloudReadiness = 'ready' | 'not_ready' | 'unknown' | 'not_listed';

const READY_TOKENS = new Set(['success', 'succeeded', 'successful', 'complete', 'completed', 'done', 'finished', 'computed', 'ready']);
const NOT_READY_TOKENS = new Set([
  'created', 'queued', 'pending', 'waiting', 'scheduled', 'draft', 'started', 'running', 'processing', 'in_progress', 'computing',
  'error', 'failed', 'failure', 'canceled', 'cancelled', 'aborted', 'not_started',
]);

export function readinessOf(cloud: CloudEnrichment | null): CloudReadiness {
  if (cloud === null) return 'not_listed';
  const token = (cloud.reportedStatus ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (READY_TOKENS.has(token)) return 'ready';
  return NOT_READY_TOKENS.has(token) ? 'not_ready' : 'unknown';
}

/** `downloaded_before` – יש הורדה ביומן, אך לא ידוע איזה ייצוא שמור הוא שלה. */
export type WorkspaceState =
  | 'not_collected'
  | 'downloaded_before'
  | 'queued'
  | 'running'
  | 'imported'
  | 'needs_review'
  | 'failed'
  | 'kept_existing';

export interface EnrichmentWorkspaceRow {
  key: string;
  /** `null` – ייצוא שמור שמקורו ב-Pupil Cloud אינו ידוע (יובא מהמכשיר, או לפני שלב זה). */
  pupilEnrichmentId: string | null;
  cloud: CloudEnrichment | null;
  readiness: CloudReadiness;
  /** הפריט האחרון של ההעשרה, בכל האצוות. */
  item: EnrichmentBatchItem | null;
  /** האצווה של הפריט בוטלה, ולכן הפריט אינו ממשיך ויש לאסוף שוב. */
  isBatchCancelled: boolean;
  stored: ResearchEnrichment | null;
  inventory: EnrichmentInventoryRow | null;
  state: WorkspaceState;
  /** מועד האיסוף המוצלח האחרון. */
  lastSyncedAt: string | null;
  /** Pupil Cloud מדווח על עדכון מאוחר מהאיסוף. */
  hasCloudUpdate: boolean;
  /** לפי התמונה. `null` – טרם נקבע. */
  book: { storyId: StoryId | null; language: CoverageLanguage | null } | null;
  /** המספר המחקרי, ובלעדיו המקום בין הכפולות. `null` – טרם נקבע, או שאינה כפולה. */
  spread: number | null;
  /** לפי השם בלבד. */
  suggestion: ReturnType<typeof parseEnrichmentName>;
}

/** הפריט האחרון של כל העשרה, לפי סדר האצוות. */
export function latestItems(snapshot: ResearchFileSnapshot | null): Map<string, EnrichmentBatchItem> {
  const { batches = [], items = [] } = snapshot?.collection ?? {};
  const started = new Map(batches.map((batch) => [batch.id, batch.startedAt]));
  const latest = new Map<string, EnrichmentBatchItem>();
  for (const item of items) {
    const known = latest.get(item.pupilEnrichmentId);
    if (known === undefined || (started.get(item.batchId) ?? '') > (started.get(known.batchId) ?? '')) latest.set(item.pupilEnrichmentId, item);
  }
  return latest;
}

function stateOf(item: EnrichmentBatchItem | null, stored: ResearchEnrichment | null, wasDownloaded: boolean): WorkspaceState {
  if (item === null || item.status === 'cancelled') {
    if (stored !== null) return item === null ? 'imported' : 'kept_existing';
    return wasDownloaded ? 'downloaded_before' : 'not_collected';
  }
  return item.status;
}

export function buildWorkspaceRows({
  cloud,
  snapshot,
  inventory,
  aliases,
}: {
  cloud: readonly CloudEnrichment[] | null;
  snapshot: ResearchFileSnapshot;
  inventory: readonly EnrichmentInventoryRow[];
  aliases: readonly BookAlias[];
}): EnrichmentWorkspaceRow[] {
  const items = latestItems(snapshot);
  const cancelled = new Set((snapshot.collection?.batches ?? []).filter((batch) => batch.cancelledAt !== null).map((batch) => batch.id));
  const byGroup = new Map(inventory.map((row) => [row.groupSha256, row]));
  const listed = new Map((cloud ?? []).map((entry) => [entry.enrichmentId, entry]));
  const placeOf = (row: EnrichmentInventoryRow | null) => ({
    book: row?.place == null ? null : { storyId: row.place.storyId, language: row.place.language },
    spread: row?.place?.researchNumber ?? row?.place?.ordinal ?? null,
  });
  const linked = new Set<string>();
  const rows = [...new Set([...listed.keys(), ...items.keys()])].map((id): EnrichmentWorkspaceRow => {
    const entry = listed.get(id) ?? null;
    const item = items.get(id) ?? null;
    const stored = collectedEnrichmentOf(snapshot, id);
    if (stored !== null) linked.add(stored.id);
    const row = stored === null ? null : (byGroup.get(stored.groupSha256) ?? null);
    const collectedAt = (snapshot.collection?.items ?? [])
      .filter((other) => other.pupilEnrichmentId === id && other.status === 'imported' && other.completedAt !== null)
      .reduce<string | null>((last, other) => (last === null || (other.completedAt ?? '') > last ? other.completedAt : last), null);
    const lastSyncedAt = collectedAt ?? lastImportOf(snapshot, id)?.acquiredAt ?? null;
    // החלטה להשאיר את הגרסה השמורה סוגרת גם היא את העדכון שעליו היא ניתנה.
    const settledAt = [lastSyncedAt, item?.completedAt ?? null].reduce<number>((last, at) => Math.max(last, at === null ? 0 : Date.parse(at)), 0);
    const updatedAt = entry?.reportedUpdatedAt ?? null;
    return {
      key: id,
      pupilEnrichmentId: id,
      cloud: entry,
      readiness: readinessOf(entry),
      item,
      isBatchCancelled: item !== null && cancelled.has(item.batchId),
      stored,
      inventory: row,
      state: stateOf(item, stored, lastSyncedAt !== null),
      lastSyncedAt,
      hasCloudUpdate: updatedAt !== null && settledAt > 0 && Date.parse(updatedAt) > settledAt,
      ...placeOf(row),
      suggestion: parseEnrichmentName(entry?.name ?? null, aliases),
    };
  });
  const replaced = replacedEnrichmentIds(snapshot.enrichments);
  for (const stored of snapshot.enrichments) {
    if (stored.archivedAt !== null || replaced.has(stored.id) || linked.has(stored.id)) continue;
    const row = byGroup.get(stored.groupSha256) ?? null;
    rows.push({
      key: stored.id,
      pupilEnrichmentId: null,
      cloud: null,
      readiness: 'not_listed',
      item: null,
      isBatchCancelled: false,
      stored,
      inventory: row,
      state: 'imported',
      lastSyncedAt: null,
      hasCloudUpdate: false,
      ...placeOf(row),
      suggestion: null,
    });
  }
  return rows;
}

/** אפשר לפתוח לה איסוף חדש: יש מזהה, והיא אינה באמצע איסוף. */
export function isCollectable(row: EnrichmentWorkspaceRow): boolean {
  return row.pupilEnrichmentId !== null && row.state !== 'queued' && row.state !== 'running' && row.readiness !== 'not_ready';
}

/** מה ש"איסוף כל המוכנות" כולל: מה שלא נאסף, או שעודכן ב-Pupil Cloud מאז. מצב לא מוכר נספר בנפרד. */
export function readyToCollect(rows: readonly EnrichmentWorkspaceRow[]): { ids: string[]; unknownStatus: number } {
  const wanted = rows.filter(
    (row) =>
      isCollectable(row) &&
      row.cloud !== null &&
      (row.state === 'not_collected' || row.state === 'downloaded_before' || (row.hasCloudUpdate && ['imported', 'kept_existing'].includes(row.state))),
  );
  return {
    ids: wanted.flatMap((row) => (row.pupilEnrichmentId === null ? [] : [row.pupilEnrichmentId])),
    unknownStatus: wanted.filter((row) => row.readiness === 'unknown').length,
  };
}

/* ---------- חיפוש, סינון, מיון וקיבוץ ---------- */

export type WorkspaceSortKey = 'name' | 'created' | 'updated' | 'recordings' | 'participants' | 'synced';
export type WorkspaceGrouping = 'none' | 'book' | 'state';

export interface WorkspaceQuery {
  search: string;
  state: WorkspaceState | '';
  /** `storyId|language`, או `none` כשהספר טרם נקבע. */
  book: string;
  sort: { key: WorkspaceSortKey; direction: 'asc' | 'desc' };
}

export const EMPTY_WORKSPACE_QUERY: WorkspaceQuery = { search: '', state: '', book: '', sort: { key: 'name', direction: 'asc' } };

export function bookKeyOf(row: EnrichmentWorkspaceRow): string {
  return row.book === null ? 'none' : `${row.book.storyId ?? ''}|${row.book.language ?? ''}`;
}

function sortValue(row: EnrichmentWorkspaceRow, key: WorkspaceSortKey): string | number | null {
  switch (key) {
    case 'name':
      return row.cloud?.name ?? null;
    case 'created':
      return row.cloud?.reportedCreatedAt ?? null;
    case 'updated':
      return row.cloud?.reportedUpdatedAt ?? null;
    case 'recordings':
      return row.inventory?.recordingIds.length ?? null;
    case 'participants':
      return row.inventory?.participantCodes.length ?? null;
    case 'synced':
      return row.lastSyncedAt;
  }
}

export function queryWorkspace(rows: readonly EnrichmentWorkspaceRow[], query: WorkspaceQuery): EnrichmentWorkspaceRow[] {
  const text = query.search.trim().toLowerCase();
  const sign = query.sort.direction === 'asc' ? 1 : -1;
  return rows
    .filter(
      (row) =>
        (query.state === '' || row.state === query.state) &&
        (query.book === '' || bookKeyOf(row) === query.book) &&
        (text === '' ||
          [row.cloud?.name ?? '', row.pupilEnrichmentId ?? '', ...(row.inventory?.participantCodes ?? [])].some((value) => value.toLowerCase().includes(text))),
    )
    .sort((a, b) => {
      const left = sortValue(a, query.sort.key);
      const right = sortValue(b, query.sort.key);
      // ערך חסר תמיד בסוף, בשני הכיוונים: הוא אינו קטן ואינו אפס.
      if (left === null || right === null) return Number(left === null) - Number(right === null) || a.key.localeCompare(b.key);
      const order = typeof left === 'number' && typeof right === 'number' ? left - right : codeCollator.compare(String(left), String(right));
      return order * sign || a.key.localeCompare(b.key);
    });
}

/* ---------- סיכום אצווה ---------- */

export interface BatchSummary {
  discovered: number | null;
  total: number;
  open: number;
  imported: number;
  alreadyImported: number;
  revisions: number;
  failed: number;
  needsReview: number;
  cancelled: number;
  recordings: number;
  participants: number;
  spreads: number;
  /** ממתינים להחלטה, או יובאו והשיוך של התמונה שלהם לכפולה טרם אושר. */
  unresolved: number;
}

/** הסיכום נגזר מהרשומות, ולכן זהה אחרי רענון ולכל חבר/ה בצוות. */
export function summarizeBatch(batch: EnrichmentBatch, snapshot: ResearchFileSnapshot, inventory: readonly EnrichmentInventoryRow[]): BatchSummary {
  const items = (snapshot.collection?.items ?? []).filter((item) => item.batchId === batch.id);
  const count = (test: (item: EnrichmentBatchItem) => boolean) => items.filter(test).length;
  const byId = new Map(snapshot.enrichments.map((entry) => [entry.id, entry]));
  const byGroup = new Map(inventory.map((row) => [row.groupSha256, row]));
  const exports = new Map<string, EnrichmentInventoryRow>();
  for (const item of items) {
    const stored = item.enrichmentId === null ? undefined : byId.get(item.enrichmentId);
    const row = stored === undefined ? undefined : byGroup.get(stored.groupSha256);
    if (row !== undefined) exports.set(row.groupSha256, row);
  }
  const rows = [...exports.values()];
  const needsReview = count((item) => item.status === 'needs_review');
  return {
    discovered: batch.discoveredCount,
    total: items.length,
    open: count((item) => item.status === 'queued' || item.status === 'running'),
    imported: count((item) => item.status === 'imported' && item.result === 'imported'),
    alreadyImported: count((item) => item.result === 'already_imported'),
    revisions: count((item) => item.result === 'revision'),
    failed: count((item) => item.status === 'failed'),
    needsReview,
    cancelled: count((item) => item.status === 'cancelled'),
    recordings: new Set(rows.flatMap((row) => row.recordingIds)).size,
    participants: new Set(rows.flatMap((row) => row.participantCodes)).size,
    spreads: new Set(rows.flatMap((row) => (row.place?.ordinal == null ? [] : [`${row.place.editionId}|${String(row.place.ordinal)}`]))).size,
    unresolved: needsReview + rows.filter((row) => row.match !== 'confirmed').length,
  };
}

/* ---------- שיוך תמונות ---------- */

/** תמונת ייחוס אחת של ייצואים שמורים, שעדיין לא ידוע לאיזו כפולה היא שייכת. */
export interface PendingReference {
  sha256: string;
  widthPx: number;
  heightPx: number;
  rows: EnrichmentInventoryRow[];
}

/** מקובץ לפי תוכן התמונה: אישור אחד פותר את כל הייצואים שנושאים אותה. */
export function pendingReferences(snapshot: ResearchFileSnapshot, inventory: readonly EnrichmentInventoryRow[]): PendingReference[] {
  const files = new Map(snapshot.files.filter((file) => file.kind === 'export_reference_image').map((file) => [file.sha256, file]));
  const pending = new Map<string, PendingReference>();
  for (const row of inventory) {
    if (row.enrichment === null || row.isReplaced || row.isArchived || row.match === 'confirmed') continue;
    const sha256 = row.enrichment.fileSha256s.find((entry) => files.has(entry));
    const file = sha256 === undefined ? undefined : files.get(sha256);
    if (sha256 === undefined || file === undefined || file.widthPx === null || file.heightPx === null) continue;
    const known = pending.get(sha256) ?? { sha256, widthPx: file.widthPx, heightPx: file.heightPx, rows: [] };
    known.rows.push(row);
    pending.set(sha256, known);
  }
  return [...pending.values()].sort((a, b) => b.rows.length - a.rows.length || (a.sha256 < b.sha256 ? -1 : 1));
}
