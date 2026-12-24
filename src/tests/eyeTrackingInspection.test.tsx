import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixture, openExplorer, openRunFiles, storedStudy } from './eyeTrackingSteps';
import { captureDownloads, downloaded, rowsOf } from './localMeasurementSteps';
import { STUDY_A, type FakeDatabase } from './renderDatabaseApp';

/* צפייה בקיבוע ובתצוגות על הספר, דרך העמוד (שלב 18E.3). */

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network'))));
});

const count = (selector: string) => document.querySelectorAll(selector).length;

describe('inspecting a fixation from the table', () => {
  it('highlights it on the image, explains it and moves along the section', async () => {
    const view = await openExplorer(await storedStudy());
    await openRunFiles(view);
    await view.user.click(screen.getAllByRole('button', { name: 'פתיחת קיבוע 1' })[0] ?? document.body);
    const dialog = await screen.findByRole('dialog', { name: 'קיבוע על תמונת הייחוס' });
    const details = within(dialog).getByLabelText('פרטי הקיבוע');
    expect(details).toHaveTextContent('מקור המדידה');
    expect(within(dialog).getByText('נכלל בקשב לטקסט')).toBeInTheDocument();
    expect(within(dialog).getByText(`1 מתוך ${String(fixture.hebrewRows.length)}`)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'הקודם' })).toBeDisabled();

    // מעבר על כל המקטע: קיבוע בלי מיקום מוסבר, ואינו מסומן על הספר.
    let withoutPosition = 0;
    let excluded = 0;
    for (let index = 1; index < fixture.hebrewRows.length; index += 1) {
      await view.user.click(within(dialog).getByRole('button', { name: 'הבא' }));
      if (within(dialog).queryByText(/אין מיקום על תמונת הייחוס/) !== null) withoutPosition += 1;
      if (within(dialog).queryByText('אינו נכלל בקשב לטקסט') !== null) excluded += 1;
    }
    expect(withoutPosition).toBeGreaterThan(0);
    expect(excluded).toBeGreaterThan(withoutPosition);
    expect(within(dialog).getByRole('button', { name: 'הבא' })).toBeDisabled();
    expect(dialog.textContent).not.toMatch(new RegExp(`${fixture.child.hebrewRef}|section-he|rim_he`));
  }, 30_000);
});

describe('the four views on the book', () => {
  it('switches between map, scanpath, heatmap and regions', async () => {
    const view = await openExplorer(await storedStudy());
    await openRunFiles(view);
    await view.user.click(screen.getByRole('tab', { name: 'אזורים' }));
    const table = await screen.findByRole('region', { name: 'טבלת האזורים' });
    expect(table).toHaveTextContent('1,500');
    const mapped = count('[data-fixation]');
    expect(mapped).toBeGreaterThan(0);
    expect(count('[data-scanpath]')).toBe(0);

    const mode = (name: string) => view.user.click(within(screen.getByRole('group', { name: 'סוג התצוגה' })).getByRole('button', { name }));
    await mode('רצף סריקה');
    expect(count('[data-scanpath]')).toBeGreaterThan(0);
    await mode('מפת חום');
    expect(count('[data-heatmap]')).toBe(1);
    expect(count('[data-fixation]')).toBe(0);
    expect(screen.getByText(/אינה ממצא סטטיסטי/)).toBeInTheDocument();
    await view.user.click(screen.getByRole('radio', { name: 'משקל שווה לכל נבדק/ת' }));
    expect(screen.getByText(/נורמלו לסכום 1/)).toBeInTheDocument();
    await mode('אזורי AOI');
    expect(count('[data-heatmap]')).toBe(0);
    await view.user.click(screen.getByRole('checkbox', { name: 'שמות האזורים' }));
    expect(count('[data-region-label]')).toBeGreaterThan(0);

    await mode('מפת קיבועים');
    await view.user.click(screen.getByRole('checkbox', { name: 'טקסט' }));
    expect(count('[data-fixation]')).toBeLessThan(mapped);
    expect(fetch).not.toHaveBeenCalled();
  }, 30_000);
});

