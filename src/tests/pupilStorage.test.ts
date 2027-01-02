import { parseCsv } from '../services/csv';
import { describe, expect, it } from 'vitest';
import type { ResearchFileSnapshot } from '../models';
import { InMemoryResearchFileGateway, ResearchFileMemory } from '../repositories';
import { readPupilZip, type PupilExportGroup } from '../services/pupilExport';
import {
  gazeEntryOf,
  gazeFileTypeOf,
  inspectMappedGaze,
  markReplacedSources,
  matchStorage,
  newEnrichmentRecord,
  openStoredEnrichment,
  readRawRecordingExport,
  replacementCandidates,
  scanRecordingColumn,
  storableFilesOf,
  storageRequest,
} from '../services/pupilStorage';
import { downloadVerified, storeResearchFile } from '../services/researchFileStore';
import { replacedGroupShas } from '../services/researchFiles';
import { sha256HexSync } from '../utils/sha256';
import { at } from './fixtures';
import { analyzeLocal, analyzeLocalApproved, approveAll, localExportFiles, localFixture, localGroups, localInput } from './localFixtures';
import { csvText, sourceEntries } from './pupilFixtures';
import { buildZip } from './zipFixture';

/* שמירה ופתיחה של ייצואי Pupil Cloud (שלב 18C.3). כל הקבצים והמזהים סינתטיים. */

const fixture = localFixture();
const MAPPED_GAZE_HEADERS = [
  'section id',
  'recording id',
  'timestamp [ns]',
  'gaze detected in reference image',
  'gaze position in reference image x [px]',
  'gaze position in reference image y [px]',
  'fixation id',
  'blink id',
];
const RAW_GAZE_HEADERS = [
  'section id',
  'recording id',
  'timestamp [ns]',
  'gaze x [px]',
  'gaze y [px]',
  'worn',
  'fixation id',
  'blink id',
  'azimuth [deg]',
  'elevation [deg]',
];
const RAW_FIXATION_HEADERS = [
  'section id',
  'recording id',
  'fixation id',
  'start timestamp [ns]',
  'end timestamp [ns]',
  'duration [ms]',
  'fixation x [px]',
  'fixation y [px]',
  'azimuth [deg]',
  'elevation [deg]',
];
const mappedGaze = (ref: string) => csvText(MAPPED_GAZE_HEADERS, [['s', ref, '1766210000000000001', 'True', '1', '2', '1', '']]);

function gatewayOf(memory = new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true })) {
  return { memory, gateway: new InMemoryResearchFileGateway(memory, () => ({ role: 'researcher', memberCode: 'RA-01' })) };
}

async function storeGroup(
  gateway: InMemoryResearchFileGateway,
  group: PupilExportGroup,
  replacesGroup: string | null = null,
): Promise<ResearchFileSnapshot> {
  const files = storableFilesOf(group);
  const before = await gateway.load();
  const replaces = before.enrichments.find((entry) => entry.groupSha256 === replacesGroup) ?? null;
  for (const file of files) {
    const { recordingIds, blocker } = matchStorage(fixture.dataset, file);
    expect(blocker).toBeNull();
    const outcome = await storeResearchFile(
      gateway,
      await gateway.load(),
      storageRequest(file, recordingIds, { snapshot: before, replaces }),
    );
    expect(outcome.ok).toBe(true);
  }
  await gateway.createEnrichment(newEnrichmentRecord(group, files.map((file) => file.sha256), replaces));
  return gateway.load();
}

