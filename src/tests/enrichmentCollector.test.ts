import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResearchFileFailure } from '../models';
import { ResearchFileError } from '../repositories';
import { retryDelaySeconds } from '../services/enrichmentCollector';
import { sha256HexSync } from '../utils/sha256';
import { collector, enabledMemory, TestClock } from './collectionHarness';
import { savedStudy, study8775 } from './coverageFixtures';
import { FakeAcquisitionCloud, zipOfFiles, zipOfFolder } from './fakeAcquisitionCloud';
import { at } from './fixtures';
import { localExportFiles, localFixture, placedFixations } from './localFixtures';

/** מנוע האיסוף (שלב 22A) מול מאגר בזיכרון ו-Pupil Cloud מדומה. הכול סינתטי. */

const fixture = localFixture();
const files = localExportFiles(fixture);
const HE = '00000000-0000-4000-8000-00000000e001';
const EN = '00000000-0000-4000-8000-00000000e002';
const hebrewZip = zipOfFolder(files, 'rim_he');
const englishZip = zipOfFolder(files, 'rim_en');
/** אותה העשרה אחרי עיבוד מחדש: משך שונה, אותה תמונה ואותה הקלטה. */
const changedZip = zipOfFolder(localExportFiles({ ...fixture, hebrewRows: placedFixations(fixture.child.hebrewRef, 'section-he-0001', [['print', 700], ['illustration', 900]]) }), 'rim_he');

let cloud: FakeAcquisitionCloud;
beforeEach(() => {
  cloud = new FakeAcquisitionCloud();
  cloud.enrichments.set(HE, { name: 'NMW_HE_01', archive: hebrewZip });
  cloud.enrichments.set(EN, { name: 'NMW_EN_01', archive: englishZip });
});

describe('collecting a batch', () => {
  it('stores each export once with its provenance, and keeps no name', async () => {
    const team = collector(fixture.dataset, { cloud });
    const batch = await team.create([HE, EN]);
    expect(await team.run(batch)).toEqual({ status: 'finished' });
    expect(team.memory.enrichments).toHaveLength(2);
    const item = team.item(HE);
    expect(item).toMatchObject({
      status: 'imported',
      result: 'imported',
      attemptCount: 1,
      archiveSha256: sha256HexSync(hebrewZip),
      archiveBytes: hebrewZip.byteLength,
      parserVersion: 'pupil-export-1',
      recordingCount: 1,
      unmatchedCount: 0,
    });
    const stored = team.memory.enrichments.find((entry) => entry.id === item.enrichmentId);
    expect(stored?.groupSha256).toBe(item.groupSha256);
    // רק הקבצים המוכרים נשמרים, ולא הארכיון עצמו.
    expect(team.memory.files.map((file) => file.kind).sort()).toEqual(['export_reference_image', 'export_reference_image', 'mapped_fixations', 'mapped_fixations']);
    expect(team.memory.files.some((file) => file.sha256 === item.archiveSha256)).toBe(false);
    expect(team.memory.acquisitions).toHaveLength(2);
    expect(JSON.stringify([team.memory.collection, team.memory.enrichments, team.memory.files, team.memory.acquisitions])).not.toContain('NMW');
  });

  it('recognises what is already stored, and refuses a second open batch on the same enrichment', async () => {
    const team = collector(fixture.dataset, { cloud });
    await team.run(await team.create([HE]));
    const objects = team.memory.objects.size;
    const second = await team.create([HE]);
    await expect(team.create([HE])).rejects.toMatchObject({ reason: 'duplicate' });
    await team.run(second);
    expect(team.item(HE)).toMatchObject({ status: 'imported', result: 'already_imported' });
    expect(team.memory.enrichments).toHaveLength(1);
    expect(team.memory.objects.size).toBe(objects);
  });

  it('never stores an export with a recording the study does not hold', async () => {
    const dataset = { ...fixture.dataset, recordings: fixture.dataset.recordings.filter((entry) => entry.pupilCloudId !== fixture.child.hebrewRef) };
    const team = collector(dataset, { cloud });
    const batch = await team.create([HE, EN]);
    await team.run(batch);
    expect(team.item(HE)).toMatchObject({ status: 'needs_review', reasonCode: 'unmatched_recording', unmatchedCount: 1, enrichmentId: null });
    expect(team.item(EN).status).toBe('imported');
    expect(team.memory.enrichments).toHaveLength(1);
    // אחרי שההקלטה סונכרנה, בדיקה חוזרת מייבאת אותו.
    team.state.dataset = fixture.dataset;
    await team.gateway.updateBatchItem(team.item(HE), { status: 'queued' });
    await team.run(batch);
    expect(team.item(HE)).toMatchObject({ status: 'imported', reasonCode: null });
  });

  it('sends several exports in one archive, and an export without fixations, to a person', async () => {
    cloud.enrichments.set(HE, { name: 'a', archive: zipOfFiles(files) });
    cloud.enrichments.set(EN, { name: 'b', archive: zipOfFiles({ 'readme.txt': 'nothing here' }) });
    const team = collector(fixture.dataset, { cloud });
    await team.run(await team.create([HE, EN]));
    expect(team.item(HE)).toMatchObject({ status: 'needs_review', reasonCode: 'several_exports' });
    expect(team.item(EN)).toMatchObject({ status: 'failed', reasonCode: 'files_not_found' });
    expect(team.memory.files).toEqual([]);
  });
});

