import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Recording, StudyDataset } from '../models';
import { child, conditionsFor, datasetOf, recording, session, verifiedAs } from './fixtures';
import { renderApp } from './renderApp';
import {
  FakeAuthRepository,
  membershipIn,
  renderDatabaseApp,
  STUDY_A,
  TEST_EMAIL,
  TEST_PASSWORD,
} from './renderDatabaseApp';

/*
 * עמוד ההקלטות, מעל נתונים בדויים: לילד 007A שלוש הקלטות שסווגו ואומתו ותנאי אנגלית ללא
 * הקלטה; לילד 012 הפניה לקובץ חסר והקלטה שממתינה לסיווג.
 */
function recordingsDataset(): StudyDataset {
  const conditions007 = conditionsFor('S-1', 'A');
  const conditions012 = conditionsFor('S-2', 'B').map((condition) =>
    condition.type === 'hebrew' ? condition : { ...condition, participation: 'none' as const },
  );
  const verified = (id: string) => {
    const condition = [...conditions007, ...conditions012].find((entry) => entry.id === id);
    if (!condition) throw new Error(`fixture has no ${id}`);
    return verifiedAs(condition);
  };
  return datasetOf({
    participants: [child('RL-C-001', { code: '007A' }), child('RL-C-002', { code: '012' })],
    sessions: [
      session('S-1', 'RL-C-001', { experimentDate: '2026-12-01' }),
      session('S-2', 'RL-C-002', { experimentDate: '2026-12-05' }),
    ],
    conditions: [...conditions007, ...conditions012],
    recordings: [
      recording('R-1', 'S-1', null, { ...verified('S-1:hebrew'), durationSeconds: 95 }),
      recording('R-2', 'S-1', null, {
        ...verified('S-1:hebrew'),
        durationSeconds: 410,
        mapping: 'in_progress',
      }),
      recording('R-3', 'S-1', null, {
        ...verified('S-1:fictional_script'),
        durationSeconds: 300,
        pupilCloudId: 'demo-cloud-x',
        qualityReview: 'approved',
      }),
      recording('R-4', 'S-2', null, {
        ...verified('S-2:hebrew'),
        availability: 'missing',
        durationSeconds: null,
      }),
      recording('R-5', 'S-2', null, { durationSeconds: 120 }),
    ],
  });
}

async function openPage(dataset = recordingsDataset()) {
  const view = renderApp({ route: '/recordings', dataset });
  await screen.findByRole('region', { name: 'טבלת ההקלטות' });
  return view;
}

function countStatus(): HTMLElement {
  const status = screen.getAllByRole('status').find((element) => element.textContent.startsWith('מוצגות'));
  if (!status) throw new Error('The row count is missing');
  return status;
}

function tableRowKeys(): string[] {
  const table = screen.getByRole('region', { name: 'טבלת ההקלטות' });
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.textContent);
}

async function openRecording(view: { user: ReturnType<typeof renderApp>['user'] }, id: string, code: string) {
  await view.user.click(screen.getByRole('button', { name: `פתיחת ההקלטה ${id} של הנבדק ${code}` }));
  return screen.findByRole('dialog', { name: `הקלטה ${id}` });
}

async function storedRecording(
  repository: { getDataset: () => Promise<StudyDataset | null> },
  id: string,
): Promise<Recording | undefined> {
  return (await repository.getDataset())?.recordings.find((entry) => entry.id === id);
}

interface Download {
  filename: string;
  blob: Blob;
}
const downloads: Download[] = [];
let pendingBlob: Blob | null = null;

