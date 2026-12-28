import { describe, expect, it, vi } from 'vitest';
import {
  isDocumentedSceneVideoName,
  matchSceneVideos,
  MAX_RECORDING_INFO_BYTES,
  MAX_SCENE_BATCH_ENTRIES,
  MAX_SCENE_BATCH_FOLDERS,
  parseRecordingInfo,
  readSceneVideoBatch,
  type SceneBatchEntry,
} from '../services/sceneVideoBatch';
import { generateDemoDataset } from '../services/demoData';
import type { ReadTextFileResult } from '../utils/files';
import { child, datasetOf, recording, session } from './fixtures';

/*
 * בחירת וידאו סצנה במקבץ (שלב 15), על תיקיות ייצוא סינתטיות בזיכרון. המזהים סינתטיים
 * בעליל, ו"קובצי הווידאו" הם ידיות בלבד: הבדיקות מוודאות שתוכנם אינו נקרא לעולם.
 */
const ID_A = '00000000-0000-4000-8000-0000000000a1';
const ID_B = '00000000-0000-4000-8000-0000000000b2';
const ID_C = '00000000-0000-4000-8000-0000000000c3';
const ID_OTHER = '00000000-0000-4000-8000-00000000ff99';
const NS = 1_000_000_000;

interface FakeFile {
  path: string;
}

function infoText(fields: Record<string, unknown>): string {
  return JSON.stringify({
    android_device_id: 'synthetic-device',
    template_data: { notes: 'PRIVATE-TEMPLATE-ANSWER' },
    wearer_name: 'PRIVATE-WEARER-NAME',
    workspace_id: '00000000-0000-4000-8000-00000000eeee',
    start_time: 1_765_785_600_000_000_000,
    ...fields,
  });
}

function textFile(path: string, content: string, size = content.length) {
  const readText = vi.fn((maxBytes: number): Promise<ReadTextFileResult> =>
    Promise.resolve(size > maxBytes ? { ok: false, error: 'too_large' } : { ok: true, text: content }),
  );
  const entry: SceneBatchEntry<FakeFile> = { path, size, handle: { path }, readText };
  return { entry, readText };
}

function videoFile(path: string, size = 5_000_000) {
  const readText = vi.fn((): Promise<ReadTextFileResult> => Promise.reject(new Error('a video must never be read')));
  const entry: SceneBatchEntry<FakeFile> = { path, size, handle: { path }, readText };
  return { entry, readText };
}

const SCENE = (prefix: string, start: string, end: string) => `${prefix}_${start}-${end}.mp4`;

describe('info.json', () => {
  it('reads the recording identifier and duration only, and drops every other field', () => {
    expect(parseRecordingInfo(infoText({ recording_id: ID_A.toUpperCase(), duration: 40 * NS }))).toEqual({
      recordingId: ID_A,
      durationNs: 40 * NS,
    });
  });

  it('rejects text that is not a JSON object or has no valid recording identifier', () => {
    expect(parseRecordingInfo('{not json')).toBeNull();
    expect(parseRecordingInfo('[]')).toBeNull();
    expect(parseRecordingInfo('null')).toBeNull();
    expect(parseRecordingInfo(infoText({ recording_id: 'R-1' }))).toBeNull();
    expect(parseRecordingInfo(infoText({ recording_id: 7 }))).toBeNull();
    expect(parseRecordingInfo(infoText({}))).toBeNull();
  });

  it('keeps an unusable duration as unknown, never as zero', () => {
    for (const duration of [-1, 1.5, '40000000000', null, undefined]) {
      expect(parseRecordingInfo(infoText({ recording_id: ID_A, duration }))).toEqual({
        recordingId: ID_A,
        durationNs: null,
      });
    }
    expect(parseRecordingInfo(infoText({ recording_id: ID_A, duration: 0 }))?.durationNs).toBe(0);
  });
});