describe('recognising what may be stored', () => {
  it('offers only the recognised files of the folder, with their original bytes', async () => {
    const files: Record<string, string | Uint8Array> = {
      ...localExportFiles(fixture, { withAoi: true, withSections: true }),
      'rim_he/gaze.csv': mappedGaze(fixture.child.hebrewRef),
      'rim_he/notes.txt': 'unrelated',
      'rim_he/events.csv': 'a,b\n1,2\n',
      'rim_he/video.mp4': 'not a video',
    };
    const { hebrew } = await localGroups(files);
    const storable = storableFilesOf(hebrew);
    expect(storable.map((file) => file.kind).sort()).toEqual([
      'aoi_fixations',
      'aoi_metrics',
      'export_reference_image',
      'mapped_fixations',
      'sections',
    ]);
    const fixations = at(storable.filter((file) => file.kind === 'mapped_fixations'), 0);
    expect(new TextDecoder().decode(await fixations.read())).toBe(files['rim_he/fixations.csv']);
    expect(fixations.recordingRefs).toEqual([fixture.child.hebrewRef]);
    expect(matchStorage(fixture.dataset, fixations)).toMatchObject({ blocker: null, unmatchedRefs: [] });

    const entry = gazeEntryOf(hebrew);
    if (entry === null) throw new Error('gaze entry expected');
    expect(await inspectMappedGaze(entry)).toMatchObject({
      kind: 'mapped_gaze',
      rowCount: 1,
      validation: 'unverified',
      processing: 'not_processed',
    });
    expect(await readRawRecordingExport([entry])).toMatchObject({ files: [], unrecognized: 1 });
  });

  it.each([
    ['\r\n', '\n'],
    ['\n', '\r\n'],
    ['\n', '\r'],
    ['\r\n', '\r'],
  ])('finds a foreign recording in a row after a different line break (%j, %j)', (usual, odd) => {
    const text = ['recording id,timestamp [ns],name,type', 'own,1,a,b', 'own,2,a,b'].join(usual) + odd + 'foreign,3,a,b' + odd;
    expect(scanRecordingColumn(text)?.recordingRefs).toEqual(['foreign', 'own']);
    const parsed = parseCsv(text);
    expect(parsed.ok && parsed.table.rows.map((row) => row[0])).toEqual(['own', 'own', 'foreign']);
  });

  it('refuses a file with a recording that is not in the study, or is there twice', async () => {
    const { hebrew } = await localGroups(localExportFiles(fixture));
    const file = at(storableFilesOf(hebrew), 0);
    expect(matchStorage(fixture.dataset, { ...file, recordingRefs: [...file.recordingRefs, 'synthetic-other'] })).toMatchObject({
      blocker: 'unmatched_recording',
      unmatchedRefs: ['synthetic-other'],
    });
    const recording = at(fixture.dataset.recordings.filter((entry) => entry.pupilCloudId === fixture.child.hebrewRef), 0);
    const doubled = { ...fixture.dataset, recordings: [...fixture.dataset.recordings, { ...recording, id: 'copy' }] };
    expect(matchStorage(doubled, file).blocker).toBe('ambiguous_recording');
    expect(matchStorage(fixture.dataset, { ...file, recordingRefs: [] }).blocker).toBe('recordings_missing');
    expect(matchStorage(fixture.dataset, { ...file, byteSize: 50_000_001 }).blocker).toBe('too_large');
  });

  it('tells raw gaze from mapped gaze by the documented headers', () => {
    expect(gazeFileTypeOf(MAPPED_GAZE_HEADERS)).toBe('mapped');
    expect(gazeFileTypeOf(RAW_GAZE_HEADERS)).toBe('raw');
    expect(gazeFileTypeOf(['timestamp [ns]', 'gaze x [px]', 'gaze y [px]'])).toBeNull();
  });

  it('scans the recording column with and without quotes, a byte order mark and CRLF', () => {
    const rows = [
      ['s', 'rec-b', '1'],
      ['s', 'rec-a', '2'],
      ['s', 'rec-a', '3'],
    ];
    const headers = ['section id', 'recording id', 'timestamp [ns]'];
    const plain = `\uFEFF${[headers, ...rows].map((row) => row.join(',')).join('\r\n')}\r\n`;
    const quoted = [headers, ...rows].map((row) => row.map((cell) => `"${cell}"`).join(',')).join('\n');
    for (const text of [plain, quoted]) {
      expect(scanRecordingColumn(text)).toEqual({ headers, recordingRefs: ['rec-a', 'rec-b'], rowCount: 3 });
    }
  });

  it('reads only fixations.csv and gaze.csv of a raw recording export', async () => {
    const ref = fixture.child.hebrewRef;
    const { entries, readPaths } = sourceEntries({
      'SYNTHETIC-NAME-1/fixations.csv': csvText(RAW_FIXATION_HEADERS, [['s', ref, '1', '1', '2', '1', '3', '4', '0', '0']]),
      'SYNTHETIC-NAME-1/gaze.csv': csvText(RAW_GAZE_HEADERS, [['s', ref, '1', '3', '4', '1.0', '1', '', '0', '0']]),
      'SYNTHETIC-NAME-1/info.json': '{}',
      'SYNTHETIC-NAME-1/scene.mp4': 'x',
      'rim/fixations.csv': localExportFiles(fixture)['rim_he/fixations.csv'] ?? '',
    });
    const result = await readRawRecordingExport(entries);
    expect(result).toMatchObject({ unrecognized: 1, ignored: 2 });
    expect(result.files.map((file) => [file.kind, file.recordingRefs])).toEqual([
      ['raw_fixations', [ref]],
      ['raw_gaze', [ref]],
    ]);
    expect(readPaths.filter((path) => /info|scene/.test(path))).toEqual([]);
    expect(JSON.stringify(storageRequest(at(result.files, 0), ['R'], { snapshot: { enabled: { stimuli: true, enrichments: true, eye_tracking: true }, files: [], enrichments: [], acquisitions: [], packages: [], collection: null }, replaces: null }))).not.toContain('SYNTHETIC-NAME');
  });

  it('rejects a corrupted archive before any file is offered', async () => {
    const encoder = new TextEncoder();
    const zip = buildZip([{ name: 'rim_he/fixations.csv', data: encoder.encode('x') }]);
    const damaged = zip.bytes.slice(0, zip.bytes.length - 12);
    expect(await readPupilZip(damaged, 'x.zip')).toMatchObject({ issue: 'archive_rejected', groups: [] });
  });
});