beforeEach(() => {
  downloads.length = 0;
  pendingBlob = null;
  URL.createObjectURL = vi.fn((blob: Blob) => {
    pendingBlob = blob;
    return 'blob:reading-lab-test';
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    if (pendingBlob) downloads.push({ filename: this.download, blob: pendingBlob });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('recordings page (demo)', () => {
  it('summarises recordings, counting missing expected recordings separately', async () => {
    await openPage();
    const summary = screen.getByRole('region', { name: 'סיכום ההקלטות' });
    const value = (label: string) =>
      within(summary).getByRole('button', { name: new RegExp(label) }).closest('div')?.querySelector('dd')
        ?.textContent;
    expect(value('סך ההקלטות')).toBe('5');
    expect(value('הקלטות זמינות')).toBe('4');
    expect(value('ממתינות לבקרת איכות')).toBe('3');
    expect(value('הקלטות מאושרות')).toBe('1');
    expect(value('הקלטות צפויות חסרות')).toBe('2');
    expect(value('ממתינות למיפוי')).toBe('1');
    expect(value('ממתינות לסיווג')).toBe('1');
    expect(countStatus()).toHaveTextContent('מוצגות 5 מתוך 5 הקלטות');
  });

  it('filters the recordings awaiting book classification, which remain valid research records', async () => {
    const view = await openPage();
    await view.user.click(
      within(screen.getByRole('region', { name: 'סיכום ההקלטות' })).getByRole('button', {
        name: /ממתינות לסיווג/,
      }),
    );
    expect(countStatus()).toHaveTextContent('מוצגות 1 מתוך 5 הקלטות');
    const [row] = tableRowKeys();
    expect(row).toContain('R-5');
    expect(row).toContain('ממתינה לסיווג');
    // הקלטה שטרם סווגה אינה מסומנת כפסולה: זמינות ובקרת איכות כרגיל.
    expect(row).toContain('זמינה');
    expect(row).not.toMatch(/פסולה|לא תקינה/);
  });

  it('shows the recording start time in Israel time, and the date only when it differs from the session', async () => {
    const dataset = recordingsDataset();
    dataset.recordings = dataset.recordings.map((entry) =>
      entry.id === 'R-1'
        ? { ...entry, recordedAt: '2026-12-01T08:15:30.123456789Z' }
        : entry.id === 'R-2'
          ? { ...entry, recordedAt: '2026-12-01T22:30:00Z' }
          : entry,
    );
    await openPage(dataset);
    const rows = tableRowKeys();
    expect(rows.find((row) => row.includes('R-1'))).toContain('10:15:30');
    // 22:30 UTC הוא 00:30 ביום שלמחרת בשעון ישראל.
    expect(rows.find((row) => row.includes('R-2'))).toMatch(/00:30:00.*02\.12\.2026/);
    expect(screen.getByRole('button', { name: /שעת התחלה/ })).toBeInTheDocument();
  });

  it('classifies a recording by the edition seen, keeping its review data, and reopens it', async () => {
    const view = await openPage();
    const before = await storedRecording(view.repository, 'R-5');
    const panel = await openRecording(view, 'R-5', '012');
    expect(within(panel).getAllByText('ממתינה לסיווג').length).toBeGreaterThan(0);
    await view.user.click(within(panel).getByRole('radio', { name: /סווגה ואומתה/ }));
    // הספר בכתב המומצא וארבע מהדורות הקטלוג: שני ספרים בשתי שפות הדפסה.
    const editions = within(within(panel).getByRole('group', { name: 'הספר שנראה בקטע' })).getAllByRole('radio');
    expect(editions.map((option) => option.closest('label')?.textContent)).toEqual([
      'הספר בכתב המומצא',
      'לא משנה מה · מודפס בעברית',
      'לא משנה מה · מודפס באנגלית',
      'החיבוק הכי שווה · מודפס בעברית',
      'החיבוק הכי שווה · מודפס באנגלית',
    ]);
    await view.user.click(within(panel).getByRole('radio', { name: 'לא משנה מה · מודפס באנגלית' }));
    // תנאי אחד בדיוק תועד במפגש עם ספר ושפה אלה, ולכן השיוך מוצג ואינו נבחר בנפרד.
    expect(within(panel).getByText(/הקטע ישויך לתנאי שתועד במפגש/)).toBeInTheDocument();
    expect(within(panel).queryByLabelText('התנאי שאליו שייך הקטע')).not.toBeInTheDocument();
    await view.user.click(within(panel).getByRole('button', { name: 'שמירת הסיווג' }));
    expect(await within(panel).findByText('הסיווג נשמר.')).toBeInTheDocument();
    expect(await storedRecording(view.repository, 'R-5')).toEqual({
      ...before,
      classificationStatus: 'verified',
      conditionId: 'S-2:english',
      observedStoryId: 'no_matter_what',
      observedPrintedLanguage: 'english',
    });

    await view.user.click(within(panel).getByRole('radio', { name: /^ממתינה לסיווג/ }));
    expect(within(panel).getByText(/יבוטל בשמירה/)).toBeInTheDocument();
    await view.user.click(within(panel).getByRole('button', { name: 'שמירת הסיווג' }));
    await waitFor(async () => {
      expect(await storedRecording(view.repository, 'R-5')).toEqual(before);
    });
  });

  it('shows missing expected recordings only on request, never as recordings', async () => {
    const view = await openPage();
    expect(screen.queryByText('הקלטה צפויה חסרה')).not.toBeInTheDocument();

    await view.user.click(
      within(screen.getByRole('region', { name: 'סיכום ההקלטות' })).getByRole('button', {
        name: /הקלטות צפויות חסרות/,
      }),
    );
    expect(screen.getAllByText('הקלטה צפויה חסרה')).toHaveLength(2);
    expect(countStatus()).toHaveTextContent('מוצגות 0 מתוך 5 הקלטות, ו־2 מתוך 2 הקלטות צפויות חסרות');
    // לשורה חסרה אין כפתור פתיחה: אין קובץ ואין הפניה להצגה.
    expect(screen.queryByRole('button', { name: /פתיחת ההקלטה/ })).not.toBeInTheDocument();
  });

  it('searches, filters by duration in minutes and clears the filters', async () => {
    const view = await openPage();
    await view.user.type(
      screen.getByLabelText('חיפוש לפי קוד נבדק, מזהה הקלטה או מזהה Pupil Cloud'),
      'demo-cloud',
    );
    expect(countStatus()).toHaveTextContent('מוצגות 1 מתוך 5 הקלטות');

    await view.user.click(screen.getByRole('button', { name: 'ניקוי כל הסינונים' }));
    await view.user.click(screen.getByRole('button', { name: 'סינון' }));
    await view.user.type(screen.getByLabelText('מ־'), '2');
    // 2 דקות ומעלה: 120, 300 ו-410 שניות. משך לא ידוע אינו נכלל.
    expect(countStatus()).toHaveTextContent('מוצגות 3 מתוך 5 הקלטות');
    await view.user.click(
      within(screen.getByRole('group', { name: 'מיפוי' })).getByRole('checkbox', { name: 'בתהליך' }),
    );
    expect(countStatus()).toHaveTextContent('מוצגות 1 מתוך 5 הקלטות');

    await view.user.click(screen.getByRole('button', { name: 'ניקוי כל הסינונים' }));
    expect(countStatus()).toHaveTextContent('מוצגות 5 מתוך 5 הקלטות');
    expect(screen.getByLabelText('מ־')).toHaveValue('');
  });

  it('groups the table by participant and by condition', async () => {
    const view = await openPage();
    await view.user.click(screen.getByRole('button', { name: 'לפי נבדק' }));
    const groupHeadings = () =>
      [...document.querySelectorAll('th[scope="rowgroup"]')].map((cell) => cell.textContent);
    expect(groupHeadings()).toEqual(['נבדק 007A3 הקלטות', 'נבדק 0122 הקלטות']);

    await view.user.click(screen.getByRole('button', { name: 'לפי תנאי' }));
    expect(groupHeadings()).toEqual([
      'ספר בכתב מומצא1 הקלטות',
      'ספר בעברית3 הקלטות',
      'טרם שויכו לתנאי1 הקלטות',
    ]);
    expect(tableRowKeys().at(-1)).toContain('012');
  });

  it('opens a recording in a side panel with its nine sections, without eye-tracking measures or video', async () => {
    const view = await openPage();
    const panel = await openRecording(view, 'R-3', '007A');
    expect(within(panel).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual([
      'פרטי ההקלטה',
      'וידאו הסצנה',
      'זמינות הנתונים',
      'נתוני מחקר',
      'שיוך לנבדק',
      'סיווג לתנאי ניסוי',
      'בקרת איכות',
      'עיבוד נתונים',
      'היסטוריית שינויים',
    ]);
    // בהדגמה אין עותקי וידאו, וקובץ מקומי נפתח בתור הסיווג בלבד: ללא נגן או כפתור.
    expect(within(panel).getByText(/לצפות גם בקובץ וידאו מהמכשיר, בלשונית "ממתינות לסיווג"/)).toBeInTheDocument();
    expect(panel.querySelector('video, iframe')).toBeNull();
    // הקלטות ההדגמה בדויות ואינן קיימות ב-Pupil Cloud.
    expect(within(panel).queryByRole('link', { name: /Pupil Cloud/ })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /וידאו|צפייה|הורדה/ })).not.toBeInTheDocument();
    expect(within(panel).getByText('demo-cloud-x')).toBeInTheDocument();
    expect(within(panel).getByText('המערכת אינה מחשבת ואינה מציגה מדדי מבט', { exact: false })).toBeInTheDocument();
    expect(await within(panel).findByText('לא נרשמו שינויים בהקלטה זו בהפעלה הנוכחית.')).toBeInTheDocument();
  });

  it('saves the quality review and flags, keeps the recording in the study, and records the change', async () => {
    const view = await openPage();
    const panel = await openRecording(view, 'R-1', '007A');
    await view.user.selectOptions(within(panel).getByLabelText('סטטוס בקרת האיכות'), 'requires_review');
    await view.user.click(within(panel).getByRole('checkbox', { name: 'המשקפיים הוסרו' }));
    await view.user.click(within(panel).getByRole('checkbox', { name: 'נדרשת בדיקה ידנית' }));
    await view.user.click(within(panel).getByRole('button', { name: 'שמירת בקרת האיכות' }));

    expect(await within(panel).findByText('בקרת האיכות נשמרה.')).toBeInTheDocument();
    const saved = await storedRecording(view.repository, 'R-1');
    expect(saved).toMatchObject({
      qualityReview: 'requires_review',
      qualityFlags: ['glasses_removed', 'manual_review_required'],
      // הדגלים אינם משנים שדות אחרים ואינם מוציאים את ההקלטה מהמחקר.
      availability: 'available',
      mapping: 'not_started',
    });
    expect(
      await within(panel).findByText('שדות שעודכנו: בקרת איכות, דגלי איכות'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'פתיחת ההקלטה R-1 של הנבדק 007A' })).toBeInTheDocument();
  });

  it('warns before closing the panel with unsaved quality changes', async () => {
    const view = await openPage();
    const panel = await openRecording(view, 'R-2', '007A');
    await view.user.click(within(panel).getByRole('checkbox', { name: 'הקלטה קצרה' }));
    await view.user.click(within(panel).getByRole('button', { name: 'סגירה' }));
    expect(await screen.findByRole('dialog', { name: 'יש שינויים שלא נשמרו' })).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'המשך עריכה' }));
    expect(within(panel).getByRole('checkbox', { name: 'הקלטה קצרה' })).toBeChecked();
    expect((await storedRecording(view.repository, 'R-2'))?.qualityFlags).toEqual([]);
  });

  it('exports the rows shown, as CSV, in demo mode', async () => {
    const view = await openPage();
    await view.user.click(screen.getByRole('button', { name: 'לפי נבדק' }));
    await view.user.click(screen.getByRole('button', { name: /הכול/ }));
    await view.user.click(screen.getByRole('button', { name: 'ייצוא השורות המוצגות ל-CSV' }));
    expect(downloads).toHaveLength(1);
    expect(downloads[0]?.filename).toMatch(/^reading-lab-recordings-view-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = await downloads[0]?.blob.text();
    expect(text?.split('\r\n').filter((line) => line.startsWith('הקלטה צפויה חסרה'))).toHaveLength(2);
  });

  it('shows an empty state when the study has no recordings', async () => {
    renderApp({ route: '/recordings', dataset: datasetOf({ participants: [child('RL-C-001')] }) });
    expect(await screen.findByText('לא נמצאו הקלטות מתאימות')).toBeInTheDocument();
  });
});

