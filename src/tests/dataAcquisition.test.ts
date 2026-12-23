import { describe, expect, it } from 'vitest';
import type { PupilServiceReason, Recording } from '../models';
import {
  InMemoryResearchFileGateway,
  PupilCloudError,
  ResearchFileError,
  ResearchFileMemory,
  type TransferOptions,
} from '../repositories';
import {
  acquisitionsOfRecording,
  assessRecordingAssets,
  defaultAcquisitionKinds,
  planAcquisition,
  storedKindsOf,
  summarizePlan,
  type CloudCheck,
} from '../services/dataAcquisition';
import { demoRecordingArchive } from '../services/demoArchives';
import { buildDemoTimeseries } from '../services/demoRawExport';
import {
  acquireRecording,
  acquisitionRecordOf,
  stopsQueue,
  type AcquisitionDeps,
} from '../services/recordingAcquisition';
import { emptyResearchFileSnapshot } from '../services/researchFiles';
import { storeResearchFile } from '../services/researchFileStore';
import { buildStoredZip } from '../services/zipWriter';
import { RECORDING_DATA_KINDS } from '../utils/researchFileKinds';
import { at, child, datasetOf, recording, session } from './fixtures';

/** תכנון ומשיכה של נתוני הקלטה, מול ארכיונים סינתטיים ומאגר בזיכרון. */

const REF = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';
const target = recording('R-1', 'S-1', null, { pupilCloudId: REF, durationSeconds: 100, mapping: 'completed' });
const second = recording('R-2', 'S-1', null, { pupilCloudId: OTHER, durationSeconds: 200 });
const dataset = datasetOf({
  participants: [child('RL-C-007')],
  sessions: [session('S-1', 'RL-C-007')],
  recordings: [target, second],
});
const ALL = [...RECORDING_DATA_KINDS];

class CountingGateway extends InMemoryResearchFileGateway {
  uploads = 0;
  failAt: { index: number; reason: 'quota' | 'network' } | null = null;
  override async upload(file: Parameters<InMemoryResearchFileGateway['upload']>[0], bytes: Uint8Array, options?: TransferOptions) {
    this.uploads += 1;
    if (this.failAt?.index === this.uploads) throw new ResearchFileError(this.failAt.reason);
    await super.upload(file, bytes, options);
  }
}

async function world(memory = new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true })) {
  const gateway = new CountingGateway(memory, () => ({ role: 'researcher', memberCode: 'RA-01' }));
  const state = { snapshot: await gateway.load(), downloads: 0 };
  const deps = (download: () => Promise<Uint8Array>, controller = new AbortController()): AcquisitionDeps => ({
    download: () => {
      state.downloads += 1;
      return download();
    },
    snapshot: () => state.snapshot,
    signal: controller.signal,
    onPhase: () => undefined,
    onProgress: () => undefined,
    upload: async (files, signal) => {
      const result: Awaited<ReturnType<AcquisitionDeps['upload']>> = { stored: 0, alreadyStored: 0, failed: 0, failure: null };
      for (const { request } of files) {
        const outcome = await storeResearchFile(gateway, state.snapshot, request, { signal });
        if (!outcome.ok) {
          result.failed += 1;
          result.failure ??= outcome.reason;
        } else if (outcome.status === 'stored') result.stored += 1;
        else result.alreadyStored += 1;
        state.snapshot = await gateway.load();
      }
      return result;
    },
  });
  return { memory, gateway, state, deps };
}

const archive = async (cloudId = REF): Promise<Uint8Array> => {
  const bytes = await demoRecordingArchive(dataset, cloudId);
  if (bytes === null) throw new Error('synthetic archive expected');
  return bytes;
};

async function filesOf(ref: string, index = 0) {
  return Promise.all(
    buildDemoTimeseries(ref, index).map(async (entry) => {
      const read = await entry.read();
      return { path: entry.path, data: read.ok ? read.data : new Uint8Array() };
    }),
  );
}

