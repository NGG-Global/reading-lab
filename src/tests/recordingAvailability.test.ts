import { describe, expect, it } from 'vitest';
import type { ResearchFile, ResearchFileSnapshot, StudyDataset } from '../models';
import { buildFileRows, EMPTY_FILE_FILTERS, fileFilterOptions, filterFileRows, summarizeFiles } from '../services/fileCenter';
import { readPupilEntries } from '../services/pupilExport';
import { rawReplacementOf, readRawRecordingExport } from '../services/pupilStorage';
import { assessRecordingAvailability, type AvailabilityItemKey } from '../services/recordingAvailability';
import { buildDemoPupilExport } from '../services/demoPupilExport';
import { buildDemoRawExport } from '../services/demoRawExport';
import { generateDemoDataset } from '../services/demoData';
import { at } from './fixtures';
import { localFixture } from './localFixtures';

/* זמינות נתונים של הקלטה ומרכז הקבצים (שלב 18C.4). כל הרשומות סינתטיות. */

const fixture = localFixture();
const recording = at(fixture.dataset.recordings.filter((entry) => entry.pupilCloudId === fixture.child.hebrewRef), 0);
const EMPTY: ResearchFileSnapshot = {
  enabled: { stimuli: true, enrichments: true, eye_tracking: true },
  files: [],
  enrichments: [],
  acquisitions: [],
  packages: [],
    collection: null,
};

let serial = 0;
function file(overrides: Partial<ResearchFile> = {}): ResearchFile {
  serial += 1;
  return {
    id: `F-${String(serial)}`,
    kind: 'raw_gaze',
    sha256: String(serial).padStart(64, '0'),
    byteSize: 1_000,
    mimeType: 'text/csv',
    source: 'pupil_recording_export',
    versionNumber: 1,
    replacesFileId: null,
    referenceImageId: null,
    mapperVariant: null,
    rowCount: 1,
    widthPx: null,
    heightPx: null,
    recordingIds: [recording.id],
    uploadStatus: 'stored',
    validation: 'unverified',
    processing: 'not_processed',
    uploadedBy: 'RA-01',
    reservedAt: '2026-12-23T08:00:00.000Z',
    storedAt: '2026-12-23T08:00:01.000Z',
    archivedAt: null,
    version: 1,
    ...overrides,
  };
}

function statuses(dataset: StudyDataset, snapshot: ResearchFileSnapshot | null, target = recording, canSeeRawFiles = true) {
  const items = assessRecordingAvailability(dataset, target, { snapshot, canSeeRawFiles });
  return Object.fromEntries(items.map((item) => [item.key, `${item.status}:${item.reason}`])) as Record<AvailabilityItemKey, string>;
}

describe('recording data availability', () => {
  it('reports ten items in order, and separates missing, unknown and not checked', () => {
    const items = assessRecordingAvailability(fixture.dataset, recording, { snapshot: EMPTY, canSeeRawFiles: true });
    expect(items.map((item) => item.key)).toEqual([
      'metadata',
      'scene_video',
      'raw_gaze',
      'raw_fixations',
      'mapped_fixations',
      'reference_images',
      'aoi_approved',
      'coordinates_verified',
      'measurement',
      'export_ready',
    ]);
    const result = statuses(fixture.dataset, EMPTY);
    expect(result.raw_gaze).toBe('missing:file_not_stored');
    expect(result.reference_images).toBe('missing:images_not_linked');
    expect(result.aoi_approved).toBe('not_checked:no_images_to_check');
    expect(result.coordinates_verified).toBe('not_checked:no_export_in_run');
    expect(result.export_ready).toBe('missing:measurement_none');
    // מרשם שלא נקרא או קבצים שאינם מוצגים לצופה אינם "חסר".
    expect(statuses(fixture.dataset, null).raw_gaze).toBe('unknown:registry_unavailable');
    expect(statuses(fixture.dataset, EMPTY, recording, false).mapped_fixations).toBe('unknown:files_hidden');
  });

  it('follows the state of the stored file', () => {
    const of = (overrides: Partial<ResearchFile>) => statuses(fixture.dataset, { ...EMPTY, files: [file(overrides)] }).raw_gaze;
    expect(of({})).toBe('available:file_stored');
    expect(of({ uploadStatus: 'missing' })).toBe('missing:file_missing_in_storage');
    expect(of({ uploadStatus: 'reserved' })).toBe('not_checked:file_upload_incomplete');
    expect(of({ validation: 'invalid' })).toBe('invalid:file_content_invalid');
    expect(of({ archivedAt: '2026-12-23T09:00:00.000Z' })).toBe('missing:file_not_stored');
    expect(of({ recordingIds: ['another'] })).toBe('missing:file_not_stored');
  });

  it('reads metadata, video, test clips and unclassified recordings as documented', () => {
    const change = (patch: Partial<typeof recording>) => ({ ...recording, ...patch });
    expect(statuses(fixture.dataset, EMPTY, change({ pupilCloudId: null })).metadata).toBe('missing:not_linked');
    expect(statuses(fixture.dataset, EMPTY, change({ recordedAt: null })).metadata).toBe('unknown:time_or_duration_unknown');
    expect(statuses(fixture.dataset, EMPTY, change({ availability: 'corrupted' })).scene_video).toBe('invalid:video_corrupted');
    const clip = statuses(fixture.dataset, EMPTY, change({ classificationStatus: 'test_clip', conditionId: null }));
    expect(clip.measurement).toBe('not_applicable:test_clip');
    const waiting = statuses(fixture.dataset, EMPTY, change({ classificationStatus: 'pending', conditionId: null }));
    expect(waiting.measurement).toBe('not_checked:awaiting_classification');
  });

  it('gives every recording of the demo a complete list without changing the dataset', () => {
    const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });
    const before = JSON.stringify(dataset);
    for (const entry of dataset.recordings) {
      expect(assessRecordingAvailability(dataset, entry, { snapshot: EMPTY, canSeeRawFiles: true })).toHaveLength(10);
    }
    expect(JSON.stringify(dataset)).toBe(before);
  });
});