describe('failures', () => {
  it('retries a transient read with growing pauses, and then reports it', async () => {
    const team = collector(fixture.dataset, { cloud });
    cloud.failures.push('upstream_timeout', 'upstream_timeout');
    await team.run(await team.create([HE]));
    expect(team.item(HE)).toMatchObject({ status: 'imported', attemptCount: 3 });
    expect(team.clock.waits.slice(0, 2)).toEqual([10_000, 20_000]);

    cloud.failures.push('upstream_timeout', 'upstream_timeout', 'upstream_timeout');
    const batch = await team.create([EN]);
    await team.run(batch);
    expect(team.item(EN)).toMatchObject({ status: 'failed', reasonCode: 'upstream_timeout', attemptCount: 3 });
    // ניסיון חוזר יזום מתחיל ספירה חדשה.
    await team.gateway.updateBatchItem(team.item(EN), { status: 'queued' });
    await team.run(batch);
    expect(team.item(EN)).toMatchObject({ status: 'imported', attemptCount: 1 });
  });

  it('holds every download after a rate limit, and honours the time Pupil Cloud asked for', async () => {
    const team = collector(fixture.dataset, { cloud });
    cloud.failures.push('rate_limited');
    await team.run(await team.create([HE, EN]));
    expect(team.holds[0]).toBeGreaterThan(Date.parse('2026-12-28T08:00:00.000Z'));
    expect(team.memory.enrichments).toHaveLength(2);
    expect(retryDelaySeconds({ source: 'cloud', failure: 'unavailable', reason: 'rate_limited', retryAfterSeconds: 90 }, 1)).toBe(90);
    expect(retryDelaySeconds({ source: 'cloud', failure: 'unavailable', reason: 'rate_limited', retryAfterSeconds: null }, 2)).toBe(20);
  });

  it('does not retry an enrichment of another project', async () => {
    const team = collector(fixture.dataset, { cloud });
    cloud.failures.push('enrichment_not_in_project');
    expect(await team.run(await team.create([HE]))).toEqual({ status: 'finished' });
    expect(team.item(HE)).toMatchObject({ status: 'failed', reasonCode: 'enrichment_not_in_project', attemptCount: 1 });
    expect(cloud.downloads).toHaveLength(1);
    expect(team.memory.files).toEqual([]);
  });

  it('pauses on a failure a person must solve, and leaves the items queued', async () => {
    const team = collector(fixture.dataset, { cloud });
    cloud.failures.push('token_rejected', 'token_rejected');
    const batch = await team.create([HE, EN]);
    expect(await team.run(batch)).toMatchObject({ status: 'paused', problem: { source: 'cloud', reason: 'token_rejected' } });
    expect(team.memory.collection?.items.map((item) => item.status)).toEqual(['queued', 'queued']);
    expect(await team.run(batch)).toEqual({ status: 'finished' });
    expect(team.memory.enrichments).toHaveLength(2);
  });

  it.each<ResearchFileFailure>(['quota', 'network'])('keeps nothing half-registered when storing fails (%s)', async (reason) => {
    const team = collector(fixture.dataset, { cloud });
    const create = vi.spyOn(team.gateway, 'createEnrichment').mockRejectedValueOnce(new ResearchFileError(reason));
    const batch = await team.create([HE]);
    await team.run(batch);
    if (reason === 'quota') {
      expect(team.memory.enrichments).toEqual([]);
      expect(team.item(HE)).toMatchObject({ status: 'queued', reasonCode: 'storage_quota' });
      await team.run(batch);
    }
    expect(create).toHaveBeenCalledTimes(2);
    expect(team.item(HE).status).toBe('imported');
    expect(team.memory.files).toHaveLength(2);
  });
});