describe('recordings page (database)', () => {
  async function openAs(role: 'viewer' | 'researcher' | 'admin', dataset = recordingsDataset) {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role })];
    const view = renderDatabaseApp({ auth, route: '/recordings', dataset });
    await view.user.type(await screen.findByLabelText('דוא״ל'), TEST_EMAIL);
    await view.user.type(screen.getByLabelText('סיסמה'), TEST_PASSWORD);
    await view.user.click(screen.getByRole('button', { name: 'כניסה' }));
    await screen.findByRole('region', { name: 'טבלת ההקלטות' });
    return view;
  }

  it('links to Pupil Cloud with the details to find the recording by, and nothing in the address', async () => {
    const dataset = () => {
      const base = recordingsDataset();
      return {
        ...base,
        recordings: base.recordings.map((entry) =>
          entry.id === 'R-3' ? { ...entry, recordedAt: '2026-12-01T08:15:30Z' } : entry,
        ),
      };
    };
    const view = await openAs('viewer', dataset);
    const panel = await openRecording(view, 'R-3', '007A');
    const link = within(panel).getByRole('link', { name: /צפייה ב-Pupil Cloud/ });
    expect(link).toHaveAttribute('href', 'https://cloud.pupil-labs.com/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(panel).getByText(/לאיתור ההקלטה/).textContent).toMatch(/007A.*10:15:30.*שעון ישראל.*5:00/);
  });

  it('offers no Pupil Cloud link for a recording that is not linked to it', async () => {
    const view = await openAs('researcher');
    const panel = await openRecording(view, 'R-1', '007A');
    expect(within(panel).queryByRole('link', { name: /Pupil Cloud/ })).not.toBeInTheDocument();
  });

  it('is read-only for a viewer: no editing, no export, and no audit log', async () => {
    const view = await openAs('viewer');
    expect(screen.queryByRole('button', { name: 'ייצוא השורות המוצגות ל-CSV' })).not.toBeInTheDocument();
    expect(screen.getByText('ייצוא נתונים ממסד הנתונים המשותף אינו זמין בשלב זה.')).toBeInTheDocument();

    const panel = await openRecording(view, 'R-1', '007A');
    expect(within(panel).queryByRole('button', { name: 'שמירת בקרת האיכות' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'שמירת הסיווג' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(panel).queryByRole('checkbox')).not.toBeInTheDocument();
    expect(
      await within(panel).findByText(
        'השינויים נרשמים ביומן הביקורת של מסד הנתונים, ורק מנהלי מחקר רשאים לצפות בו.',
      ),
    ).toBeInTheDocument();
    expect(within(panel).getByText(/הגרסה הנוכחית של הרשומה/)).toBeInTheDocument();
  });

  it('lets a researcher classify a recording as a versioned update', async () => {
    const view = await openAs('researcher');
    const panel = await openRecording(view, 'R-5', '012');
    await view.user.click(within(panel).getByRole('radio', { name: /סווגה ואומתה/ }));
    await view.user.click(within(panel).getByRole('radio', { name: 'לא משנה מה · מודפס באנגלית' }));
    await view.user.click(within(panel).getByRole('button', { name: 'שמירת הסיווג' }));
    expect(await within(panel).findByText('הסיווג נשמר.')).toBeInTheDocument();
    const [repository] = view.repositories;
    expect(repository?.savedBatches).toEqual([
      [
        expect.objectContaining({
          kind: 'update',
          entity: 'recording',
          expectedVersion: expect.any(Number) as number,
          record: expect.objectContaining({
            id: 'R-5',
            conditionId: 'S-2:english',
            classificationStatus: 'verified',
          }) as Recording,
        }),
      ],
    ]);
  });

  it('lets a researcher save the quality review as a versioned update', async () => {
    const view = await openAs('researcher');
    const panel = await openRecording(view, 'R-1', '007A');
    await view.user.selectOptions(within(panel).getByLabelText('סטטוס בקרת האיכות'), 'approved');
    await view.user.click(within(panel).getByRole('button', { name: 'שמירת בקרת האיכות' }));
    expect(await within(panel).findByText('בקרת האיכות נשמרה.')).toBeInTheDocument();

    const [repository] = view.repositories;
    expect(repository?.savedBatches).toEqual([
      [
        expect.objectContaining({
          kind: 'update',
          entity: 'recording',
          expectedVersion: expect.any(Number) as number,
          record: expect.objectContaining({ id: 'R-1', qualityReview: 'approved' }) as Recording,
        }),
      ],
    ]);
    // חוקר/ת אינו/ה רשאי/ת לקרוא את יומן הביקורת.
    expect(within(panel).getByText(/רק מנהלי מחקר רשאים לצפות בו/)).toBeInTheDocument();
  });

  it('shows an administrator the change history from the audit log', async () => {
    const view = await openAs('admin');
    const panel = await openRecording(view, 'R-1', '007A');
    await view.user.click(within(panel).getByRole('checkbox', { name: 'הקריאה לא הושלמה' }));
    await view.user.click(within(panel).getByRole('button', { name: 'שמירת בקרת האיכות' }));
    await within(panel).findByText('בקרת האיכות נשמרה.');
    await waitFor(() => {
      expect(within(panel).getByText('שדות שעודכנו: דגלי איכות')).toBeInTheDocument();
    });
    expect(within(panel).getByText(/מתוך יומן הביקורת של מסד הנתונים/)).toBeInTheDocument();
  });
});
