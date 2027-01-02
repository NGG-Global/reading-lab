import { describe, expect, it } from 'vitest';
import type { ExperimentalCondition, ReferenceImage, StimulusEdition, StudyDataset } from '../models';
import { emptyResearchFileSnapshot } from '../services/researchFiles';
import { buildCoverage, participatingRows } from '../services/coverage';
import { approvedReferenceOf, confirmationFromApproval } from '../services/enrichmentReferences';
import { buildEnrichmentInventory } from '../services/enrichmentInventory';
import { DEFAULT_BOOK_ALIASES, missingEnrichmentTargets } from '../services/enrichmentNames';
import {
  buildWorkspaceRows,
  EMPTY_WORKSPACE_QUERY,
  pendingReferences,
  queryWorkspace,
  readinessOf,
  readyToCollect,
  summarizeBatch,
} from '../services/enrichmentWorkspace';
import { encodeRgbPng } from '../services/syntheticImages';
import { sha256HexSync } from '../utils/sha256';
import { cloudEntry, collector } from './collectionHarness';
import { FakeAcquisitionCloud, zipOfFiles, zipOfFolder } from './fakeAcquisitionCloud';
import { at, child, conditionsFor, datasetOf, recording, referenceImage, session, stimulusEdition, verifiedAs } from './fixtures';
import { localExportFiles, localFixture, placedFixations } from './localFixtures';
import { enrichmentFolder, type NativeFixation } from './pupilFixtures';

/** רשימת ההעשרות, השיוכים והסיכום (שלב 22A), גם בהיקף של מחקר שלם. הכול סינתטי. */

const SPREADS = 2;
const uuid = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

/** 200 ילדים, ארבעה שילובים של ספר ושפה, שני סרטונים לכל עשירי, והעשרה אחת לכל כפולה. */
function largeStudy(count: number) {
  const editions = new Map<string, { edition: StimulusEdition; images: { image: ReferenceImage; bytes: Uint8Array; rows: NativeFixation[] }[] }>();
  const editionOf = (condition: ExperimentalCondition) => {
    const key = `${String(condition.storyId)}|${String(condition.printedLanguage)}`;
    const known = editions.get(key);
    if (known !== undefined) return known;
    const id = `ED-${String(editions.size + 1)}`;
    const entry = {
      edition: stimulusEdition(id, { storyId: condition.storyId, printedLanguage: condition.printedLanguage ?? 'hebrew', editionCode: `TEST-${id}` }),
      images: Array.from({ length: SPREADS }, (_, index) => {
        const bytes = encodeRgbPng(64, 40, new Uint8Array(64 * 40 * 3).fill(editions.size * 20 + index + 1));
        const image = { ...referenceImage(`${id}-IMG-${String(index + 1)}`, id, index + 1), sha256: sha256HexSync(bytes), byteSize: bytes.byteLength };
        return { image, bytes, rows: [] as NativeFixation[] };
      }),
    };
    editions.set(key, entry);
    return entry;
  };
  const parts: Pick<StudyDataset, 'participants' | 'sessions' | 'conditions' | 'recordings'> = { participants: [], sessions: [], conditions: [], recordings: [] };
  for (let index = 1; index <= count; index += 1) {
    const code = String(index).padStart(3, '0');
    parts.participants.push(child(`C-${code}`, { code }));
    parts.sessions.push(session(`S-${code}`, `C-${code}`));
    const conditions = conditionsFor(`S-${code}`, (['A', 'B', 'C', 'D'] as const)[index % 4] ?? 'A');
    parts.conditions.push(...conditions);
    for (const condition of conditions.filter((entry) => entry.type !== 'fictional_script')) {
      const clips = index % 10 === 0 ? 2 : 1;
      for (let clip = 1; clip <= clips; clip += 1) {
        const reference = `pc-${code}-${condition.type}-${String(clip)}`;
        parts.recordings.push(
          recording(`R-${code}-${condition.type}-${String(clip)}`, `S-${code}`, null, {
            ...verifiedAs(condition),
            pupilCloudId: reference,
            recordedAt: `2026-12-01T09:${String(10 * clip)}:00+02:00`,
          }),
        );
        editionOf(condition).images.forEach((entry, spread) => {
          // ילד שלישי חוזר לכפולה הראשונה: שני מקטעים של אותה הקלטה באותה העשרה.
          const visits = spread === 0 && index % 3 === 0 ? 2 : 1;
          for (let visit = 1; visit <= visits; visit += 1) {
            entry.rows.push(...placedFixations(reference, `s-${reference}-${String(spread)}-${String(visit)}`, [['print', 200], ['illustration', 300]]));
          }
        });
      }
    }
  }
  const list = [...editions.values()];
  const dataset = datasetOf({ ...parts, stimulusEditions: list.map((entry) => entry.edition), referenceImages: list.flatMap((entry) => entry.images.map(({ image }) => image)) });
  const cloud = new FakeAcquisitionCloud();
  list.flatMap((entry) => entry.images).forEach(({ bytes, rows }, index) => {
    const files = { ...enrichmentFolder('e', rows, { referenceMarker: null, omit: ['aoi_fixations', 'aoi_metrics', 'sections'] }), 'e/reference_image.png': bytes };
    cloud.enrichments.set(uuid(index + 1), { name: `synthetic ${String(index + 1)}`, archive: zipOfFolder(files, 'e') });
  });
  return { dataset, cloud };
}

