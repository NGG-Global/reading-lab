import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ResearchFile, StudyRole } from '../models';
import { InMemoryResearchFileGateway, ResearchFileMemory, ResearchFileError } from '../repositories';
import { generateDemoDataset } from '../services/demoData';
import { storeResearchFile } from '../services/researchFileStore';
import { sha256HexSync } from '../utils/sha256';
import { at } from './fixtures';
import { localFixture } from './localFixtures';
import { csvText } from './pupilFixtures';
import { renderApp } from './renderApp';
import { FakeAuthRepository, membershipIn, renderDatabaseApp, STUDY_A, STUDY_B, TEST_EMAIL, TEST_PASSWORD } from './renderDatabaseApp';
import { setViewportWidth } from './viewport';

/*
 * מרכז הקבצים (שלב 18C.4), מעל מאגר בזיכרון ועם קבצים סינתטיים. הבדיקות אינן מוכיחות את
 * ההרשאות של Supabase Storage עצמו; אלה נבדקות לפי docs/acceptance-phase18c.md.
 */

const fixture = localFixture();
const recording = at(fixture.dataset.recordings.filter((entry) => entry.pupilCloudId === fixture.child.hebrewRef), 0);
const GAZE_HEADERS = ['section id', 'recording id', 'timestamp [ns]', 'gaze x [px]', 'gaze y [px]', 'worn', 'fixation id', 'blink id', 'azimuth [deg]', 'elevation [deg]'];
const gazeCsv = (value: string, ref = fixture.child.hebrewRef) => csvText(GAZE_HEADERS, [['s', ref, '1', value, '2', '1.0', '', '', '0', '0']]);
const asFile = (text: string, name = 'gaze.csv') => new File([text], name, { type: 'text/csv' });

const enabled = () => new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true });

async function plant(memory: ResearchFileMemory, text: string): Promise<ResearchFile> {
  const gateway = new InMemoryResearchFileGateway(memory, () => ({ role: 'researcher', memberCode: 'RA-01' }));
  const bytes = new TextEncoder().encode(text);
  await storeResearchFile(gateway, await gateway.load(), {
    kind: 'raw_gaze',
    sha256: sha256HexSync(bytes),
    mimeType: 'text/csv',
    source: 'pupil_recording_export',
    replacesFileId: null,
    referenceImageId: null,
    mapperVariant: null,
    rowCount: 1,
    widthPx: null,
    heightPx: null,
    recordingIds: [recording.id],
    validation: 'unverified',
    processing: 'not_processed',
    read: () => Promise.resolve(bytes),
  });
  return at(memory.files, memory.files.length - 1);
}

async function openAs(role: StudyRole, memory: ResearchFileMemory, options: { study?: typeof STUDY_A; files?: Map<string, ResearchFileMemory>; route?: string } = {}) {
  const study = options.study ?? STUDY_A;
  const auth = new FakeAuthRepository();
  auth.studies = [study];
  auth.memberships = [membershipIn(study, { role, researcherCode: 'RA-01' })];
  const view = renderDatabaseApp({
    auth,
    route: options.route ?? '/files',
    dataset: () => fixture.dataset,
    researchFiles: options.files ?? new Map([[STUDY_A.id, memory]]),
  });
  await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
  await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
  await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
  return view;
}

const list = () => screen.findByRole('region', { name: 'הקבצים' });

describe('the file centre in the demo', () => {
  it('is empty at first, is filled with synthetic files and links files to participants', { timeout: 30_000 }, async () => {
    const { user } = renderApp({ route: '/files', dataset: generateDemoDataset({ referenceDate: '2026-12-18' }) });
    expect(await within(await list()).findByText('אין עדיין קבצים במאגר')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'טעינת קבצים סינתטיים להדגמה' }));
    expect(await screen.findByRole('heading', { name: 'שמירת הקבצים הסתיימה' }, { timeout: 15_000 })).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /^העברה לארכיון: / }).length).toBeGreaterThan(0);
    });
    const summary = screen.getByRole('region', { name: 'סיכום הקבצים' });
    await user.click(within(summary).getByRole('button', { name: /^נתוני מעקב גולמיים/ }));
    expect(within(await list()).getAllByRole('button', { name: /גולמי.*פרטי הקובץ/ })).toHaveLength(8);
    // קובצי וידאו אינם נתמכים: אין ערך, ולא אפס.
    expect(within(summary).getByText('עותקים פרטיים מוצגים בפרטי ההקלטה').closest('div')).toHaveTextContent('אין ערך');
  });
});