const check = (overrides: Partial<CloudCheck['assets']> = {}, enrichmentAccess = false): CloudCheck => ({
  assets: { recordingId: REF, issue: null, processing: 'processed', availability: 'available', files: null, eventCount: null, ...overrides },
  enrichmentAccess,
  checkedAt: '2026-12-23T10:00:00Z',
});

describe('acquiring the data of one recording', () => {
  it('stores only the chosen files, unchanged, and not the archive', async () => {
    const { memory, state, deps } = await world();
    const result = await acquireRecording(target, ['raw_fixations', 'raw_events'], false, deps(() => archive()));
    expect(result).toMatchObject({ outcome: 'stored', found: 2, stored: 2, failed: 0, notFound: [], problem: null });
    expect(memory.files.map((file) => file.kind).sort()).toEqual(['raw_events', 'raw_fixations']);
    expect(memory.files.every((file) => file.uploadStatus === 'stored' && file.recordingIds.join() === 'R-1')).toBe(true);
    expect(memory.files.some((file) => file.sha256 === result.archiveSha256)).toBe(false);
    const source = (await filesOf(REF)).find((file) => file.path.endsWith('/fixations.csv'));
    expect(memory.files.find((file) => file.kind === 'raw_fixations')?.byteSize).toBe(source?.data.byteLength);
    expect(state.downloads).toBe(1);
  });

  it('downloads nothing when everything is stored, and only the missing kinds otherwise', async () => {
    const { gateway, state, deps } = await world();
    await acquireRecording(target, ['raw_fixations'], false, deps(() => archive()));
    expect(await acquireRecording(target, ['raw_fixations'], false, deps(() => archive()))).toMatchObject({ outcome: 'nothing_new' });
    expect(state.downloads).toBe(1);
    const missing = await acquireRecording(target, ['raw_fixations', 'raw_blinks'], false, deps(() => archive()));
    expect(missing).toMatchObject({ outcome: 'stored', stored: 1, found: 1 });
    expect(gateway.uploads).toBe(2);
  });

  it('refuses the whole archive when one file names another recording', async () => {
    const { memory, deps } = await world();
    const mixed = [...(await filesOf(REF)).filter((file) => file.path.endsWith('/fixations.csv')), ...(await filesOf(OTHER)).filter((file) => file.path.endsWith('/events.csv'))];
    const result = await acquireRecording(target, ALL, false, deps(() => Promise.resolve(buildStoredZip(mixed))));
    expect(result).toMatchObject({ outcome: 'failed', stored: 0, problem: { source: 'archive', reason: 'recording_mismatch' } });
    expect(memory.files).toEqual([]);
  });

  it('does not choose between two different files of one kind', async () => {
    const { memory, deps } = await world();
    const [first] = (await filesOf(REF)).filter((file) => file.path.endsWith('/events.csv'));
    if (first === undefined) throw new Error('events expected');
    const text = new TextDecoder().decode(first.data);
    const twice = [first, { path: `second/events.csv`, data: new TextEncoder().encode(text + text.split('\n').at(1) + '\n') }];
    const result = await acquireRecording(target, ['raw_events'], false, deps(() => Promise.resolve(buildStoredZip(twice))));
    expect(result).toMatchObject({ outcome: 'failed', problem: { source: 'archive', reason: 'several_files' } });
    expect(memory.files).toEqual([]);
  });

  it.each([
    ['a damaged archive', () => Promise.resolve(new Uint8Array([1, 2, 3])), 'archive_unreadable'],
    ['an archive without the files', () => Promise.resolve(buildStoredZip([{ path: 'a/info.json', data: new Uint8Array([123, 125]) }])), 'files_not_found'],
  ])('reports %s', async (_name, download, reason) => {
    const { deps } = await world();
    const result = await acquireRecording(target, ALL, false, deps(download));
    expect(result).toMatchObject({ outcome: 'failed', problem: { source: 'archive', reason } });
    expect(acquisitionRecordOf({ recordingId: 'R-1' }, result)).toMatchObject({ outcome: 'failed', reasonCode: reason, storedCount: 0 });
  });

  it('keeps what was stored when the quota runs out, and continues from there', async () => {
    const { memory, gateway, state, deps } = await world();
    gateway.failAt = { index: 2, reason: 'quota' };
    const kinds = ['raw_fixations', 'raw_events'] as const;
    const result = await acquireRecording(target, kinds, false, deps(() => archive()));
    expect(result).toMatchObject({ outcome: 'partial', stored: 1, failed: 1, problem: { source: 'storage', failure: 'quota' } });
    expect(stopsQueue(result.problem)).toBe(true);
    gateway.failAt = null;
    state.snapshot = await gateway.load();
    expect(await acquireRecording(target, kinds, false, deps(() => archive()))).toMatchObject({ outcome: 'stored', stored: 1 });
    expect(memory.files.filter((file) => file.uploadStatus === 'stored')).toHaveLength(2);
  });

  it('cancels without storing and without a history record', async () => {
    const { memory, deps } = await world();
    const controller = new AbortController();
    const result = await acquireRecording(
      target,
      ALL,
      false,
      deps(() => {
        controller.abort();
        return Promise.reject(new DOMException('cancelled', 'AbortError'));
      }, controller),
    );
    expect(result).toMatchObject({ outcome: 'cancelled', problem: null });
    expect(acquisitionRecordOf({ recordingId: 'R-1' }, result)).toBeNull();
    expect(memory.files).toEqual([]);
  });

  it('stores a changed file as a new version on an explicit refresh and keeps the previous one', async () => {
    const { memory, deps } = await world();
    await acquireRecording(target, ['raw_events'], false, deps(() => archive()));
    const changed = (await filesOf(REF)).map((file) =>
      file.path.endsWith('/events.csv')
        ? { ...file, data: new TextEncoder().encode(`${new TextDecoder().decode(file.data)}${REF},999,late,recording\n`) }
        : file,
    );
    const result = await acquireRecording(target, ['raw_events'], true, deps(() => Promise.resolve(buildStoredZip(changed))));
    expect(result.outcome).toBe('stored');
    expect(memory.files.map((file) => file.versionNumber).sort()).toEqual([1, 2]);
    expect(at(memory.files, 1).replacesFileId).toBe(at(memory.files, 0).id);
    expect(await acquireRecording(target, ['raw_events'], true, deps(() => Promise.resolve(buildStoredZip(changed))))).toMatchObject({
      outcome: 'nothing_new',
      alreadyStored: 1,
    });
  });

  it.each<[PupilServiceReason, boolean]>([
    ['recording_processing', false],
    ['access_denied', false],
    ['transfer_interrupted', false],
    ['rate_limited', true],
    ['integration_disabled', true],
  ])('decides whether %s stops the queue', async (reason, stops) => {
    const { deps } = await world();
    const result = await acquireRecording(target, ALL, false, deps(() => Promise.reject(new PupilCloudError('failed', reason))));
    expect(result.outcome).toBe('failed');
    expect(stopsQueue(result.problem)).toBe(stops);
    expect(acquisitionRecordOf({ recordingId: 'R-1' }, result)).toMatchObject({ archiveSha256: null, reasonCode: reason });
  });
});

