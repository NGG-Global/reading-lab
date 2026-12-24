import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixture, openExplorer, openRunFiles, storedStudy } from './eyeTrackingSteps';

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