describe('quality and export', () => {
  it('keeps the character order of a recording key inside the Hebrew filters', async () => {
    const view = await openExplorer(await storedStudy());
    await openRunFiles(view);
    await view.user.click(screen.getByRole('button', { name: 'סינון' }));
    const label = screen.getByRole('checkbox', { name: '007-S1-HE-1' }).closest('label');
    expect(label?.querySelector('bdi')).toHaveTextContent('007-S1-HE-1');
  }, 30_000);

  it('opens the records behind an indicator', async () => {
    const view = await openExplorer(await storedStudy());
    await openRunFiles(view);
    await view.user.click(screen.getByRole('tab', { name: 'בקרת איכות' }));
    expect(screen.getByRole('region', { name: 'טבלת איכות ההקלטות' })).toHaveTextContent('007-S1-HE-1');
    await view.user.click(screen.getByRole('button', { name: /^בלי מיפוי/ }));
    const rows = within(await screen.findByRole('region', { name: 'טבלת הקיבועים' })).getAllByRole('row').slice(1);
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toHaveTextContent('אינה נכללת');
  }, 30_000);

  const openExport = async (options: Parameters<typeof openExplorer>[1]) => {
    captureDownloads();
    const databases = new Map<string, FakeDatabase>();
    const view = await openExplorer(await storedStudy(), { ...options, databases });
    await openRunFiles(view);
    await view.user.click(screen.getByRole('tab', { name: 'ייצוא נתונים' }));
    const records = async () => (await view.databaseOf(STUDY_A.id).store.getDataset())?.analysisExports ?? [];
    return { view, records };
  };

  it('records an approved export before downloading it, for an administrator with the switch on', async () => {
    const { view, records } = await openExport({ role: 'admin', exportsEnabled: true });
    const button = screen.getByRole('button', { name: 'רישום הייצוא והורדה' });
    expect(button).toBeDisabled();
    await view.user.click(screen.getByRole('checkbox', { name: /נועד לניתוח המחקר/ }));
    await view.user.click(button);
    expect(await screen.findByText('הייצוא נרשם והקבצים הורדו:')).toBeInTheDocument();
    const [record] = await records();
    expect(record?.files.map((file) => file.name)).toEqual([
      'Fixations.csv', 'AOI_Metrics.csv', 'Recording_Quality.csv', 'Measurement_Provenance.csv', 'Fixation_Data_Dictionary.csv', 'Analysis_Manifest.json',
    ]);
    const rows = await rowsOf('Fixations.csv');
    expect(rows.every((row) => row.analysis_participant_id === 'P_007' && row.export_scope === 'approved')).toBe(true);
    expect(rows.filter((row) => row.included_in_pa === '1').reduce((sum, row) => sum + Number(row.duration_ms), 0)).toBe(20_000);

    // שינוי של התוכן מבטל את האישור, ושמות הקבצים החקרניים שונים.
    await view.user.click(screen.getByRole('radio', { name: /תצפיות מסוננות/ }));
    expect(screen.getByRole('button', { name: 'רישום הייצוא והורדה' })).toBeDisabled();
    expect(screen.getByRole('region', { name: 'תצוגה מקדימה של Exploratory_Fixations.csv' })).toBeInTheDocument();
  }, 30_000);

  it('downloads nothing when the server refuses the record', async () => {
    const { view, records } = await openExport({ role: 'admin', exportsEnabled: true });
    view.databaseOf(STUDY_A.id).analysisExportsEnabled = false;
    await view.user.click(screen.getByRole('checkbox', { name: /נועד לניתוח המחקר/ }));
    await view.user.click(screen.getByRole('button', { name: 'רישום הייצוא והורדה' }));
    expect(await screen.findByText(/ולכן דבר לא הורד/)).toBeInTheDocument();
    expect(await records()).toEqual([]);
    await expect(downloaded('Fixations.csv')).rejects.toThrow();
  }, 30_000);

  it.each([{ role: 'researcher', exportsEnabled: true }, { role: 'admin', exportsEnabled: false }] as const)(
    'offers no export to $role with the switch $exportsEnabled',
    async (options) => {
      await openExport(options);
      expect(screen.getByText(/מותר למנהלי מחקר בלבד/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'רישום הייצוא והורדה' })).not.toBeInTheDocument();
    },
    30_000,
  );
});
