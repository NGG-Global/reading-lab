import { screen, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import type { StudyDataset, StudyRole } from '../models';
import { InMemoryResearchFileGateway, ResearchFileMemory } from '../repositories';
import type { PupilExportGroup, PupilSourceEntry } from '../services/pupilExport';
import {
  inspectMappedGaze,
  matchStorage,
  newEnrichmentRecord,
  readRawRecordingExport,
  storableFilesOf,
  storageRequest,
  type StorableFile,
} from '../services/pupilStorage';
import { storeResearchFile } from '../services/researchFileStore';
import type { FakeSceneVideoGateway } from './fakeSceneVideos';
import { localExportFiles, localFixture, localGroups, localInput } from './localFixtures';
import { createSavedRun } from './localRuns';
import { BASE_NS, csvText, NS_PER_MS } from './pupilFixtures';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, STUDY_B, TEST_EMAIL, TEST_PASSWORD, type FakeDatabase } from './renderDatabaseApp';

/** מחקר סינתטי עם ריצה שמורה, שהקבצים שלה שמורים במאגר: נקודת הפתיחה של בדיקות העמוד. */

export const fixture = localFixture();

export function textEntry(path: string, text: string): PupilSourceEntry {
  const data = new TextEncoder().encode(text);
  return { path, size: data.byteLength, read: () => Promise.resolve({ ok: true, data }) };
}

/** ייצוא גולמי סינתטי של ההקלטה בעברית, עם קובץ אירועים שתחילתו 200ms לפני הקיבוע הראשון. */
export function rawEntries(ref: string): PupilSourceEntry[] {
  const at = (ms: number) => String(BASE_NS + BigInt(ms) * NS_PER_MS);
  return [
    textEntry(
      'fixations.csv',
      csvText(
        ['section id', 'recording id', 'fixation id', 'start timestamp [ns]', 'end timestamp [ns]', 'duration [ms]', 'fixation x [px]', 'fixation y [px]', 'azimuth [deg]', 'elevation [deg]'],
        [['s', ref, '1', at(0), at(600), '600', '812.25', '603.5', '1', '1']],
      ),
    ),
    textEntry('events.csv', csvText(['recording id', 'timestamp [ns]', 'name', 'type'], [[ref, at(-200), 'recording.begin', 'recording']])),
  ];
}

async function store(memory: ResearchFileMemory, dataset: StudyDataset, groups: readonly PupilExportGroup[], gaze: readonly PupilSourceEntry[]): Promise<void> {
  const gateway = new InMemoryResearchFileGateway(memory, () => ({ role: 'researcher', memberCode: 'RA-01' }));
  const save = async (file: StorableFile) => {
    const { recordingIds, blocker } = matchStorage(dataset, file);
    if (blocker !== null) throw new Error(blocker);
    const snapshot = await gateway.load();
    const outcome = await storeResearchFile(gateway, snapshot, storageRequest(file, recordingIds, { snapshot, replaces: null }));
    if (!outcome.ok) throw new Error(outcome.reason);
  };
  for (const group of groups) {
    const files = storableFilesOf(group);
    for (const file of files) await save(file);
    const entry = gaze.find((candidate) => group.folder === candidate.path.split('/')[0]);
    const mapped = entry === undefined ? null : await inspectMappedGaze(entry);
    if (mapped !== null) await save(mapped);
    await gateway.createEnrichment(newEnrichmentRecord(group, [...files, ...(mapped === null ? [] : [mapped])].map((file) => file.sha256), null));
  }
  const raw = await readRawRecordingExport(rawEntries(fixture.child.hebrewRef));
  for (const file of raw.files) await save(file);
}

/** `gaze` – קובצי `gaze.csv` ממופים, לפי תיקיית ההעשרה. */
export async function storedStudy(gaze: readonly PupilSourceEntry[] = []) {
  const loaded = await localGroups(localExportFiles(fixture));
  const run = createSavedRun(fixture.dataset, loaded.groups, localInput(fixture.dataset, fixture.child, loaded));
  const memory = new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true });
  await store(memory, run.dataset, loaded.groups, gaze);
  return { dataset: run.dataset, memory, runId: run.runId };
}

interface ExplorerOptions {
  role?: StudyRole;
  databases?: Map<string, FakeDatabase>;
  exportsEnabled?: boolean;
  sceneVideos?: FakeSceneVideoGateway;
  /** מחקר שני של אותו חשבון, לבדיקת מעבר בין מחקרים. */
  second?: StudyDataset;
}

/** כניסה למחקר הסינתטי, ישר לעמוד המבוקש. */
export async function signInTo(
  route: string,
  study: { dataset: StudyDataset; memory: ResearchFileMemory },
  options: ExplorerOptions = {},
) {
  const record = { ...STUDY_A, analysisExportsEnabled: options.exportsEnabled === true };
  const auth = new FakeAuthRepository();
  const { second } = options;
  const role = options.role ?? 'researcher';
  auth.studies = second === undefined ? [record] : [record, STUDY_B];
  auth.memberships = auth.studies.map((study) => membershipIn(study, { role, researcherCode: 'RA-01' }));
  const view = renderDatabaseApp({
    auth,
    route,
    dataset: (studyId) => (studyId === STUDY_B.id && second !== undefined ? second : study.dataset),
    researchFiles: new Map([[STUDY_A.id, study.memory]]),
    ...(options.sceneVideos ? { sceneVideos: options.sceneVideos } : {}),
    ...(options.databases ? { databases: options.databases } : {}),
  });
  if (options.exportsEnabled === true) view.databaseOf(STUDY_A.id).analysisExportsEnabled = true;
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  return view;
}

export async function openExplorer(study: Parameters<typeof signInTo>[1], options: ExplorerOptions = {}) {
  const view = await signInTo('/eye-tracking', study, options);
  await screen.findByRole('heading', { level: 2, name: 'הנתונים המוצגים' });
  return view;
}

type ExplorerView = Awaited<ReturnType<typeof openExplorer>>;

/** בוחר את הריצה השמורה ופותח את הקבצים שלה מהמאגר. */
export async function openRunFiles(view: ExplorerView): Promise<void> {
  await view.user.selectOptions(screen.getByLabelText('ריצת ניתוח'), 'LOCAL-1 · AOI מקומי מאושר');
  await view.user.click(await screen.findByRole('button', { name: 'פתיחת קובצי הריצה (2)' }));
  // הטבלה מופיעה כבר אחרי הייצוא הראשון; ההסרה מתאפשרת רק כשהפתיחה הסתיימה.
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'הסרת הנתונים מהזיכרון' })).toBeEnabled();
  });
  await screen.findByRole('region', { name: 'טבלת הקיבועים' });
}
