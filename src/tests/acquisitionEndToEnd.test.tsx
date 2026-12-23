import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acquisitionUrl } from '../../supabase/functions/_shared/acquisitionEndpoints.ts';
import { handleEnrichmentImport } from '../../supabase/functions/_shared/enrichmentImport.ts';
import { handleRecordingAssets } from '../../supabase/functions/_shared/recordingAssets.ts';
import { handleRecordingImport } from '../../supabase/functions/_shared/recordingImport.ts';
import {
  FakeUpstream,
  functionRequest,
  PROJECT_ID,
  projectResult,
  pupilEnvelope,
  recordingResult,
  settingsEnv,
  STUDY_ID,
  USERS,
  WEARER_IDS,
  wearerResult,
  WORKSPACE_ID,
} from '../../supabase/functions/_tests/fakeUpstream.ts';
import type { StudyDataset, StudyRole } from '../models';
import {
  createArchiveInvoker,
  EdgeFunctionPupilCloudGateway,
  PUPIL_ASSETS_FUNCTION,
  PUPIL_ENRICHMENT_FUNCTION,
  PUPIL_IMPORT_FUNCTION,
  ResearchFileMemory,
  type EdgeFunctionInvoker,
} from '../repositories';
import { demoRecordingArchive } from '../services/demoArchives';
import { zipOfFolder } from './fakeAcquisitionCloud';
import { at } from './fixtures';
import { localExportFiles, localFixture } from './localFixtures';
import { captureDownloads, childRow, confirmFolder, createLocalRun, downloaded, openRun, rowsOf, verifyFolder } from './localMeasurementSteps';
import { FakeAuthRepository, type FakeDatabase, membershipIn, renderDatabaseApp, STUDY_A, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';

/**
 * התרחיש השלם של שלב 18D, על נתונים סינתטיים: Pupil Cloud מדומה → הפונקציות עצמן →
 * המאגר הפרטי (בזיכרון) → שיוך להקלטה → תצוגת הקיבועים → AOI מקומי → אימות קואורדינטות →
 * ריצה שמורה → קובצי JASP. הוא אינו מוכיח דבר על Pupil Cloud או על Storage בפועל.
 */

const base = localFixture();
const HEBREW_REF = '44444444-4444-4444-8444-000000000001';
const ENGLISH_REF = '44444444-4444-4444-8444-000000000002';
const HEBREW_ENRICHMENT = 'eeeeeeee-eeee-4eee-8eee-000000000001';
const ENGLISH_ENRICHMENT = 'eeeeeeee-eeee-4eee-8eee-000000000002';
const refs = new Map([
  [base.child.hebrewRef, HEBREW_REF],
  [base.child.englishRef, ENGLISH_REF],
]);
const dataset: StudyDataset = {
  ...base.dataset,
  recordings: base.dataset.recordings.map((entry) => ({ ...entry, pupilCloudId: refs.get(entry.pupilCloudId ?? '') ?? entry.pupilCloudId })),
};
const files = localExportFiles({
  hebrewRows: base.hebrewRows.map((row) => ({ ...row, recording: HEBREW_REF })),
  englishRows: base.englishRows.map((row) => ({ ...row, recording: ENGLISH_REF })),
});
const study = { ...STUDY_A, id: STUDY_ID, analysisExportsEnabled: true };
const target = { workspaceId: WORKSPACE_ID, projectId: PROJECT_ID };

let upstream: FakeUpstream;
let answers: Map<string, () => Response>;
let browserRequests: string[];

const zipResponse = (bytes: Uint8Array) => () => new Response(bytes.slice(), { headers: { 'content-length': String(bytes.byteLength) } });

beforeEach(async () => {
  captureDownloads();
  upstream = new FakeUpstream();
  browserRequests = [];
  upstream.wearers.set(WEARER_IDS.w8775, wearerResult(WEARER_IDS.w8775, '007'));
  for (const id of [HEBREW_REF, ENGLISH_REF]) {
    upstream.recordings.set(id, recordingResult(id, WEARER_IDS.w8775, {}));
    upstream.db.recordings.push({ id: `db-${id}`, study_id: STUDY_ID, pupil_cloud_recording_id: id, archived_at: null });
  }
  upstream.project = () => pupilEnvelope(projectResult({ recording_ids: [HEBREW_REF, ENGLISH_REF] }));
  Object.assign(upstream.studies.get(STUDY_ID) ?? {}, { enrichment_storage_enabled: true, eye_tracking_storage_enabled: true });
  const raw = await demoRecordingArchive(dataset, HEBREW_REF);
  if (raw === null) throw new Error('synthetic archive expected');
  answers = new Map([
    [acquisitionUrl(target, { kind: 'timeseries_export', recordingId: HEBREW_REF }), zipResponse(raw)],
    [
      acquisitionUrl(target, { kind: 'enrichment_list' }),
      () =>
        pupilEnvelope([
          { id: HEBREW_ENRICHMENT, name: 'synthetic he', kind: 'reference-image-mapper', status: 'SUCCESS' },
          { id: ENGLISH_ENRICHMENT, name: 'synthetic en', kind: 'reference-image-mapper', status: 'SUCCESS' },
        ]),
    ],
    [acquisitionUrl(target, { kind: 'enrichment_export', enrichmentId: HEBREW_ENRICHMENT }), zipResponse(zipOfFolder(files, 'rim_he'))],
    [acquisitionUrl(target, { kind: 'enrichment_export', enrichmentId: ENGLISH_ENRICHMENT }), zipResponse(zipOfFolder(files, 'rim_en'))],
  ]);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** השער החי מול ה-handlers עצמם; רק Supabase ו-Pupil Cloud שמאחוריהם מדומים. */
function liveGateway(jwt: string) {
  const deps = {
    env: settingsEnv({ PUPIL_ENRICHMENT_EXPERIMENTAL_ENABLED: 'true' }),
    fetchFn: ((input: string, init?: RequestInit) => {
      const answer = answers.get(input);
      if (answer === undefined) return upstream.fetch(input, init ?? {});
      upstream.requests.push({ url: input, method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: null } as never);
      return Promise.resolve(answer());
    }) as typeof fetch,
    now: () => new Date('2026-12-23T10:00:00Z'),
  };
  const handle = (name: string, request: Request) => {
    if (name === PUPIL_ASSETS_FUNCTION) return handleRecordingAssets(request, deps);
    if (name === PUPIL_IMPORT_FUNCTION) return handleRecordingImport(request, deps);
    return name === PUPIL_ENRICHMENT_FUNCTION ? handleEnrichmentImport(request, deps) : Promise.resolve(new Response(null, { status: 404 }));
  };
  const invoke: EdgeFunctionInvoker = async (name, body) => {
    const response = await handle(name, functionRequest(name, { jwt, body }));
    return { kind: 'response', status: response.status, body: (await response.json()) as unknown };
  };
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    browserRequests.push(JSON.stringify([url, init.headers, init.body]));
    const { signal: _signal, ...rest } = init;
    return handle(url.slice('https://ref.supabase.co/functions/v1/'.length), new Request(url, rest));
  });
  return new EdgeFunctionPupilCloudGateway(
    invoke,
    STUDY_ID,
    () => '2026-12-23T10:00:00Z',
    createArchiveInvoker({ url: 'https://ref.supabase.co', publishableKey: 'sb_publishable_synthetic' }, () => Promise.resolve(jwt)),
  );
}

async function openAs(role: StudyRole, code: string, route: string, databases: Map<string, FakeDatabase>, memory: ResearchFileMemory) {
  const auth = new FakeAuthRepository();
  auth.studies = [study];
  auth.memberships = [membershipIn(study, { role, researcherCode: code, id: `member-${code}` })];
  const view = renderDatabaseApp({
    auth,
    route,
    databases,
    dataset: () => dataset,
    researchFiles: new Map([[STUDY_ID, memory]]),
    pupilCloud: liveGateway(role === 'admin' ? USERS.admin.jwt : USERS.researcher.jwt),
  });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  return view;
}

describe('from Pupil Cloud to the JASP files', () => {
  it('acquires, stores, associates, inspects, verifies, measures and exports without a file from the device', { timeout: 60_000 }, async () => {
    const memory = new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true });
    const databases = new Map<string, FakeDatabase>();
    const view = await openAs('researcher', 'RA-01', '/recordings', databases, memory);

    // 1. נתונים גולמיים, מחלונית ההקלטה.
    await view.user.click(at(await screen.findAllByRole('button', { name: /R-007-HE/ }), 0));
    const drawer = await screen.findByRole('dialog', { name: 'הקלטה R-007-HE' });
    await view.user.click(within(drawer).getByRole('button', { name: 'משיכת נתונים' }));
    await view.user.click(within(await screen.findByRole('dialog', { name: 'משיכת נתונים מ-Pupil Cloud' })).getByRole('button', { name: /^משיכה ושמירה/ }));
    await waitFor(() => {
      expect(memory.files.some((file) => file.kind === 'raw_fixations' && file.uploadStatus === 'stored')).toBe(true);
    });
    await within(drawer).findByText('משיכות קודמות');

    // 2. שתי ההעשרות, ממרכז הקבצים.
    await view.user.click(within(drawer).getByRole('button', { name: 'פתיחה במרכז הקבצים' }));
    const card = await screen.findByRole('region', { name: 'ייבוא העשרות' });
    await view.user.click(within(card).getByRole('button', { name: 'הצגת ההעשרות בפרויקט' }));
    await view.user.click(await within(card).findByRole('button', { name: 'הורדה ובדיקה: synthetic he' }));
    await within(card).findByText('סקירה לפני השמירה (1)');
    await waitFor(() => {
      expect(within(card).getByRole('button', { name: 'הורדה ובדיקה: synthetic en' })).toBeEnabled();
    });
    await view.user.click(within(card).getByRole('button', { name: 'הורדה ובדיקה: synthetic en' }));
    await within(card).findByText('סקירה לפני השמירה (2)');
    await waitFor(() => {
      expect(within(card).getByRole('button', { name: /^שמירת הייצואים שסומנו \(2/ })).toBeEnabled();
    });
    await view.user.click(within(card).getByRole('button', { name: /^שמירת הייצואים שסומנו \(2/ }));
    await waitFor(() => {
      expect(within(card).getAllByText('007: נשמרו 2 קבצים.')).toHaveLength(2);
    });
    expect(memory.enrichments).toHaveLength(2);
    const mapped = memory.files.filter((file) => file.kind === 'mapped_fixations');
    expect(mapped.map((file) => file.recordingIds).sort()).toEqual([['R-007-EN'], ['R-007-HE']]);

    // 3. צפייה בקיבועים מהקבצים השמורים, ואז פתיחת הייצוא השני.
    const panels = within(card).getAllByRole('region', { name: 'לקראת מדידה' });
    const hebrewPanel = panels.find((panel) => panel.textContent.includes('R-007-HE'));
    if (hebrewPanel === undefined) throw new Error('no follow-up panel');
    await view.user.click(within(hebrewPanel).getByRole('button', { name: 'צפייה בפיקסציות של R-007-HE' }));
    const inspection = await screen.findByRole('dialog', { name: /קיבועים/ });
    await view.user.click(at(within(inspection).getAllByRole('button', { name: /סגירה/ }), 0));
    await view.user.click(at(screen.getAllByRole('link', { name: 'מרכז הקבצים' }), 0));
    const listed = await screen.findByRole('region', { name: 'ייצואי ההעשרה השמורים' });
    for (const button of within(listed).getAllByRole('button', { name: /^לקראת מדידה/ })) {
      await view.user.click(button);
      if (within(listed).queryByText('R-007-EN') !== null) break;
    }
    await view.user.click(within(listed).getByRole('button', { name: 'פתיחה בעמוד הניתוח' }));

    // 4. מדידה: דבר אינו נספר לפני שיוך, אימות ואישור מפורשים.
    await screen.findByRole('heading', { level: 2, name: 'ריצת ניתוח שמורה' });
    await createLocalRun(view, 'CLOUD-1');
    const report = screen.getByRole('region', { name: 'דוח הייבוא' });
    await waitFor(() => {
      expect(within(report).getAllByLabelText(/^תמונת ייחוס לתיקייה /)).toHaveLength(2);
    });
    const names = within(report)
      .getAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent)
      .filter((name) => name.startsWith('ייצוא שמור'));
    const hebrewSha = mapped.find((file) => file.recordingIds[0] === 'R-007-HE');
    const hebrewStored = memory.enrichments.find((entry) => entry.fileSha256s.includes(hebrewSha?.sha256 ?? ''));
    for (const name of names) {
      const isHebrew = name.includes((hebrewStored?.groupSha256 ?? 'none').slice(0, 8));
      await confirmFolder(view, name, isHebrew ? base.child.hebrewImageId : base.child.englishImageId);
      expect(screen.queryByRole('button', { name: 'אישור המקטעים המוכנים (2)' })).not.toBeInTheDocument();
    }
    for (const name of names) await verifyFolder(view, name);
    await view.user.click(screen.getByRole('button', { name: 'אישור המקטעים המוכנים (2)' }));
    await view.user.click(within(await screen.findByRole('dialog', { name: 'אישור המקטעים המוכנים' })).getByRole('button', { name: 'אישור' }));
    await view.user.click(screen.getByRole('checkbox', { name: /צוות המחקר אישר שהשדה "אוצר מילים"/ }));
    await view.user.click(screen.getByRole('button', { name: 'שמירה בריצה' }));
    await screen.findByText('השינויים נשמרו בריצה.');
    view.unmount();

    view.databaseOf(STUDY_ID).analysisExportsEnabled = true;
    // 5. ייצוא מבוקר בידי מנהל/ת, בביקור אחר.
    const admin = await openAs('admin', 'RA-02', '/analysis', databases, memory);
    await screen.findByRole('heading', { level: 2, name: 'ריצת ניתוח שמורה' });
    await openRun(admin, 'CLOUD-1');
    for (const value of ['0.15', '0.08', '0.115', '0.07']) expect(childRow('007')).toHaveTextContent(value);
    await admin.user.click(screen.getByRole('button', { name: 'ייצוא מבוקר…' }));
    const dialog = await screen.findByRole('dialog', { name: 'ייצוא ניתוח מבוקר' });
    await admin.user.click(within(dialog).getByRole('checkbox', { name: /אני מאשר\/ת שהייצוא נועד לניתוח המחקר/ }));
    await admin.user.click(within(dialog).getByRole('button', { name: 'רישום הייצוא והורדה' }));
    await within(dialog).findByText(/הייצוא נרשם/);
    expect(await downloaded('H1_Paired_T_Test.csv')).toContain('007,0.15,0.08,0.07,1500,8500,800,9200\r\n');
    expect(at(await rowsOf('H2_Multiple_Regression.csv'), 0)).toMatchObject({ participant_id: '007', pa_mean: '0.115' });

    // 6. גבולות: קריאה בלבד מ-Pupil Cloud, והאסימון אינו מגיע לדפדפן.
    expect(upstream.pupilRequests.length).toBeGreaterThan(0);
    expect(new Set(upstream.pupilRequests.map((request) => request.method))).toEqual(new Set(['GET']));
    const token = settingsEnv()('PUPIL_CLOUD_TOKEN');
    if (token === undefined) throw new Error('synthetic token expected');
    expect(browserRequests.length).toBe(3);
    expect(browserRequests.join()).not.toContain(token);
    expect(browserRequests.every((request) => request.includes('https://ref.supabase.co/functions/v1/'))).toBe(true);
    expect(memory.acquisitions?.map((entry) => [entry.source, entry.outcome])).toEqual([
      ['recording_data', 'stored'],
      ['enrichment_export', 'stored'],
      ['enrichment_export', 'stored'],
    ]);
  });
});
