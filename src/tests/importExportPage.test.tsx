import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildBackupExport } from '../services/backup';
import { generateDemoDataset } from '../services/demoData';
import { TEMPLATE_HEADERS } from '../services/importFields';
import { listChildren } from '../services/participants';
import {
  AS_OF,
  at,
  caregiver,
  child,
  conditionsFor,
  datasetOf,
  session,
  unobservedConditionsFor,
} from './fixtures';
import { renderApp } from './renderApp';

type User = ReturnType<typeof renderApp>['user'];

/** כל הנתונים בקבצים שלהלן בדויים. */
const SENSITIVE_VALUES = ['דנה ישראלי', '050-0000000', 'הערה חופשית על המשפחה', 'רונית'];

const SHEET_WITH_EXTRA_COLUMNS = [
  'מספר סידורי,שם הילד,מספר נבדק,טלפון,גיל (בחודשים) ביום הניסוי,מין,ספר ראשון (שם הספר + שפה),ספר שני (שם הספר + שפה),מילאו שאלון?,הערות,שם החוקרת',
  '1,דנה ישראלי,007,050-0000000,33.5,בת,החיבוק הכי שווה (עברית),לא משנה מה (אנגלית),כן,הערה חופשית על המשפחה,רונית',
  '2,דנה ישראלי,003a,050-0000000,31,בן,לא משנה מה (עברית),-,לא,הערה חופשית על המשפחה,רונית',
  '3,דנה ישראלי,003b,050-0000000,,בת,,,,הערה חופשית על המשפחה,רונית',
  '4,דנה ישראלי,,050-0000000,30,בת,,,כן,הערה חופשית על המשפחה,רונית',
  '5,דנה ישראלי,007,050-0000000,34,בת,,,כן,הערה חופשית על המשפחה,רונית',
].join('\r\n');

function csvFile(text: string, name = 'participants.csv'): File {
  return new File([`\uFEFF${text}`], name, { type: 'text/csv' });
}