const derive = (team: ReturnType<typeof collector>) => {
  const dataset = team.state.dataset;
  const snapshot = team.state.snapshot;
  if (snapshot === null) throw new Error('snapshot expected');
  const inventory = buildEnrichmentInventory({ dataset, measurement: null, snapshot, registry: 'ready', verifiedGroups: new Set() });
  const model = buildCoverage({ dataset, measurement: null, snapshot, registry: 'ready' });
  return { snapshot, inventory, model };
};

describe('a study of 200 children', () => {
  it('collects one enrichment of many children per spread, without assuming one child per enrichment', { timeout: 60_000 }, async () => {
    const { dataset, cloud } = largeStudy(200);
    const team = collector(dataset, { cloud });
    const batchId = await team.create([...cloud.enrichments.keys()]);
    cloud.failures.push('rate_limited', 'upstream_timeout');
    expect(await team.run(batchId)).toEqual({ status: 'finished' });
    await team.refresh();

    const { snapshot, inventory, model } = derive(team);
    const batch = at(snapshot.collection?.batches ?? [], 0);
    expect(summarizeBatch(batch, snapshot, inventory)).toMatchObject({
      discovered: 8,
      total: 8,
      open: 0,
      imported: 8,
      failed: 0,
      needsReview: 0,
      recordings: 440,
      participants: 200,
      spreads: 8,
      // תוכן זהה הוא הצעה, ולכן כל שמונה התמונות עדיין ממתינות לאישור.
      unresolved: 8,
    });
    for (const row of inventory) {
      expect(row.recordingIds).toHaveLength(110);
      expect(row.participantCodes).toHaveLength(100);
      expect(row.match).toBe('exact');
      expect(row.approval).not.toBe('approved');
    }
    // הכיסוי מכיר בכל הכפולות שנאספו, והאיסוף לא אישר מדידה.
    const collected = participatingRows(model.rows).flatMap((row) => row.cells.filter((cell) => cell.ordinal !== null && cell.ordinal <= SPREADS));
    expect(collected.length).toBeGreaterThanOrEqual(800);
    expect(collected.some((cell) => cell.status === 'approved')).toBe(false);
    expect(missingEnrichmentTargets(participatingRows(model.rows), DEFAULT_BOOK_ALIASES)).toEqual([]);

    // אישור אחד לכל תמונה סוגר את השיוך של כל מאה הילדים שבה.
    for (const pending of pendingReferences(snapshot, inventory)) {
      const image = at(dataset.referenceImages.filter((entry) => entry.sha256 === pending.sha256), 0);
      await team.gateway.approveReference({ exportImageSha256: pending.sha256, widthPx: pending.widthPx, heightPx: pending.heightPx, revision: 1, referenceImageId: image.id });
    }
    await team.refresh();
    const after = derive(team);
    expect(pendingReferences(after.snapshot, after.inventory)).toEqual([]);
    expect(summarizeBatch(batch, after.snapshot, after.inventory).unresolved).toBe(0);
  });
});