describe('interruption and concurrency', () => {
  it('returns the work to the queue when it is stopped, and continues later', async () => {
    const team = collector(fixture.dataset, { cloud });
    const batch = await team.create([HE, EN]);
    const controller = new AbortController();
    cloud.hold = new Promise(() => undefined);
    const running = team.run(batch, { signal: controller.signal });
    await vi.waitFor(() => {
      expect(cloud.downloads).toHaveLength(2);
    });
    controller.abort();
    expect(await running).toEqual({ status: 'stopped' });
    expect(team.memory.collection?.items.map((item) => item.status)).toEqual(['queued', 'queued']);
    cloud.hold = null;
    await team.run(batch);
    expect(team.memory.enrichments).toHaveLength(2);
  });

  it('continues after a closed browser: finished items stay, the interrupted one is taken again', async () => {
    const team = collector(fixture.dataset, { cloud });
    const batch = await team.create([HE, EN]);
    // הדפדפן נסגר אחרי שפריט אחד הסתיים והשני נתפס.
    await team.gateway.updateBatchItem(team.item(EN), { status: 'running' });
    const other = collector(fixture.dataset, { cloud, memory: team.memory, clock: team.clock });
    expect(await other.run(batch)).toEqual({ status: 'finished' });
    expect(other.memory.enrichments).toHaveLength(2);
    expect(other.memory.files).toHaveLength(4);
    expect(other.item(EN)).toMatchObject({ status: 'imported', attemptCount: 1 });
  });

  it('leaves the work of another member alone until the lease ends', async () => {
    const memory = enabledMemory();
    const clock = new TestClock();
    const first = collector(fixture.dataset, { cloud, memory, clock });
    const second = collector(fixture.dataset, { cloud, memory, clock, member: 'RA-02' });
    const batch = await first.create([HE]);
    await first.gateway.updateBatchItem(first.item(HE), { status: 'running' });
    expect(await second.run(batch)).toEqual({ status: 'busy_elsewhere' });
    expect(cloud.downloads).toEqual([]);
    clock.time += 11 * 60_000;
    expect(await second.run(batch)).toEqual({ status: 'finished' });
    expect(second.item(HE)).toMatchObject({ status: 'imported', claimedBy: 'RA-02' });
  });

  it('two members on one batch never store an export twice', async () => {
    const memory = enabledMemory();
    const clock = new TestClock();
    const first = collector(fixture.dataset, { cloud, memory, clock });
    const second = collector(fixture.dataset, { cloud, memory, clock, member: 'RA-02' });
    const batch = await first.create([HE, EN]);
    await Promise.all([first.run(batch), second.run(batch)]);
    expect(memory.collection?.items.map((item) => item.status)).toEqual(['imported', 'imported']);
    expect(memory.enrichments).toHaveLength(2);
    expect(memory.files).toHaveLength(4);
    expect(cloud.downloads).toHaveLength(2);
  });

  it('stores nothing once the batch was cancelled during the download', async () => {
    const team = collector(fixture.dataset, { cloud });
    const batch = await team.create([HE]);
    let release: () => void = () => undefined;
    cloud.hold = new Promise((resolve) => {
      release = resolve;
    });
    const running = team.run(batch);
    await vi.waitFor(() => {
      expect(cloud.downloads).toHaveLength(1);
    });
    await team.gateway.cancelBatch(at(team.memory.collection?.batches ?? [], 0));
    release();
    await running;
    expect(team.item(HE).status).toBe('cancelled');
    expect(team.memory.files).toEqual([]);
  });
});