describe('documented scene video names', () => {
  it('accepts the documented "Timeseries Data + Scene Video" name only', () => {
    expect(isDocumentedSceneVideoName(SCENE('a1b2c3d4', '1765785600000000000', '1765785640000000000'))).toBe(true);
    expect(isDocumentedSceneVideoName('A1B2_1-2.MP4')).toBe(true);
    // כך נקרא הקובץ בייצואים שפורסמו: זמנים בשניות עשרוניות.
    expect(isDocumentedSceneVideoName(SCENE('0a1b2c3d', '0.0', '8.235'))).toBe(true);
    for (const name of [
      'Neon Scene Camera v1 ps1.mp4',
      'Neon Sensor Module v1 ps1.mp4',
      'scene.mp4',
      'a1b2_1-2.mov',
      'a1b2_1-2.mp4.part',
      'zz_1-2.mp4',
      'a1b2_1_2.mp4',
      'a1b2_.5-2.mp4',
      'a1b2_1.-2.mp4',
      'a1b2_1.2.3-4.mp4',
    ]) {
      expect(isDocumentedSceneVideoName(name)).toBe(false);
    }
  });
});

describe('reading a selected export folder', () => {
  it('groups by folder, reads info.json only, and counts what it cannot use', async () => {
    const infoA = textFile('export/027-session1-a1/info.json', infoText({ recording_id: ID_A, duration: 40 * NS }));
    const videoA = videoFile(`export/027-session1-a1/${SCENE('a1b2c3d4', '100', '200')}`);
    const infoB = textFile('export/027-session1-b2/info.json', infoText({ recording_id: ID_B, duration: 300 * NS }));
    const infoBad = textFile('export/broken/info.json', '{"recording_id": ');
    const orphan = videoFile(`export/loose/${SCENE('ffff0000', '1', '2')}`);
    const native = videoFile('export/native/Neon Scene Camera v1 ps1.mp4');
    const eyes = videoFile('export/native/Neon Sensor Module v1 ps1.mp4');
    const other = textFile('export/027-session1-a1/gaze.csv', 'timestamp [ns]\n1');
    const entries = [infoA, videoA, infoB, infoBad, orphan, native, eyes, other].map((file) => file.entry);

    const batch = await readSceneVideoBatch(entries);

    expect(batch.issue).toBeNull();
    expect(batch.folders).toEqual([
      {
        recordingId: ID_A,
        durationNs: 40 * NS,
        videos: [{ name: SCENE('a1b2c3d4', '100', '200'), size: 5_000_000, handle: { path: videoA.entry.path } }],
      },
    ]);
    expect(batch.counts).toEqual({
      files: 8,
      infoFolders: 3,
      infoTooLarge: 0,
      infoUnreadable: 0,
      infoInvalid: 1,
      infoDuplicate: 0,
      noSceneVideo: 1,
      videosWithoutInfo: 1,
      ignoredVideos: 2,
    });
    // נקראו רק קובצי info.json; קובצי הווידאו וקבצים אחרים לא נקראו כלל.
    for (const file of [infoA, infoB, infoBad]) expect(file.readText).toHaveBeenCalledWith(MAX_RECORDING_INFO_BYTES);
    for (const file of [videoA, orphan, native, eyes, other]) expect(file.readText).not.toHaveBeenCalled();
    // שום שם תיקייה, שם נבדק או נתון תבנית אינו נשאר בתוצאה.
    expect(JSON.stringify({ folders: batch.folders.map(({ recordingId, durationNs, videos }) => ({ recordingId, durationNs, names: videos.map((video) => video.name) })), counts: batch.counts })).not.toMatch(
      /export|027-session|PRIVATE|synthetic-device|eeee/,
    );
  });

  it('orders decimal start times by their value', async () => {
    const info = textFile('rec/info.json', infoText({ recording_id: ID_A }));
    const names = [SCENE('a1', '10.5', '12.0'), SCENE('b2', '9.75', '10.5'), SCENE('c3', '0.0', '9.75')];
    const batch = await readSceneVideoBatch([info.entry, ...names.map((name) => videoFile(`rec/${name}`).entry)]);
    expect(batch.folders[0]?.videos.map((video) => video.name)).toEqual([...names].reverse());
  });

  it('orders several section videos by their start time, numerically', async () => {
    const batch = await readSceneVideoBatch([
      textFile('rec/info.json', infoText({ recording_id: ID_A, duration: 40 * NS })).entry,
      videoFile(`rec/${SCENE('aa', '1000', '2000')}`).entry,
      videoFile(`rec/${SCENE('aa', '900', '1000')}`).entry,
    ]);
    expect(batch.folders[0]?.videos.map((video) => video.name)).toEqual([
      SCENE('aa', '900', '1000'),
      SCENE('aa', '1000', '2000'),
    ]);
  });

  it('reads one recording folder, and files chosen without a folder', async () => {
    const single = await readSceneVideoBatch([
      textFile('only/info.json', infoText({ recording_id: ID_C })).entry,
      videoFile(`only/${SCENE('c3', '1', '2')}`).entry,
    ]);
    expect(single.folders.map((folder) => folder.recordingId)).toEqual([ID_C]);
    const flat = await readSceneVideoBatch([
      textFile('info.json', infoText({ recording_id: ID_C })).entry,
      videoFile(SCENE('c3', '1', '2')).entry,
    ]);
    expect(flat.folders.map((folder) => folder.recordingId)).toEqual([ID_C]);
  });

  it('reports an info.json that is too large or unreadable without using it', async () => {
    const large = textFile('a/info.json', infoText({ recording_id: ID_A }), MAX_RECORDING_INFO_BYTES + 1);
    const unreadable: SceneBatchEntry<FakeFile> = {
      path: 'b/info.json',
      size: 10,
      handle: { path: 'b/info.json' },
      readText: () => Promise.resolve({ ok: false, error: 'not_utf8' }),
    };
    const batch = await readSceneVideoBatch([
      large.entry,
      videoFile(`a/${SCENE('aa', '1', '2')}`).entry,
      unreadable,
      videoFile(`b/${SCENE('bb', '1', '2')}`).entry,
    ]);
    expect(batch.folders).toEqual([]);
    expect(batch.counts).toMatchObject({ infoTooLarge: 1, infoUnreadable: 1 });
  });

  it('never uses a folder with two info.json files, whichever recording each names', async () => {
    const lower = textFile('rec/info.json', infoText({ recording_id: ID_A }));
    const upper = textFile('rec/INFO.JSON', infoText({ recording_id: ID_B }));
    const video = videoFile(`rec/${SCENE('aa', '1', '2')}`);
    const batch = await readSceneVideoBatch([lower.entry, upper.entry, video.entry]);
    expect(batch.folders).toEqual([]);
    expect(batch.counts).toMatchObject({ infoFolders: 0, infoDuplicate: 1, videosWithoutInfo: 0 });
    expect(batch.issue).toBeNull();
    expect(lower.readText).not.toHaveBeenCalled();
    expect(upper.readText).not.toHaveBeenCalled();
  });

  it('reads nothing when the selection is too large', async () => {
    const info = textFile('a/info.json', infoText({ recording_id: ID_A }));
    const filler = Array.from({ length: MAX_SCENE_BATCH_ENTRIES }, (_, index) => videoFile(`x/${String(index)}.txt`).entry);
    const batch = await readSceneVideoBatch([info.entry, ...filler]);
    expect(batch.issue).toBe('too_many_entries');
    expect(info.readText).not.toHaveBeenCalled();

    const folders = Array.from({ length: MAX_SCENE_BATCH_FOLDERS + 1 }, (_, index) =>
      textFile(`f${String(index)}/info.json`, infoText({ recording_id: ID_A })),
    );
    const many = await readSceneVideoBatch(folders.map((file) => file.entry));
    expect(many.issue).toBe('too_many_folders');
    expect(folders.every((file) => file.readText.mock.calls.length === 0)).toBe(true);
  });

  it('says when nothing in the selection is recognised', async () => {
    const batch = await readSceneVideoBatch([
      textFile('photos/readme.txt', 'x').entry,
      videoFile('photos/Neon Scene Camera v1 ps1.mp4').entry,
    ]);
    expect(batch.issue).toBe('nothing_recognised');
    expect(batch.counts.ignoredVideos).toBe(1);
  });
});