function sheet(...lines: string[]): string {
  return [TEMPLATE_HEADERS.join(','), ...lines].join('\r\n');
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
  // jsdom אינו מממש כתובות Blob והורדות; הקובץ נלכד כאן במקום להישמר.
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

async function openPage(options: Parameters<typeof renderApp>[0] = {}) {
  const view = renderApp({ route: '/import-export', ...options });
  await screen.findByRole('heading', { level: 2, name: 'ייבוא מקובץ CSV' });
  return view;
}

async function chooseCsv(user: User, text: string) {
  await user.upload(screen.getByLabelText('קובץ CSV לייבוא'), csvFile(text));
  await screen.findByRole('heading', { level: 3, name: 'שלב 2 מתוך 4: התאמת עמודות' });
}

async function goToReview(user: User) {
  await user.click(screen.getByRole('button', { name: 'המשך לבדיקת תקינות' }));
  await screen.findByRole('heading', { level: 3, name: 'שלב 3 מתוך 4: בדיקת תקינות' });
}

async function goToConfirm(user: User) {
  await user.click(screen.getByRole('button', { name: 'המשך לאישור' }));
  await screen.findByRole('heading', { level: 3, name: 'שלב 4 מתוך 4: אישור וייבוא' });
}

function countOf(label: string): string | null | undefined {
  return screen.getByText(label, { selector: 'dt' }).parentElement?.querySelector('dd')
    ?.textContent;
}

function expectNoSensitiveText() {
  for (const value of SENSITIVE_VALUES) {
    expect(document.body.textContent).not.toContain(value);
  }
  expect(document.body.textContent).not.toContain('שם הילד');
}

describe('import wizard', () => {
  it('walks through the four steps and imports only after explicit confirmation', async () => {
    const { user, repository } = await openPage();
    expect(
      screen.getByRole('heading', { level: 3, name: 'שלב 1 מתוך 4: בחירת קובץ' }),
    ).toBeInTheDocument();

    await chooseCsv(user, SHEET_WITH_EXTRA_COLUMNS);
    // שבע העמודות המוכרות הותאמו אוטומטית, וארבע האחרות אינן נקראות.
    expect(screen.getByLabelText(/מספר נבדק/)).toHaveValue('2');
    expect(screen.getByLabelText('מילאו שאלון?')).toHaveValue('8');
    expect(screen.getByText('עמודות שלא ייקראו (4):').parentElement).toHaveTextContent(
      'B, D, J, K',
    );
    expectNoSensitiveText();

    await goToReview(user);
    expect(countOf('רשומות תקינות')).toBe('4');
    expect(countOf('נבדקים חדשים')).toBe('3');
    expect(countOf('נבדקים קיימים')).toBe('0');
    expect(countOf('רשומות כפולות')).toBe('1');
    expect(countOf('חסר שדה חובה')).toBe('1');
    expect(countOf('דורשות בדיקה')).toBe('1');

    const preview = screen.getByRole('region', { name: 'תצוגה מקדימה של רשומות הקובץ' });
    const rows = within(preview).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(5);
    expect(at(rows, 0)).toHaveTextContent('007');
    expect(at(rows, 0)).toHaveTextContent('החיבוק הכי שווה (עברית)');
    expect(at(rows, 0)).toHaveTextContent('תקין – ייובא');
    expect(at(rows, 1)).toHaveTextContent('003a');
    expect(at(rows, 1)).toHaveTextContent('סומן במקף');
    expect(at(rows, 1)).toHaveTextContent('דורש בדיקה');
    expect(at(rows, 2)).toHaveTextContent('נבדק בלבד – ללא נתוני ניסוי');
    expect(at(rows, 3)).toHaveTextContent('חסר מספר נבדק');
    expect(at(rows, 4)).toHaveTextContent('כפול בקובץ – לא ייובא');
    expectNoSensitiveText();

    await goToConfirm(user);
    expect(screen.getByText('3 נבדקים חדשים ייווצרו.')).toBeInTheDocument();
    // עד לאישור דבר לא נשמר.
    expect(await repository.getDataset()).toBeNull();
    expect(screen.queryByText('שינויים זמניים.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'אישור וייבוא של 3 נבדקים' }));
    expect(await screen.findByText('הייבוא הושלם.')).toBeInTheDocument();

    const dataset = await repository.getDataset();
    expect(dataset?.origin).toBe('imported');
    expect(listChildren(dataset?.participants ?? []).map((c) => c.code)).toEqual([
      '007',
      '003a',
      '003b',
    ]);
    // שורה ללא נתוני ניסוי יוצרת את הנבדק/ת בלבד: אין מפגש מתוכנן.
    expect(dataset?.sessions.map((s) => [s.status, s.participation, s.experimentDate])).toEqual([
      ['completed', 'unknown', null],
      ['completed', 'unknown', null],
    ]);
    expect(dataset?.recordings).toEqual([]);
    for (const value of SENSITIVE_VALUES) {
      expect(JSON.stringify(dataset)).not.toContain(value);
    }
    expect(screen.getByText('שינויים זמניים.')).toBeInTheDocument();
    expectNoSensitiveText();
  });

  it('shows the imported participants with a local-data notice', async () => {
    const { user } = await openPage();
    await chooseCsv(user, sheet('1,007,33.5,בת,החיבוק הכי שווה (עברית),לא משנה מה (אנגלית),כן'));
    await goToReview(user);
    await goToConfirm(user);
    await user.click(screen.getByRole('button', { name: 'אישור וייבוא של נבדק אחד' }));
    await user.click(await screen.findByRole('link', { name: 'מעבר לעמוד הנבדקים' }));

    const table = await screen.findByRole('region', { name: 'טבלת הנבדקים' });
    expect(within(table).getByRole('button', { name: 'פתיחת פרטי הנבדק 007' })).toBeInTheDocument();
    expect(screen.getByText('נתונים מקובץ מקומי.')).toBeInTheDocument();
    expect(screen.queryByText('נתוני הדגמה סינתטיים.')).not.toBeInTheDocument();
    expect(screen.getByText('מצב הדגמה')).toBeInTheDocument();
  });

  it('leaves the dataset untouched when the import is cancelled', async () => {
    const demo = generateDemoDataset({ referenceDate: AS_OF });
    const { user, repository } = await openPage({ dataset: demo });

    await chooseCsv(user, sheet('1,901,33.5,בת,,,כן', '2,902,34,בן,,,לא'));
    await goToReview(user);
    await goToConfirm(user);
    await user.click(screen.getByRole('button', { name: 'ביטול הייבוא' }));

    expect(screen.getByText('הייבוא בוטל. הנתונים לא השתנו.')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: 'שלב 1 מתוך 4: בחירת קובץ' }),
    ).toBeInTheDocument();
    expect(await repository.getDataset()).toEqual(demo);
    expect(screen.queryByText('שינויים זמניים.')).not.toBeInTheDocument();
  });

  it('does not change existing participants and offers nothing to import for a repeated file', async () => {
    const existing = datasetOf({
      participants: [child('RL-C-001', { code: '007', sex: 'male' }), caregiver('RL-P-001')],
      sessions: [session('RL-S-0001', 'RL-C-001')],
      conditions: conditionsFor('RL-S-0001', 'A'),
    });
    const { user, repository } = await openPage({ dataset: existing });

    await chooseCsv(user, sheet('1,007,40,בת,לא משנה מה (אנגלית),,כן', '2,7,40,בת,,,'));
    await goToReview(user);
    expect(countOf('נבדקים קיימים')).toBe('1');
    expect(countOf('נבדקים חדשים')).toBe('0');
    expect(screen.getByText('נבדק קיים – לא ישתנה')).toBeInTheDocument();
    expect(screen.getByText('קוד לא חד-משמעי – לא ייובא')).toBeInTheDocument();

    await goToConfirm(user);
    expect(screen.getByText('אין רשומות חדשות לייבוא.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'אין מה לייבא' })).toBeDisabled();
    expect(await repository.getDataset()).toEqual(existing);
  });

  it('completes missing information of existing participants and keeps stored values by default', async () => {
    const existing = datasetOf({
      participants: [
        child('RL-C-001', { code: '007', sex: 'unknown' }),
        caregiver('RL-P-001'),
        child('RL-C-002', { code: '008', sex: 'male' }),
        caregiver('RL-P-002'),
      ],
      sessions: [session('RL-S-0001', 'RL-C-001', { ageMonths: null })],
      conditions: unobservedConditionsFor('RL-S-0001', 'unknown'),
    });
    const { user, repository } = await openPage({ dataset: existing });
    await chooseCsv(
      user,
      sheet('1,007,33.5,בת,החיבוק הכי שווה (עברית),,כן', '2,008,,בת,,,', '3,0300,30,בן,,,'),
    );
    await goToReview(user);
    expect(screen.getByRole('radio', { name: /יצירת נבדקים חדשים/ })).toBeChecked();
    expect(screen.getAllByText('נבדק קיים – לא ישתנה')).toHaveLength(2);

    await user.click(screen.getByRole('radio', { name: /השלמת מידע חסר לנבדקים קיימים/ }));
    expect(countOf('שדות להשלמה')).toBe('4');
    expect(countOf('התנגשויות')).toBe('1');
    expect(screen.getByText('נבדק חדש – לא ייווצר')).toBeInTheDocument();
    const fields = screen.getByRole('region', { name: 'שדות להשלמה ולהחלטה' });
    const conflictRow = at(within(fields).getAllByRole('row'), 1);
    expect(conflictRow).toHaveTextContent('008');
    expect(conflictRow).toHaveTextContent('הערך השמור יישאר');
    const replace = within(conflictRow).getByRole('checkbox', {
      name: 'החלפה בערך מהקובץ – מין של נבדק 008',
    });
    expect(replace).not.toBeChecked();

    // ללא בחירה מפורשת הערך השמור נשאר.
    await goToConfirm(user);
    expect(screen.getByText('יעודכן נבדק קיים אחד.')).toBeInTheDocument();
    expect(screen.getByText('התנגשויות שבהן יישמר הערך הקיים: 1')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'ערכים קיימים שיוחלפו' })).not.toBeInTheDocument();
    expect(
      screen.getByText('נבדקים חדשים – לא ייווצרו באופן הייבוא שנבחר: 1'),
    ).toBeInTheDocument();

    // החלפה נבחרת במפורש, ומפורטת שוב באישור.
    await user.click(screen.getByRole('button', { name: 'חזרה' }));
    await user.click(
      screen.getByRole('checkbox', { name: 'החלפה בערך מהקובץ – מין של נבדק 008' }),
    );
    expect(screen.getByText('יוחלף בערך מהקובץ')).toBeInTheDocument();
    await goToConfirm(user);
    expect(screen.getByText('2 נבדקים קיימים יעודכנו.')).toBeInTheDocument();
    const replaced = screen.getByRole('list', { name: 'ערכים קיימים שיוחלפו' });
    expect(replaced).toHaveTextContent('008');
    expect(replaced).toHaveTextContent('ערך שמור: בן; ערך חדש מהקובץ: בת');
    // עד לאישור דבר לא נשמר.
    expect(await repository.getDataset()).toEqual(existing);

    await user.click(
      screen.getByRole('button', { name: 'אישור והשלמת מידע ל-2 נבדקים קיימים' }),
    );
    const done = (await screen.findByText('הייבוא הושלם.')).closest('[role="status"]');
    expect(done).toHaveTextContent('הושלם מידע ל-2 נבדקים קיימים');
    expect(done).not.toHaveTextContent('נוספו');
    const dataset = await repository.getDataset();
    expect(listChildren(dataset?.participants ?? []).map((c) => [c.code, c.sex])).toEqual([
      ['007', 'female'],
      ['008', 'female'],
    ]);
    expect(dataset?.sessions.map((s) => s.ageMonths)).toEqual([33.5]);
    expect(dataset?.conditions.find((c) => c.type === 'hebrew')?.storyId).toBe('best_hug');
    expect(dataset?.questionnaires.map((q) => [q.childId, q.status])).toEqual([
      ['RL-C-001', 'completed'],
    ]);

    await user.click(screen.getByRole('button', { name: 'ביטול הייבוא' }));
    expect(await screen.findByText('הייבוא בוטל. הנתונים חזרו למצבם הקודם.')).toBeInTheDocument();
    expect(await repository.getDataset()).toEqual(existing);
  });

  it('creates new participants and completes existing ones in one save', async () => {
    const existing = datasetOf({
      participants: [child('RL-C-001', { code: '007', sex: 'male' }), caregiver('RL-P-001')],
    });
    const { user, repository } = await openPage({ dataset: existing });
    await chooseCsv(user, sheet('1,007,,בת,,,כן', '2,0300,30,בן,,,'));
    await goToReview(user);
    await user.click(screen.getByRole('radio', { name: /יצירה והשלמה/ }));
    expect(screen.getAllByText('נבדק קיים – השלמת מידע חסר')).toHaveLength(1);
    await goToConfirm(user);
    expect(screen.getByText('ייווצר נבדק חדש אחד.')).toBeInTheDocument();
    expect(screen.getByText('יעודכן נבדק קיים אחד.')).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', {
        name: 'אישור: נבדק חדש אחד והשלמת מידע לנבדק קיים אחד',
      }),
    );
    await screen.findByText('הייבוא הושלם.');
    const dataset = await repository.getDataset();
    // המין השמור נשאר (התנגשות ללא בחירה), והשאלון החסר נוצר.
    expect(listChildren(dataset?.participants ?? []).map((c) => [c.code, c.sex])).toEqual([
      ['007', 'male'],
      ['0300', 'male'],
    ]);
    expect(dataset?.questionnaires.map((q) => q.childId)).toEqual(['RL-C-001']);
  });

  it('saves no completion when a record changed after it was read', async () => {
    const existing = datasetOf({
      participants: [child('RL-C-001', { code: '007', sex: 'unknown' }), caregiver('RL-P-001')],
    });
    const { user, repository } = await openPage({ dataset: existing });
    await chooseCsv(user, sheet('1,007,,בת,,,'));
    await goToReview(user);
    await user.click(screen.getByRole('radio', { name: /השלמת מידע חסר לנבדקים קיימים/ }));
    await goToConfirm(user);

    // הרשומה השתנתה ברגע האישור: הגרסה השמורה אינה הגרסה שהוצגה.
    const snapshot = await repository.getSnapshot();
    if (!snapshot) throw new Error('No snapshot');
    const changed = { ...snapshot, versions: { ...snapshot.versions, 'RL-C-001': 99 } };
    const spy = vi.spyOn(repository, 'getSnapshot').mockResolvedValue(changed);
    await user.click(screen.getByRole('button', { name: 'אישור והשלמת מידע לנבדק קיים אחד' }));

    expect(await screen.findByText(/ולכן דבר לא נשמר/)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: 'שלב 3 מתוך 4: בדיקת תקינות' }),
    ).toBeInTheDocument();
    spy.mockRestore();
    expect(await repository.getDataset()).toEqual(existing);
  });

  it('lets the user leave out rows marked for review', async () => {
    const { user, repository } = await openPage();
    await chooseCsv(user, sheet('1,007,33,בת,,,כן', '2,008,שלושים,בן,,,'));
    await goToReview(user);
    await goToConfirm(user);

    expect(screen.getByText('2 נבדקים חדשים ייווצרו.')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: /לייבא גם רשומות שסומנו לבדיקה \(1\)/ }));
    expect(screen.getByText('ייווצר נבדק חדש אחד.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'אישור וייבוא של נבדק אחד' }));
    await screen.findByText('הייבוא הושלם.');
    const dataset = await repository.getDataset();
    expect(listChildren(dataset?.participants ?? []).map((c) => c.code)).toEqual(['007']);
  });

  it('requires the participant code column and supports manual mapping', async () => {
    const { user, repository } = await openPage();
    await chooseCsv(user, ['קוד,מין', '007,בת', '008,בן'].join('\n'));

    expect(screen.getByText('שדה חובה. יש לבחור את העמודה שמכילה אותו.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'המשך לבדיקת תקינות' })).toBeDisabled();
    // כותרת שאינה מזוהה אינה מוצגת; העמודה מזוהה באות שלה בלבד.
    const codeSelect = screen.getByLabelText(/מספר נבדק/);
    expect(
      within(codeSelect).getByRole('option', { name: 'עמודה A (כותרת לא מזוהה)' }),
    ).toBeInTheDocument();
    expect(within(codeSelect).getByRole('option', { name: 'עמודה B – מין' })).toBeInTheDocument();

    await user.selectOptions(codeSelect, 'עמודה B – מין');
    expect(screen.getAllByText('העמודה נבחרה ליותר משדה אחד.')).toHaveLength(2);
    await user.selectOptions(codeSelect, 'עמודה A (כותרת לא מזוהה)');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await goToReview(user);
    await goToConfirm(user);
    await user.click(screen.getByRole('button', { name: 'אישור וייבוא של 2 נבדקים' }));
    await screen.findByText('הייבוא הושלם.');
    const dataset = await repository.getDataset();
    expect(listChildren(dataset?.participants ?? []).map((c) => [c.code, c.sex])).toEqual([
      ['007', 'female'],
      ['008', 'male'],
    ]);
  });

  it('accepts a file dropped on the drop area', async () => {
    await openPage();
    // האירוע מבעבע מהטקסט אל אזור הגרירה שמכיל אותו.
    const dropArea = screen.getByText('אפשר לגרור לכאן קובץ CSV, או לבחור קובץ מהמכשיר');
    const file = csvFile(sheet('1,007,33,בת,,,כן'));
    fireEvent.drop(dropArea, { dataTransfer: { files: [file] } });

    expect(
      await screen.findByRole('heading', { level: 3, name: 'שלב 2 מתוך 4: התאמת עמודות' }),
    ).toBeInTheDocument();
  });

  it('rejects files it cannot read safely, in Hebrew', async () => {
    const { repository } = await openPage();
    const input = screen.getByLabelText('קובץ CSV לייבוא');
    const choose = (file: File) => {
      fireEvent.change(input, { target: { files: [file] } });
    };

    choose(new File(['{}'], 'data.xlsx', { type: 'application/vnd.ms-excel' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('הקובץ אינו קובץ CSV');

    // בתים בקידוד Windows-1255 אינם UTF-8 תקין.
    choose(new File([new Uint8Array([0xee, 0xf1, 0xf4, 0xf8, 0x0a, 0x31])], 'legacy.csv'));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('הקובץ אינו מקודד ב-UTF-8');
    });

    choose(new File([''], 'empty.csv'));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('הקובץ ריק.');
    });

    choose(new File([TEMPLATE_HEADERS.join(',')], 'headers.csv'));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('ללא שורות נתונים');
    });

    choose(new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'large.csv'));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('הקובץ גדול מדי');
    });
    expect(await repository.getDataset()).toBeNull();
  });

  it('can undo the import right after it was applied', async () => {
    const demo = generateDemoDataset({ referenceDate: AS_OF });
    const { user, repository } = await openPage({ dataset: demo });
    await chooseCsv(user, sheet('1,901,33.5,בת,,,כן'));
    await goToReview(user);
    await goToConfirm(user);
    await user.click(screen.getByRole('button', { name: 'אישור וייבוא של נבדק אחד' }));
    await screen.findByText('הייבוא הושלם.');
    expect((await repository.getDataset())?.origin).toBe('imported');

    await user.click(screen.getByRole('button', { name: 'ביטול הייבוא' }));
    expect(await screen.findByText('הייבוא בוטל. הנתונים חזרו למצבם הקודם.')).toBeInTheDocument();
    expect(await repository.getDataset()).toEqual(demo);
    expect(screen.queryByText('שינויים זמניים.')).not.toBeInTheDocument();
  });

  it('downloads a synthetic template that matches the expected Hebrew columns', async () => {
    const { user } = await openPage();
    await user.click(screen.getByRole('button', { name: 'הורדת תבנית CSV לדוגמה' }));

    const download = at(downloads, 0);
    expect(download.filename).toBe('reading-lab-import-template.csv');
    expect(download.blob.type).toBe('text/csv;charset=utf-8');
    const bytes = new Uint8Array(await download.blob.arrayBuffer());
    // סימן BOM של UTF-8, כדי ש-Excel יציג את העברית כראוי.
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes).split('\r\n')[0]).toBe(TEMPLATE_HEADERS.join(','));
  });
});