describe('changed content', () => {
  it('stores a new version when nothing approved depends on the previous one', async () => {
    const team = collector(fixture.dataset, { cloud });
    await team.run(await team.create([HE]));
    const previous = at(team.memory.enrichments, 0);
    cloud.enrichments.set(HE, { name: 'NMW_HE_01', archive: changedZip });
    await team.run(await team.create([HE]));
    expect(team.item(HE)).toMatchObject({ status: 'imported', result: 'revision' });
    expect(team.memory.enrichments.at(-1)).toMatchObject({ replacesEnrichmentId: previous.id, versionNumber: 2 });
    expect(team.memory.enrichments).toHaveLength(2);

    // חזרה לתוכן הקודם אינה מחזירה אותו בשקט.
    cloud.enrichments.set(HE, { name: 'NMW_HE_01', archive: hebrewZip });
    await team.run(await team.create([HE]));
    expect(team.item(HE)).toMatchObject({ status: 'needs_review', reasonCode: 'reverted_content' });
  });

  it('asks before replacing an export whose sections were approved, and applies the decision to that content only', async () => {
    const saved = await savedStudy(study8775());
    const original = localExportFiles(saved.study);
    const reprocess = (ms: number) =>
      zipOfFolder(localExportFiles({ ...saved.study, hebrewRows: [...saved.study.hebrewRows, ...placedFixations(saved.study.child.hebrewRef, 'section-extra', [['print', ms]])] }), 'rim_he');
    cloud.enrichments.set(HE, { name: 'x', archive: zipOfFolder(original, 'rim_he') });
    const team = collector(saved.dataset, { cloud });
    await team.run(await team.create([HE]));
    const approved = at(team.memory.enrichments, 0);

    cloud.enrichments.set(HE, { name: 'x', archive: reprocess(100) });
    const batch = await team.create([HE]);
    await team.run(batch);
    expect(team.item(HE)).toMatchObject({ status: 'needs_review', reasonCode: 'changed_revision', candidateEnrichmentId: approved.id });
    expect(team.memory.enrichments).toHaveLength(1);

    // התוכן השתנה שוב אחרי ההחלטה: ההחלטה אינה חלה עליו.
    await team.gateway.updateBatchItem(team.item(HE), { status: 'queued', decision: 'replace' });
    cloud.enrichments.set(HE, { name: 'x', archive: reprocess(200) });
    await team.run(batch);
    expect(team.item(HE)).toMatchObject({ status: 'needs_review', reasonCode: 'changed_revision' });
    expect(team.memory.enrichments).toHaveLength(1);

    await team.gateway.updateBatchItem(team.item(HE), { status: 'queued', decision: 'replace' });
    await team.run(batch);
    expect(team.item(HE)).toMatchObject({ status: 'imported', result: 'revision', decision: 'replace' });
    expect(team.memory.enrichments.at(-1)).toMatchObject({ replacesEnrichmentId: approved.id });
  });

  it('asks when another enrichment carries the same image and recording', async () => {
    const team = collector(fixture.dataset, { cloud });
    await team.run(await team.create([HE]));
    cloud.enrichments.set(EN, { name: 'another', archive: changedZip });
    const batch = await team.create([EN]);
    await team.run(batch);
    expect(team.item(EN)).toMatchObject({ status: 'needs_review', reasonCode: 'possible_revision' });
    await team.gateway.updateBatchItem(team.item(EN), { status: 'queued', decision: 'separate' });
    await team.run(batch);
    expect(team.item(EN)).toMatchObject({ status: 'imported', result: 'imported' });
    expect(team.memory.enrichments.at(-1)?.replacesEnrichmentId).toBeNull();
  });
});