describe('the unified list', () => {
  it('reads only known processing states, and never treats an unknown one as ready or failed', () => {
    expect(readinessOf(cloudEntry('a', { reportedStatus: 'SUCCESS' }))).toBe('ready');
    expect(readinessOf(cloudEntry('a', { reportedStatus: 'In Progress' }))).toBe('not_ready');
    expect(readinessOf(cloudEntry('a', { reportedStatus: 'FAILED' }))).toBe('not_ready');
    expect(readinessOf(cloudEntry('a', { reportedStatus: 'something new' }))).toBe('unknown');
    expect(readinessOf(cloudEntry('a', { reportedStatus: null }))).toBe('unknown');
    expect(readinessOf(null)).toBe('not_listed');
  });

  it('recognises the naming convention as a suggestion only', () => {
    const names = ['NMW_HE_01', 'NMW_EN_01', 'HUG_HE_01', 'HUG_EN_01', 'no pattern'];
    const rows = buildWorkspaceRows({
      cloud: names.map((name, index) => cloudEntry(uuid(index + 1), { name })),
      snapshot: emptyResearchFileSnapshot(),
      inventory: [],
      aliases: DEFAULT_BOOK_ALIASES,
    });
    expect(rows.map((row) => [row.suggestion?.language, row.suggestion?.ordinal])).toEqual([['hebrew', 1], ['english', 1], ['hebrew', 1], ['english', 1], [undefined, undefined]]);
    expect(rows.every((row) => row.inventory === null && row.stored === null && row.state === 'not_collected')).toBe(true);
    expect(new Set(rows.slice(0, 4).map((row) => row.suggestion?.storyId)).size).toBe(2);
    expect(queryWorkspace(rows, { ...EMPTY_WORKSPACE_QUERY, search: 'hug_' })).toHaveLength(2);
    expect(queryWorkspace(rows, { ...EMPTY_WORKSPACE_QUERY, sort: { key: 'name', direction: 'desc' } })[0]?.cloud?.name).toBe('no pattern');
  });

  it('offers again only what was updated in Pupil Cloud after the collection', async () => {
    const fixture = localFixture();
    const cloud = new FakeAcquisitionCloud();
    cloud.enrichments.set(uuid(1), { name: 'NMW_HE_01', archive: zipOfFolder(localExportFiles(fixture), 'rim_he') });
    const team = collector(fixture.dataset, { cloud });
    await team.run(await team.create([uuid(1)]));
    await team.refresh();
    const { snapshot, inventory } = derive(team);
    const rowsAt = (reportedUpdatedAt: string | null) => buildWorkspaceRows({ cloud: [cloudEntry(uuid(1), { reportedUpdatedAt }), cloudEntry(uuid(2), { reportedStatus: 'PROCESSING' })], snapshot, inventory, aliases: DEFAULT_BOOK_ALIASES });
    expect(readyToCollect(rowsAt(null)).ids).toEqual([]);
    expect(readyToCollect(rowsAt('2026-12-27T00:00:00Z')).ids).toEqual([]);
    expect(readyToCollect(rowsAt('2026-12-29T00:00:00Z')).ids).toEqual([uuid(1)]);
    expect(rowsAt(null)[0]).toMatchObject({ state: 'imported', readiness: 'ready', stored: { versionNumber: 1 }, inventory: { participantCodes: ['007'] } });
  });
});

describe('an approved reference image', () => {
  const fixture = localFixture();
  // אותה כפולה בקידוד אחר: אין תוכן זהה בספרייה.
  const recoded = encodeRgbPng(64, 40, new Uint8Array(64 * 40 * 3).fill(77));

  it('is given once by a person and serves every later export with exactly that image', async () => {
    const cloud = new FakeAcquisitionCloud();
    const archive = (rows: NativeFixation[]) =>
      zipOfFiles({ 'fixations.csv': String(localExportFiles({ ...fixture, hebrewRows: rows })['rim_he/fixations.csv']), 'reference_image.png': recoded });
    cloud.enrichments.set(uuid(1), { name: 'a', archive: archive(fixture.hebrewRows) });
    const team = collector(fixture.dataset, { cloud });
    await team.run(await team.create([uuid(1)]));
    await team.refresh();
    const first = derive(team);
    const sha256 = sha256HexSync(recoded);
    expect(pendingReferences(first.snapshot, first.inventory)).toEqual([expect.objectContaining({ sha256, widthPx: 64, heightPx: 40 })]);
    const approval = { exportImageSha256: sha256, widthPx: 64, heightPx: 40, revision: 1, referenceImageId: fixture.child.hebrewImageId };
    await team.gateway.approveReference(approval);
    // שני אנשים יחד: השני מתנגש ואינו דורס.
    await expect(team.gateway.approveReference({ ...approval, referenceImageId: fixture.child.englishImageId })).rejects.toBeTruthy();

    cloud.enrichments.set(uuid(1), { name: 'a', archive: archive(placedFixations(fixture.child.hebrewRef, 'again', [['print', 5]])) });
    await team.run(await team.create([uuid(1)]));
    await team.refresh();
    const second = derive(team);
    expect(second.snapshot.enrichments).toHaveLength(2);
    expect(pendingReferences(second.snapshot, second.inventory)).toEqual([]);
    expect(confirmationFromApproval(fixture.dataset, second.snapshot.collection, sha256)).toEqual({ imageId: fixture.child.hebrewImageId, basis: 'manual', confirmedBy: 'RA-01' });

    // תמונה אחרת, וגם ביטול, אינם מאושרים.
    expect(approvedReferenceOf(fixture.dataset, second.snapshot.collection, 'f'.repeat(64))).toBeNull();
    await team.gateway.approveReference({ ...approval, revision: 2, referenceImageId: null });
    await team.refresh();
    expect(approvedReferenceOf(fixture.dataset, team.state.snapshot?.collection ?? null, sha256)).toBeNull();
  });
});