describe('opening an export from the stored files', () => {
  it('gives the same folder identity and exactly the same analysis as the files on the device', async () => {
    const { gateway } = gatewayOf();
    const loaded = await localGroups(localExportFiles(fixture, { withSections: true }));
    await storeGroup(gateway, loaded.hebrew);
    const snapshot = await storeGroup(gateway, loaded.english);
    const reopened: PupilExportGroup[] = [];
    for (const enrichment of snapshot.enrichments) {
      const result = await openStoredEnrichment(snapshot, enrichment, (file) => downloadVerified(gateway, file));
      if (!result.ok) throw new Error(result.reason);
      expect(result.missingFiles).toBe(0);
      reopened.push(result.group);
    }
    expect(reopened.map((group) => group.id)).toEqual([loaded.hebrew.id, loaded.english.id]);
    const again = { groups: reopened, hebrew: at(reopened, 0), english: at(reopened, 1) };
    const facts = (input: typeof loaded) =>
      analyzeLocalApproved(fixture.dataset, localInput(fixture.dataset, fixture.child, input)).sections.map((section) => [
        section.key,
        section.counted,
        section.totals,
        section.fingerprint,
        section.contextSha256,
        section.configurationSha256,
        section.dataSha256,
      ]);
    expect(facts(again)).toEqual(facts(loaded));
  });

  it('keeps the original identity when a file was not stored, and reports a missing one', async () => {
    const { gateway, memory } = gatewayOf();
    const { hebrew } = await localGroups(localExportFiles(fixture, { withAoi: true, withSections: true }));
    const snapshot = await storeGroup(gateway, hebrew);
    const enrichment = at(snapshot.enrichments, 0);
    memory.files = memory.files.map((file) => (file.kind === 'aoi_metrics' ? { ...file, uploadStatus: 'missing' as const } : file));
    const result = await openStoredEnrichment(await gateway.load(), enrichment, (file) => downloadVerified(gateway, file));
    expect(result).toMatchObject({ ok: true, missingFiles: 1, group: { id: hebrew.id } });

    memory.files = memory.files.map((file) => (file.kind === 'mapped_fixations' ? { ...file, uploadStatus: 'missing' as const } : file));
    expect(await openStoredEnrichment(await gateway.load(), enrichment, (file) => downloadVerified(gateway, file))).toEqual({
      ok: false,
      reason: 'fixations_missing',
    });
  });

  it('refuses damaged content and an identity that does not follow from the recorded hashes', async () => {
    const { gateway, memory } = gatewayOf();
    const { hebrew } = await localGroups(localExportFiles(fixture));
    const snapshot = await storeGroup(gateway, hebrew);
    const enrichment = at(snapshot.enrichments, 0);
    const open = (changed: typeof enrichment) =>
      openStoredEnrichment(snapshot, changed, (file) => downloadVerified(gateway, file));
    expect(await open({ ...enrichment, groupSha256: sha256HexSync(new Uint8Array([1])) })).toEqual({
      ok: false,
      reason: 'identity_mismatch',
    });
    const fixations = at(snapshot.files.filter((file) => file.kind === 'mapped_fixations'), 0);
    memory.objects.set(fixations.id, new TextEncoder().encode('changed'));
    await expect(open(enrichment)).rejects.toMatchObject({ reason: 'hash_mismatch' });
  });
});