describe('export and backup', () => {
  const demo = generateDemoDataset({ referenceDate: AS_OF });

  it('disables export and backup download when there is no data', async () => {
    await openPage();
    expect(screen.getByRole('button', { name: 'הורדת הקובץ סיכום נבדקים' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'הורדת גיבוי מלא' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'שחזור מקובץ גיבוי' })).toBeEnabled();
  });

  it('downloads the four CSV files with a byte order mark', async () => {
    const { user } = await openPage({ dataset: demo });
    for (const name of ['סיכום נבדקים', 'ניסויים', 'הקלטות', 'שאלוני CDI-III']) {
      await user.click(screen.getByRole('button', { name: `הורדת הקובץ ${name}` }));
    }

    expect(downloads.map((download) => download.filename)).toEqual([
      expect.stringMatching(/^reading-lab-participants-\d{4}-\d{2}-\d{2}\.csv$/),
      expect.stringMatching(/^reading-lab-sessions-\d{4}-\d{2}-\d{2}\.csv$/),
      expect.stringMatching(/^reading-lab-recordings-\d{4}-\d{2}-\d{2}\.csv$/),
      expect.stringMatching(/^reading-lab-questionnaires-\d{4}-\d{2}-\d{2}\.csv$/),
    ]);
    for (const download of downloads) {
      const bytes = new Uint8Array(await download.blob.arrayBuffer());
      expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    }
    const participants = new TextDecoder().decode(await at(downloads, 0).blob.arrayBuffer());
    expect(participants.trimEnd().split('\r\n')).toHaveLength(
      listChildren(demo.participants).length + 1,
    );
  });

  it('marks changes as backed up after a full backup, and restores the backup exactly', async () => {
    const first = await openPage();
    await chooseCsv(first.user, SHEET_WITH_EXTRA_COLUMNS);
    await goToReview(first.user);
    await goToConfirm(first.user);
    await first.user.click(screen.getByRole('button', { name: 'אישור וייבוא של 3 נבדקים' }));
    await screen.findByText('הייבוא הושלם.');
    expect(screen.getByText('שינויים זמניים.')).toBeInTheDocument();

    await first.user.click(screen.getByRole('button', { name: 'הורדת גיבוי מלא' }));
    expect(screen.queryByText('שינויים זמניים.')).not.toBeInTheDocument();
    expect(screen.getByText('הגיבוי עדכני.')).toBeInTheDocument();

    const download = at(downloads, 0);
    expect(download.filename).toMatch(/^reading-lab-backup-\d{4}-\d{2}-\d{2}\.json$/);
    const text = new TextDecoder().decode(await download.blob.arrayBuffer());
    const backup = JSON.parse(text) as { schemaVersion: number; format: string };
    expect(backup).toMatchObject({ format: 'reading-lab-backup', schemaVersion: 10 });
    for (const value of SENSITIVE_VALUES) {
      expect(text).not.toContain(value);
    }
    const exported = await first.repository.getDataset();
    first.unmount();

    // שחזור בהפעלה חדשה, ללא נתונים.
    const second = await openPage();
    await second.user.upload(
      screen.getByLabelText('קובץ גיבוי לשחזור'),
      new File([text], download.filename, { type: 'application/json' }),
    );
    const dialog = await screen.findByRole('dialog', { name: 'שחזור מקובץ גיבוי' });
    expect(dialog).toHaveTextContent(
      'תכולת הקובץ – ילדים: 3, רשומות ניסוי: 2, הפניות להקלטות: 0, שאלונים: 1.',
    );
    // עד לאישור דבר לא נטען.
    expect(await second.repository.getDataset()).toBeNull();

    await second.user.click(within(dialog).getByRole('button', { name: 'החלפת הנתונים ושחזור' }));
    expect(await screen.findByText('הגיבוי שוחזר.')).toBeInTheDocument();
    expect(await second.repository.getDataset()).toEqual(exported);
    // המערך המשוחזר זהה לקובץ שבידי המשתמש.
    expect(screen.queryByText('שינויים זמניים.')).not.toBeInTheDocument();
  });

  it('asks before replacing existing data and keeps it when the restore is cancelled', async () => {
    const { user, repository } = await openPage({ dataset: demo });
    const small = datasetOf({ participants: [child('RL-C-001', { code: '007' })] });
    const file = buildBackupExport(small, new Date('2026-12-18T10:00:00Z'));
    await user.upload(
      screen.getByLabelText('קובץ גיבוי לשחזור'),
      new File([file.content], file.filename, { type: 'application/json' }),
    );

    const dialog = await screen.findByRole('dialog', { name: 'שחזור מקובץ גיבוי' });
    expect(dialog).toHaveTextContent('השחזור יחליף את כל הנתונים הנוכחיים.');
    await user.click(within(dialog).getByRole('button', { name: 'ביטול' }));
    expect(await repository.getDataset()).toEqual(demo);

    await user.upload(
      screen.getByLabelText('קובץ גיבוי לשחזור'),
      new File([file.content], file.filename, { type: 'application/json' }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'החלפת הנתונים ושחזור',
      }),
    );
    await screen.findByText('הגיבוי שוחזר.');
    expect(await repository.getDataset()).toEqual(small);
  });

  it('rejects invalid backup files without loading anything or echoing their content', async () => {
    const { user, repository } = await openPage({ dataset: demo });
    const input = screen.getByLabelText('קובץ גיבוי לשחזור');
    const upload = (content: string) =>
      user.upload(input, new File([content], 'backup.json', { type: 'application/json' }));

    await upload('not json at all');
    expect(await screen.findByRole('alert')).toHaveTextContent('הקובץ אינו קובץ JSON תקין.');

    await upload(JSON.stringify({ format: 'something-else', schemaVersion: 1 }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('אינו קובץ גיבוי של מעבדת הקריאה');
    });

    const valid = JSON.parse(
      buildBackupExport(
        datasetOf({ participants: [child('RL-C-001')] }),
        new Date('2026-12-18T10:00:00Z'),
      ).content,
    ) as { schemaVersion: number; dataset: { participants: Record<string, unknown>[] } };

    await upload(JSON.stringify({ ...valid, schemaVersion: 99 }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('גרסת קובץ הגיבוי אינה נתמכת');
    });

    Object.assign(at(valid.dataset.participants, 0), { name: 'דנה ישראלי' });
    await upload(JSON.stringify(valid));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('הקובץ נדחה במלואו ודבר לא נטען');
    });
    expect(screen.getByRole('alert')).toHaveTextContent('dataset.participants.0');
    expect(document.body.textContent).not.toContain('דנה ישראלי');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await repository.getDataset()).toEqual(demo);
  });
});