describe('the state of the research data', () => {
  const snapshot = { ...emptyResearchFileSnapshot(), enabled: { stimuli: true, enrichments: true, eye_tracking: true }, acquisitions: [] };
  const stateOf = (entry: Recording, value: CloudCheck | null, key: string, context = {}) =>
    assessRecordingAssets(entry, { snapshot, canSeeRawFiles: true, check: value, ...context }).find((row) => row.key === key);

  it.each<[string, CloudCheck | null, string]>([
    ['no check', null, 'not_checked'],
    ['a processed recording', check(), 'available'],
    ['processing', check({ processing: 'processing' }), 'processing'],
    ['a refused read', check({ issue: 'access_denied', processing: null, availability: null }), 'denied'],
    ['an unread recording', check({ issue: 'not_attempted', processing: null, availability: null }), 'not_checked'],
    ['a value that was not recognised', check({ processing: null, availability: null }), 'unknown'],
  ])('maps %s to a source state that is never "missing"', (_name, value, expected) => {
    expect(stateOf(target, value, 'raw_fixations')?.cloud).toBe(expected);
  });

  it('separates mapped data from raw data', () => {
    expect(stateOf(target, check(), 'mapped_fixations')?.cloud).toBe('manual_export');
    expect(stateOf(target, check({}, true), 'mapped_fixations')?.cloud).toBe('enrichment_import');
    expect(stateOf({ ...target, mapping: 'not_started' }, check(), 'mapped_fixations')?.cloud).toBe('requires_mapping');
    expect(stateOf(target, check(), 'scene_video')).toMatchObject({ cloud: 'unsupported', storage: 'unsupported' });
  });

  it('separates what is stored, disabled, not set up and hidden', () => {
    expect(stateOf(target, null, 'raw_gaze')?.storage).toBe('not_stored');
    expect(stateOf(target, null, 'raw_gaze', { canSeeRawFiles: false })?.storage).toBe('hidden');
    expect(stateOf(target, null, 'raw_gaze', { snapshot: null })?.storage).toBe('not_ready');
    expect(stateOf(target, null, 'raw_gaze', { snapshot: { ...snapshot, enabled: { ...snapshot.enabled, eye_tracking: false } } })?.storage).toBe('disabled');
    // לפני מיגרציה 0016 המסד אינו מקבל אירועים, אבל מקבל קיבועים.
    const old = { snapshot: { ...snapshot, acquisitions: null } };
    expect(stateOf(target, null, 'raw_events', old)?.storage).toBe('not_ready');
    expect(stateOf(target, null, 'raw_fixations', old)?.storage).toBe('not_stored');
    expect(defaultAcquisitionKinds(old.snapshot)).toEqual(['raw_fixations']);
  });
});