describe('file centre rows, counters and filters', () => {
  const image = at(fixture.dataset.referenceImages, 0);
  const raw = file();
  const files = [
    raw,
    file({ kind: 'stimulus_image', recordingIds: [], referenceImageId: image.id, sha256: image.sha256 }),
    file({ kind: 'mapped_fixations' }),
    file({ uploadStatus: 'missing' }),
    file({ recordingIds: ['gone'] }),
    file({ kind: 'raw_fixations', validation: 'invalid' }),
    file({ kind: 'raw_fixations', sha256: raw.sha256 }),
    file({ uploadStatus: 'reserved' }),
    file({ archivedAt: '2026-12-23T09:00:00.000Z' }),
    file({ replacesFileId: raw.id, versionNumber: 2 }),
  ];
  const snapshot = { ...EMPTY, files };
  const rows = buildFileRows(fixture.dataset, snapshot);

  it('counts each state once and never shows hidden files as zero', () => {
    const summary = summarizeFiles(fixture.dataset, snapshot, rows, true);
    expect(summary.conditions).toEqual({ incomplete: 1, missing: 1, unmatched: 2, error: 1, duplicate: 2, replaced: 1, archived: 1 });
    expect(summary).toMatchObject({ referenceImages: 1, mappedFixations: 1, enrichments: 0, usedBytes: 8_000 });
    expect(summary.imagesWithoutFile).toBeGreaterThan(0);
    expect(summarizeFiles(fixture.dataset, EMPTY, [], false)).toMatchObject({
      rawFiles: null,
      mappedFixations: null,
      enrichments: null,
    });
  });

  it('does not call an export image that equals the library image a duplicate', () => {
    const pair = [at(files, 1), file({ kind: 'export_reference_image', recordingIds: [], sha256: image.sha256 })];
    const own = buildFileRows(fixture.dataset, { ...EMPTY, files: pair });
    expect(own.flatMap((row) => row.conditions)).not.toContain('duplicate');
  });

  it('filters by participant, book, language, place, status and condition', () => {
    const shown = (patch: Partial<typeof EMPTY_FILE_FILTERS>) =>
      filterFileRows(fixture.dataset, rows, { ...EMPTY_FILE_FILTERS, ...patch }).map((row) => row.file.id).sort();
    const id = (index: number) => at(files, index).id;
    // גרסה קודמת וארכיון אינם מוצגים בלי בקשה.
    expect(shown({})).not.toContain(raw.id);
    expect(shown({ includeInactive: true })).toHaveLength(files.length);
    expect(shown({ condition: 'missing' })).toEqual([id(3)]);
    expect(shown({ condition: 'replaced' })).toEqual([raw.id]);
    expect(shown({ type: 'stimuli' })).toEqual([id(1)]);
    expect(shown({ validation: 'invalid' })).toEqual([id(5)]);
    expect(shown({ uploadStatus: 'reserved' })).toEqual([id(7)]);
    expect(shown({ recordingId: recording.id })).not.toContain(id(4));
    expect(shown({ search: '007', type: 'mapped_fixations' })).toEqual([id(2)]);
    expect(shown({ printedLanguage: 'english' })).toEqual([]);
    const options = fileFilterOptions(fixture.dataset, rows, EMPTY_FILE_FILTERS);
    expect(options.participants.map((entry) => entry.code)).toEqual(['007']);
    expect(options.recordings).toEqual([recording.id]);
    const place = at(options.places, 0).place;
    expect(shown({ place })).toEqual([id(1)]);
  });

  it('suggests a new version of a raw file only for the same recordings and kind', () => {
    const next = { kind: 'raw_gaze' as const, sha256: 'f'.repeat(64) };
    const single = { ...EMPTY, files: [raw] };
    expect(rawReplacementOf(single, next, [recording.id])?.id).toBe(raw.id);
    expect(rawReplacementOf(single, next, ['another'])).toBeNull();
    expect(rawReplacementOf(single, { ...next, kind: 'raw_fixations' }, [recording.id])).toBeNull();
    expect(rawReplacementOf(single, { ...next, sha256: raw.sha256 }, [recording.id])).toBeNull();
  });

  it('builds demo files that the real readers recognise', async () => {
    const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });
    const result = await readRawRecordingExport(buildDemoRawExport(dataset));
    expect(result).toMatchObject({ unrecognized: 0, ignored: 0 });
    expect(result.files).toHaveLength(8);
    expect((await readPupilEntries(buildDemoPupilExport(dataset, { withAoi: false }), 'folder')).groups.length).toBeGreaterThan(0);
  });
});