describe('temporary state', () => {
  function leavePage(): boolean {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }

  async function importOne(user: User) {
    await chooseCsv(user, sheet('1,901,33.5,בת,,,כן'));
    await goToReview(user);
    await goToConfirm(user);
    await user.click(screen.getByRole('button', { name: 'אישור וייבוא של נבדק אחד' }));
    await screen.findByText('הייבוא הושלם.');
  }

  it('warns before leaving only while there are changes that were not exported', async () => {
    const demo = generateDemoDataset({ referenceDate: AS_OF });
    const { user } = await openPage({ dataset: demo });
    expect(leavePage()).toBe(false);

    await importOne(user);
    expect(leavePage()).toBe(true);
    expect(screen.getByText('שינויים זמניים.').parentElement).toHaveTextContent(
      'כדי לשמור אותם יש להוריד גיבוי מלא בעמוד ייבוא וייצוא',
    );

    // ייצוא CSV אינו גיבוי מלא, ולכן האזהרה נשארת.
    await user.click(screen.getByRole('button', { name: 'הורדת הקובץ סיכום נבדקים' }));
    expect(leavePage()).toBe(true);

    await user.click(screen.getByRole('button', { name: 'הורדת גיבוי מלא' }));
    expect(leavePage()).toBe(false);
  });

  it('asks for confirmation before clearing data with changes that were not exported', async () => {
    const { user, repository } = await openPage();
    await importOne(user);
    await user.click(
      within(screen.getByRole('navigation', { name: 'ניווט ראשי' })).getByRole('link', {
        name: 'סקירה כללית',
      }),
    );

    await user.click(await screen.findByRole('button', { name: 'ניקוי הנתונים' }));
    const dialog = await screen.findByRole('dialog', { name: 'ניקוי הנתונים' });
    await user.click(within(dialog).getByRole('button', { name: 'ביטול' }));
    expect(await repository.getDataset()).not.toBeNull();

    await user.click(screen.getByRole('button', { name: 'ניקוי הנתונים' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'ניקוי ללא גיבוי' }),
    );
    await waitFor(async () => {
      expect(await repository.getDataset()).toBeNull();
    });
    expect(screen.queryByText('שינויים זמניים.')).not.toBeInTheDocument();
    expect(leavePage()).toBe(false);
  });

  it('keeps everything in memory: no network, no storage, no console output, no data in the URL', async () => {
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method),
    );
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const xhrSpy = vi.spyOn(XMLHttpRequest.prototype, 'open');
    const storageSpy = vi.spyOn(Storage.prototype, 'setItem');
    const initialHref = window.location.href;

    const { user, repository } = await openPage();
    await chooseCsv(user, SHEET_WITH_EXTRA_COLUMNS);
    await goToReview(user);
    await goToConfirm(user);
    await user.click(screen.getByRole('button', { name: 'אישור וייבוא של 3 נבדקים' }));
    await screen.findByText('הייבוא הושלם.');
    await user.click(screen.getByRole('button', { name: 'הורדת הקובץ ניסויים' }));
    await user.click(screen.getByRole('button', { name: 'הורדת גיבוי מלא' }));
    const text = new TextDecoder().decode(await at(downloads, 1).blob.arrayBuffer());
    await user.upload(
      screen.getByLabelText('קובץ גיבוי לשחזור'),
      new File([text], 'backup.json', { type: 'application/json' }),
    );
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'החלפת הנתונים ושחזור',
      }),
    );
    await screen.findByText('הגיבוי שוחזר.');
    expect((await repository.getDataset())?.participants).toHaveLength(6);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(xhrSpy).not.toHaveBeenCalled();
    expect(storageSpy).not.toHaveBeenCalled();
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
    expect(window.location.href).toBe(initialHref);
    expect(document.cookie).toBe('');
  });

  it('has a file input only on the import and export page', async () => {
    const { user } = await openPage({ dataset: generateDemoDataset({ referenceDate: AS_OF }) });
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(2);
    expect(document.querySelector('input[type="file"][accept*="video"]')).toBeNull();

    await user.click(
      within(screen.getByRole('navigation', { name: 'ניווט ראשי' })).getByRole('link', {
        name: 'נבדקים',
      }),
    );
    await screen.findByRole('region', { name: 'טבלת הנבדקים' });
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });
});