describe('the file centre in the database workspace', () => {
  it('stores a raw file, detects the duplicate, versions a changed file and archives', { timeout: 30_000 }, async () => {
    setViewportWidth(800);
    const memory = enabled();
    const view = await openAs('admin', memory);
    const card = await screen.findByRole('region', { name: 'הוספת נתוני מעקב גולמיים' });
    const picker = () => within(card).getByLabelText('בחירת קובצי CSV');
    await view.user.upload(picker(), [asFile(gazeCsv('1')), asFile('x', 'notes.csv')]);
    expect(await within(card).findByText('זוהו קובץ אחד. קבצים אחרים שלא נקראו: 1.')).toBeInTheDocument();
    const save = () => within(card).getByRole('button', { name: /^שמירת הקבצים שסומנו/ });
    expect(save()).toBeDisabled();
    await view.user.click(within(card).getByRole('checkbox', { name: /^מבט גולמי/ }));
    await view.user.click(save());
    await waitFor(() => {
      expect(memory.files).toMatchObject([{ uploadStatus: 'stored', recordingIds: [recording.id] }]);
    });
    expect(await within(card).findByText(/כבר שמור במאגר/)).toBeInTheDocument();

    await view.user.upload(picker(), asFile(gazeCsv('9')));
    await view.user.click(await within(card).findByRole('checkbox', { name: /^מבט גולמי/ }));
    await view.user.click(within(card).getByRole('checkbox', { name: /^גרסה חדשה של הקובץ השמור/ }));
    await view.user.click(save());
    await waitFor(() => {
      expect(memory.files.map((file) => [file.versionNumber, file.uploadStatus])).toEqual([[1, 'stored'], [2, 'stored']]);
    });
    expect(memory.objects.size).toBe(2);

    await view.user.click(await within(await list()).findByRole('button', { name: /^מבט גולמי/ }));
    const drawer = await screen.findByRole('dialog', { name: 'מבט גולמי' });
    expect(within(drawer).getByRole('button', { name: 'הצגת גרסה 1' })).toBeInTheDocument();
    await view.user.click(within(drawer).getByRole('button', { name: 'בדיקת הקובץ במאגר' }));
    expect(await within(drawer).findByText(/ותוכנו תואם את הגיבוב הרשום/)).toBeInTheDocument();
    await view.user.click(within(drawer).getByRole('button', { name: 'העברה לארכיון' }));
    const confirm = await screen.findByRole('dialog', { name: 'העברת הקובץ לארכיון' });
    await view.user.click(within(confirm).getByRole('button', { name: 'העברה לארכיון' }));
    await waitFor(() => {
      expect(at(memory.files, 1).archivedAt).not.toBeNull();
    });
    // הבתים עצמם נשארים.
    expect(memory.objects.size).toBe(2);
  });

  it('reports a damaged file and settles an interrupted upload', async () => {
    const memory = enabled();
    const damaged = await plant(memory, gazeCsv('1'));
    memory.objects.set(damaged.id, new TextEncoder().encode('changed'));
    const interrupted = await plant(memory, gazeCsv('2'));
    memory.objects.delete(interrupted.id);
    memory.files = memory.files.map((file) => (file.id === interrupted.id ? { ...file, uploadStatus: 'reserved', storedAt: null } : file));
    const view = await openAs('researcher', memory);
    const open = async (text: string) => {
      const row = within(await list()).getAllByRole('listitem').find((entry) => entry.textContent.includes(text));
      if (row === undefined) throw new Error('row expected');
      await view.user.click(within(row).getByRole('button'));
      return screen.findByRole('dialog', { name: 'מבט גולמי' });
    };
    await within(await list()).findByText('ההעלאה לא הושלמה');
    let drawer = await open('שמור');
    expect(within(drawer).queryByRole('button', { name: 'העברה לארכיון' })).not.toBeInTheDocument();
    await view.user.click(within(drawer).getByRole('button', { name: 'בדיקת הקובץ במאגר' }));
    expect(await within(drawer).findByRole('alert')).toHaveTextContent('התוכן אינו תואם את הגיבוב הרשום');
    expect(await within(drawer).findByText('שגיאת תוכן או עיבוד')).toBeInTheDocument();
    await view.user.click(within(drawer).getByRole('button', { name: 'סגירה' }));
    drawer = await open('ההעלאה לא הושלמה');
    await view.user.click(within(drawer).getByRole('button', { name: 'יישוב ההעלאה' }));
    expect(await within(drawer).findByText(/הקובץ לא הגיע למאגר/)).toBeInTheDocument();
    expect(memory.files.find((file) => file.id === interrupted.id)?.uploadStatus).toBe('failed');
  });

  it('shows a viewer no tracking files, and says so instead of zero', async () => {
    const memory = enabled();
    await plant(memory, gazeCsv('1'));
    await openAs('viewer', memory);
    expect(await within(await list()).findByText('אין עדיין קבצים במאגר')).toBeInTheDocument();
    expect(screen.getAllByText('אינו מוצג לתפקיד צפייה')).toHaveLength(3);
    expect(screen.queryByRole('region', { name: 'הוספת נתוני מעקב גולמיים' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'ייצואי ההעשרה השמורים' })).not.toBeInTheDocument();
  });

  it('keeps studies apart, and an archived study read only', async () => {
    const memory = enabled();
    await plant(memory, gazeCsv('1'));
    const other = await openAs('admin', memory, { study: STUDY_B, files: new Map([[STUDY_A.id, memory], [STUDY_B.id, enabled()]]) });
    expect(await within(await list()).findByText('אין עדיין קבצים במאגר')).toBeInTheDocument();
    other.unmount();
    const view = await openAs('admin', memory, { study: { ...STUDY_A, isArchived: true } });
    await view.user.click(await within(await list()).findByRole('button', { name: /^מבט גולמי/ }));
    const drawer = await screen.findByRole('dialog', { name: 'מבט גולמי' });
    expect(within(drawer).queryByRole('button', { name: 'העברה לארכיון' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'הוספת נתוני מעקב גולמיים' })).not.toBeInTheDocument();
  });

  it('explains a full storage quota and keeps the file for a retry', async () => {
    const memory = enabled();
    class FullGateway extends InMemoryResearchFileGateway {
      full = true;
      override upload(...args: Parameters<InMemoryResearchFileGateway['upload']>) {
        return this.full ? Promise.reject(new ResearchFileError('quota')) : super.upload(...args);
      }
    }
    let gateway: FullGateway | null = null;
    const auth = new FakeAuthRepository();
    auth.studies = [STUDY_A];
    auth.memberships = [membershipIn(STUDY_A, { role: 'researcher', researcherCode: 'RA-01' })];
    const view = renderDatabaseApp({
      auth,
      route: '/files',
      dataset: () => fixture.dataset,
      researchFiles: new Map([[STUDY_A.id, memory]]),
      researchFileGateway: (own, actor) => (gateway = new FullGateway(own, actor, { storage: 'shared' })),
    });
    await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
    await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
    await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
    const card = await screen.findByRole('region', { name: 'הוספת נתוני מעקב גולמיים' });
    await view.user.upload(within(card).getByLabelText('בחירת קובצי CSV'), asFile(gazeCsv('1')));
    await view.user.click(await within(card).findByRole('checkbox', { name: /^מבט גולמי/ }));
    await view.user.click(within(card).getByRole('button', { name: /^שמירת הקבצים שסומנו/ }));
    const queue = await screen.findByRole('region', { name: 'העלאת קבצים' });
    expect(await within(queue).findByText(/מכסת האחסון או התעבורה של הפרויקט מוצתה/)).toBeInTheDocument();
    const active = gateway as FullGateway | null;
    if (active === null) throw new Error('gateway expected');
    active.full = false;
    await view.user.click(within(queue).getByRole('button', { name: /^ניסיון חוזר/ }));
    await waitFor(() => {
      expect(memory.files.some((file) => file.uploadStatus === 'stored')).toBe(true);
    });
  });

  it('opens from the recording drawer with that recording selected, and shows its availability', async () => {
    setViewportWidth(390);
    const memory = enabled();
    await plant(memory, gazeCsv('1'));
    const view = await openAs('researcher', memory, { route: '/recordings' });
    const openers = await screen.findAllByRole('button', { name: new RegExp(recording.id) });
    await view.user.click(at(openers, 0));
    const drawer = await screen.findByRole('dialog', { name: `הקלטה ${recording.id}` });
    const availability = within(within(drawer).getByRole('list', { name: `זמינות הנתונים של ${recording.id}` }));
    const items = availability.getAllByRole('listitem');
    expect(items).toHaveLength(10);
    await waitFor(() => {
      expect(availability.getByText('נתוני מבט גולמיים').closest('li')).toHaveTextContent('קיים');
    });
    expect(availability.getByText('קיבועים גולמיים').closest('li')).toHaveTextContent('חסר');
    await view.user.click(within(drawer).getByRole('button', { name: 'פתיחה במרכז הקבצים' }));
    await screen.findByRole('heading', { level: 1, name: 'מרכז הקבצים' });
    expect(await screen.findByLabelText('הקלטה')).toHaveValue(recording.id);
    expect(await within(await list()).findByText('מוצגים 1 מתוך 1')).toBeInTheDocument();
    expect(window.location.href).not.toContain(recording.id);
  });
});