describe('planning several recordings', () => {
  it('counts stored, missing and blocked recordings and estimates only from real sizes', async () => {
    const { state, deps } = await world();
    const none = new Map<string, CloudCheck>();
    const first = planAcquisition(dataset, state.snapshot, [target, second], ['raw_fixations'], { checks: none, refresh: false });
    expect(summarizePlan(first)).toMatchObject({ selected: 2, ready: 2, filesToStore: 2, filesStored: 0, estimatedBytes: null });
    await acquireRecording(target, ['raw_fixations'], false, deps(() => archive()));
    expect([...storedKindsOf(state.snapshot, 'R-1')]).toEqual(['raw_fixations']);
    const next = planAcquisition(dataset, state.snapshot, [target, second], ['raw_fixations'], { checks: none, refresh: false });
    expect(next.map((entry) => entry.blocker)).toEqual(['all_stored', null]);
    // משך כפול, ולכן הערכה כפולה.
    expect(at(next, 1).estimatedBytes).toBe(at(state.snapshot.files, 0).byteSize * 2);
  });

  it('blocks unlinked, ambiguous and unready recordings', async () => {
    const { state } = await world();
    const unlinked = recording('R-3', 'S-1', null, { pupilCloudId: null });
    const twin = recording('R-4', 'S-1', null, { pupilCloudId: OTHER });
    const wide = { ...dataset, recordings: [target, second, unlinked, twin] };
    const plan = planAcquisition(wide, state.snapshot, wide.recordings, ALL, {
      checks: new Map([['R-1', check({ processing: 'processing' })]]),
      refresh: false,
    });
    expect(plan.map((entry) => entry.blocker)).toEqual(['processing', 'ambiguous', 'not_linked', 'ambiguous']);
    expect(plan.every((entry) => entry.kinds.length === 0)).toBe(true);
  });

  it('lists the history of a recording from the newest', async () => {
    const { gateway, deps } = await world();
    const result = await acquireRecording(target, ['raw_events'], false, deps(() => archive()));
    const record = acquisitionRecordOf({ recordingId: 'R-1' }, result);
    if (record === null) throw new Error('record expected');
    await gateway.recordAcquisition(record);
    const [entry] = acquisitionsOfRecording(await gateway.load(), 'R-1');
    expect(entry).toMatchObject({ source: 'recording_data', evidence: 'specification', outcome: 'stored', storedCount: 1, acquiredBy: 'RA-01' });
    expect(JSON.stringify(entry)).not.toContain(REF);
  });
});