describe('replacing an export', () => {
  it('links versions, and outdates the approvals of the replaced export without changing its data', async () => {
    const { gateway } = gatewayOf();
    const loaded = await localGroups(localExportFiles(fixture));
    await storeGroup(gateway, loaded.hebrew);
    const changedRows = fixture.hebrewRows.slice(0, -1);
    const next = (await localGroups(localExportFiles({ ...fixture, hebrewRows: changedRows }))).hebrew;
    const before = await gateway.load();
    const recordingId = at(at(before.files, 0).recordingIds, 0);
    expect(replacementCandidates(before, next.id, [recordingId]).map((entry) => entry.groupSha256)).toEqual([loaded.hebrew.id]);
    expect(replacementCandidates(before, next.id, ['another'])).toEqual([]);
    const snapshot = await storeGroup(gateway, next, loaded.hebrew.id);
    expect(snapshot.enrichments.map((entry) => entry.versionNumber)).toEqual([1, 2]);
    const versions = snapshot.files.filter((file) => file.kind === 'mapped_fixations');
    expect(versions.map((file) => [file.versionNumber, file.uploadStatus])).toEqual([
      [1, 'stored'],
      [2, 'stored'],
    ]);
    expect(at(versions, 1).replacesFileId).toBe(at(versions, 0).id);
    // תמונת הייחוס זהה, ולכן אינה מוחלפת.
    expect(snapshot.files.filter((file) => file.kind === 'export_reference_image')).toHaveLength(1);

    const replaced = replacedGroupShas(snapshot);
    expect([...replaced]).toEqual([loaded.hebrew.id]);
    const input = localInput(fixture.dataset, fixture.child, loaded);
    const analysis = analyzeLocalApproved(fixture.dataset, input);
    const marked = markReplacedSources(analysis, replaced);
    const byGroup = (id: string) => at(marked.sections.filter((section) => section.groupId === id), 0);
    expect(byGroup(loaded.hebrew.id)).toMatchObject({ counted: false, approvalOutdated: true, outdatedParts: ['source'] });
    expect(byGroup(loaded.english.id)).toMatchObject({ counted: true, approvalOutdated: false });
    expect(byGroup(loaded.hebrew.id).totals).toEqual(at(analysis.sections.filter((s) => s.groupId === loaded.hebrew.id), 0).totals);
    // אישור נוסף של אותו ייצוא ישן אינו מחזיר אותו לספירה.
    const reapproved = markReplacedSources(analyzeLocal(fixture.dataset, input, approveAll(analysis)), replaced);
    expect(reapproved.sections.filter((section) => section.counted)).toHaveLength(1);
  });
});
