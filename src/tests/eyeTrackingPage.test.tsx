import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResearchFileMemory } from '../repositories';
import { fixture, openExplorer, openRunFiles, storedStudy } from './eyeTrackingSteps';

/* העמוד "נתוני מבט" (שלב 18E), על ריצה סינתטית שקבציה במאגר בזיכרון. */

const table = () => screen.getByRole('region', { name: 'טבלת הקיבועים' });
const dataRows = () => within(table()).getAllByRole('row').slice(1);
const count = () => screen.getByText(/תצפיות/, { selector: '[role="status"]' });
const LONGEST = Math.max(...[...fixture.hebrewRows, ...fixture.englishRows].map((row) => Number(row.durationMs))).toLocaleString('he-IL');
const TOTAL = fixture.hebrewRows.length + fixture.englishRows.length;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('network'))));
});

describe('the eye tracking explorer', () => {
  it('loads nothing by itself, then opens the files of the chosen run and reconciles them', async () => {
    const study = await storedStudy();
    const view = await openExplorer(study);
    expect(await screen.findByText('לא נפתחו נתונים')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'טבלת הקיבועים' })).not.toBeInTheDocument();
    await view.user.selectOptions(screen.getByLabelText('ריצת ניתוח'), 'LOCAL-1 · AOI מקומי מאושר');
    expect(await screen.findByText('חלק מהקבצים אינם פתוחים')).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'פתיחת קובצי הריצה (2)' }));
    expect(await screen.findByText('התצפיות תואמות את הסכומים המאושרים')).toBeInTheDocument();
    expect(count()).toHaveTextContent(`${String(TOTAL)} תצפיות`);
    expect(dataRows()).toHaveLength(TOTAL);
    expect(table()).toHaveTextContent('P_007');
    // מזהי Pupil Cloud, שמות וקבצים אינם מוצגים, והכתובת אינה מכילה נתונים.
    expect(document.body.textContent).not.toMatch(new RegExp(`${fixture.child.hebrewRef}|section-he|rim_he`));
    expect(window.location.href).not.toMatch(/007|LOCAL/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('filters, searches, sorts, chooses columns and clears', async () => {
    const view = await openExplorer(await storedStudy());
    await openRunFiles(view);
    await view.user.click(screen.getByRole('button', { name: 'סינון' }));
    await view.user.click(screen.getByRole('checkbox', { name: 'טקסט' }));
    await view.user.click(screen.getByRole('checkbox', { name: 'עברית' }));
    await waitFor(() => { expect(count()).toHaveTextContent(`2 תצפיות מתוך ${String(TOTAL)}`); });
    for (const row of dataRows()) expect(row).toHaveTextContent('נכללת');
    await view.user.type(screen.getByLabelText('משך מינימלי (ms)'), '700');
    await waitFor(() => { expect(count()).toHaveTextContent('1 תצפיות מתוך'); });
    await view.user.click(screen.getByRole('button', { name: 'ניקוי הסינון' }));
    await waitFor(() => { expect(dataRows()).toHaveLength(TOTAL); });
    expect(screen.getByLabelText('משך מינימלי (ms)')).toHaveValue('');

    await view.user.click(within(table()).getByRole('button', { name: 'משך (ms)' }));
    await view.user.click(within(table()).getByRole('button', { name: 'משך (ms)' }));
    await waitFor(() => { expect(dataRows()[0]).toHaveTextContent(LONGEST); });
    await view.user.type(screen.getByLabelText('חיפוש'), '007-S1-EN');
    await waitFor(() => { expect(dataRows()).toHaveLength(fixture.englishRows.length); });

    await view.user.click(screen.getByRole('button', { name: 'עמודות' }));
    await view.user.click(screen.getByRole('checkbox', { name: 'אזור AOI' }));
    expect(within(table()).getByRole('columnheader', { name: 'אזור AOI' })).toBeInTheDocument();
    expect(table()).toHaveTextContent('R1');
  });

  it('reads the start of the recordings on request and shows raw samples apart from the book', async () => {
    const view = await openExplorer(await storedStudy());
    await openRunFiles(view);
    await view.user.click(screen.getByRole('button', { name: 'קריאת זמני ההתחלה (הקלטה אחת)' }));
    expect(await screen.findByText('זמני ההתחלה של ההקלטות נקראו.')).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'עמודות' }));
    await view.user.click(screen.getByRole('checkbox', { name: 'מתחילת ההקלטה (ms)' }));
    await waitFor(() => { expect(dataRows()[0]).toHaveTextContent('200'); });

    await view.user.click(screen.getByRole('tab', { name: 'נתוני מבט' }));
    const select = screen.getByLabelText('הקלטה וסוג הנתונים');
    await view.user.selectOptions(select, within(select).getByRole('option', { name: /^007-S1-HE-1/ }));
    await view.user.click(screen.getByRole('button', { name: 'פתיחה' }));
    const raw = await screen.findByRole('region', { name: 'טבלת הנתונים הגולמיים' });
    expect(raw).toHaveTextContent('812.25');
    expect(raw).toHaveTextContent('X במצלמה (px)');
    await view.user.click(screen.getByRole('button', { name: 'סגירה והסרה מהזיכרון' }));
    expect(screen.queryByRole('region', { name: 'טבלת הנתונים הגולמיים' })).not.toBeInTheDocument();
  });

  it('removes the data from memory only, and forgets it on sign-out', async () => {
    const study = await storedStudy();
    const view = await openExplorer(study);
    await openRunFiles(view);
    await view.user.click(screen.getByRole('button', { name: 'הסרת הנתונים מהזיכרון' }));
    await view.user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'הסרה' }));
    expect(await screen.findByText('לא נפתחו נתונים')).toBeInTheDocument();
    expect(study.memory.files.every((file) => file.archivedAt === null)).toBe(true);
    await openRunFiles(view);
    await view.user.click(screen.getByRole('button', { name: /יציאה/ }));
    await screen.findByLabelText('דוא״ל');
    expect(screen.queryByText('P_007')).not.toBeInTheDocument();
  });

  it('shows a viewer that the files are not available, not that they are missing', async () => {
    await openExplorer(await storedStudy(), { role: 'viewer' });
    expect(await screen.findByText(/אינם זמינים לתפקיד צופה, ולכן/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /פתיחת/ })).not.toBeInTheDocument();
  });

  it('says so when no export is stored', async () => {
    const study = await storedStudy();
    await openExplorer({ dataset: study.dataset, memory: new ResearchFileMemory({ stimuli: true, enrichments: true, eye_tracking: true }) });
    expect(await screen.findByText(/אין במאגר ייצואים שמורים/)).toBeInTheDocument();
  });
});