describe('matching export folders to recordings of the study', () => {
  function studyDataset() {
    return datasetOf({
      participants: [child('RL-C-027', { code: '027' }), child('RL-C-031', { code: '031', archivedOn: '2026-12-01' })],
      sessions: [session('S-27', 'RL-C-027'), session('S-31', 'RL-C-031')],
      recordings: [
        recording('R-A', 'S-27', null, { pupilCloudId: ID_A.toUpperCase(), durationSeconds: 40 }),
        recording('R-B', 'S-27', null, { pupilCloudId: ID_B, durationSeconds: 300 }),
        recording('R-NONE', 'S-27', null, { pupilCloudId: null }),
        recording('R-ARCH', 'S-31', null, { pupilCloudId: ID_C }),
      ],
    });
  }

  async function batchOf(folders: { folder: string; id: string; durationNs?: number }[]) {
    const entries = folders.flatMap(({ folder, id, durationNs }) => [
      textFile(`${folder}/info.json`, infoText({ recording_id: id, duration: durationNs ?? 40 * NS })).entry,
      videoFile(`${folder}/${SCENE('ab', '1', '2')}`).entry,
    ]);
    return readSceneVideoBatch(entries);
  }

  it('matches by the Pupil Cloud identifier only, ignoring letter case and folder names', async () => {
    // שם התיקייה מטעה בכוונה: הוא מזכיר הקלטה אחרת. השיוך נעשה לפי info.json בלבד.
    const batch = await batchOf([
      { folder: 'R-B-031', id: ID_A },
      { folder: 'R-A-027', id: ID_B, durationNs: 301 * NS },
    ]);
    const result = matchSceneVideos(batch, studyDataset());
    expect([...result.matches.keys()].sort()).toEqual(['R-A', 'R-B']);
    expect(result.matches.get('R-A')).toMatchObject({ infoDurationSeconds: 40, durationMismatch: false });
    expect(result.matches.get('R-B')).toMatchObject({ infoDurationSeconds: 301, durationMismatch: false });
    expect(result.summary).toEqual({ matched: 2, notInStudy: 0, ambiguous: 0 });
  });

  it('never matches a recording of another study, project or an archived child', async () => {
    const batch = await batchOf([
      { folder: 'x', id: ID_OTHER },
      { folder: 'y', id: ID_C },
    ]);
    const result = matchSceneVideos(batch, studyDataset());
    expect(result.matches.size).toBe(0);
    expect(result.summary).toEqual({ matched: 0, notInStudy: 2, ambiguous: 0 });
  });

  it('leaves a recording named by two folders, or a shared identifier, unmatched', async () => {
    const twice = await batchOf([
      { folder: 'one', id: ID_A },
      { folder: 'two', id: ID_A },
    ]);
    expect(matchSceneVideos(twice, studyDataset()).summary).toEqual({ matched: 0, notInStudy: 0, ambiguous: 1 });

    const shared = studyDataset();
    shared.recordings.push(recording('R-COPY', 'S-27', null, { pupilCloudId: ID_B }));
    const result = matchSceneVideos(await batchOf([{ folder: 'b', id: ID_B }]), shared);
    expect(result.matches.size).toBe(0);
    expect(result.summary.ambiguous).toBe(1);
  });

  it('matches the visibly synthetic identifiers of the demo, so the demo can show a verified video', async () => {
    const demo = generateDemoDataset({ referenceDate: '2026-12-20' });
    const linked = demo.recordings.filter((entry) => entry.pupilCloudId !== null);
    expect(linked.length).toBeGreaterThan(0);
    for (const entry of linked) {
      expect(entry.pupilCloudId).toMatch(/^00000000-0000-4000-8000-000000[0-9a-f]{6}$/);
    }
    const target = linked.find((entry) => entry.durationSeconds !== null);
    if (!target?.pupilCloudId || target.durationSeconds === null) throw new Error('no demo recording with a duration');
    const batch = await batchOf([
      { folder: 'demo', id: target.pupilCloudId, durationNs: Math.round(target.durationSeconds * NS) },
    ]);
    const result = matchSceneVideos(batch, demo);
    expect([...result.matches.keys()]).toEqual([target.id]);
    expect(result.matches.get(target.id)?.durationMismatch).toBe(false);
  });

  it('flags a duration in info.json that differs from the documented one, and keeps a missing one unknown', async () => {
    const batch = await batchOf([
      { folder: 'a', id: ID_A, durationNs: 50 * NS },
      { folder: 'b', id: ID_B, durationNs: -1 },
    ]);
    const result = matchSceneVideos(batch, studyDataset());
    expect(result.matches.get('R-A')).toMatchObject({ infoDurationSeconds: 50, durationMismatch: true });
    expect(result.matches.get('R-B')).toMatchObject({ infoDurationSeconds: null, durationMismatch: false });
  });
});
