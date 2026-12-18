import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import indexHtml from '../../index.html?raw';
import type { StudyRepository } from '../repositories';
import { generateDemoDataset } from '../services/demoData';
import { computeStudySummary } from '../services/studySummary';
import { renderApp } from './renderApp';
import { setViewportWidth } from './viewport';

const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });

const NAVIGATION_LABELS = ['סקירה כללית', 'נבדקים', 'משימות', 'ייבוא וייצוא', 'הגדרות'];

describe('document shell', () => {
  it('declares Hebrew and right-to-left direction on the html element', () => {
    expect(indexHtml).toMatch(/<html lang="he" dir="rtl">/);
  });
});

describe('application layout', () => {
  it('shows the product name, subtitle, page title and demo-mode indicator in the header', async () => {
    renderApp();
    const header = screen.getByRole('banner');
    expect(within(header).getByText('Reading Lab')).toBeInTheDocument();
    expect(within(header).getByText('מעבדת קריאה משותפת')).toBeInTheDocument();
    expect(within(header).getByRole('heading', { level: 1, name: 'סקירה כללית' })).toBeInTheDocument();
    expect(within(header).getByText('מצב הדגמה')).toBeInTheDocument();
    await screen.findByText('עדיין אין נתונים להצגה');
  });

  it('lists the five sections in the main navigation, in order', async () => {
    renderApp();
    const navigation = screen.getByRole('navigation', { name: 'ניווט ראשי' });
    const links = within(navigation).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual(NAVIGATION_LABELS);
    expect(within(navigation).getByRole('link', { name: 'סקירה כללית' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await screen.findByText('עדיין אין נתונים להצגה');
  });

  it('navigates between pages and updates the page title', async () => {
    const { user } = renderApp({ dataset });
    const navigation = screen.getByRole('navigation', { name: 'ניווט ראשי' });

    await user.click(within(navigation).getByRole('link', { name: 'נבדקים' }));
    expect(screen.getByRole('heading', { level: 1, name: 'נבדקים' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'טבלת הנבדקים' })).toBeInTheDocument();
    expect(document.title).toBe('נבדקים | Reading Lab');

    await user.click(within(navigation).getByRole('link', { name: 'משימות' }));
    expect(screen.getByRole('heading', { level: 1, name: 'משימות' })).toBeInTheDocument();

    await user.click(within(navigation).getByRole('link', { name: 'ייבוא וייצוא' }));
    expect(screen.getByRole('heading', { level: 2, name: 'ייבוא נתונים' })).toBeInTheDocument();

    await user.click(within(navigation).getByRole('link', { name: 'הגדרות' }));
    expect(screen.getByRole('heading', { level: 2, name: 'נתוני הדגמה' })).toBeInTheDocument();
  });

  it('collapses and expands the sidebar on wide screens', async () => {
    const { user } = renderApp();
    const toggle = screen.getByRole('button', { name: 'צמצום סרגל הניווט' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    await user.click(toggle);
    expect(screen.getByRole('button', { name: 'הרחבת סרגל הניווט' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    // גם במצב מצומצם הקישורים נשארים נגישים בשמם.
    expect(screen.getByRole('link', { name: 'נבדקים' })).toBeInTheDocument();
    await screen.findByText('עדיין אין נתונים להצגה');
  });

  it('starts with a collapsed sidebar on tablet-width screens', async () => {
    setViewportWidth(800);
    renderApp();
    expect(screen.getByRole('button', { name: 'הרחבת סרגל הניווט' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'ניווט ראשי' })).toBeInTheDocument();
    await screen.findByText('עדיין אין נתונים להצגה');
  });

  it('replaces the sidebar with a dismissible drawer on narrow screens', async () => {
    setViewportWidth(390);
    const { user } = renderApp();
    expect(screen.queryByRole('navigation', { name: 'ניווט ראשי' })).not.toBeInTheDocument();

    const menuButton = screen.getByRole('button', { name: 'פתיחת תפריט הניווט' });
    await user.click(menuButton);
    const drawer = screen.getByRole('dialog', { name: 'תפריט ניווט' });
    expect(within(drawer).getByRole('button', { name: 'סגירת תפריט הניווט' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(menuButton).toHaveFocus();
    });

    await user.click(menuButton);
    await user.click(
      within(screen.getByRole('dialog')).getByRole('link', { name: 'הגדרות' }),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'הגדרות' })).toBeInTheDocument();
  });

  it('shows a not-found page for unknown routes', () => {
    renderApp({ route: '/no-such-page' });
    expect(screen.getByRole('heading', { level: 1, name: 'העמוד לא נמצא' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'חזרה לסקירה הכללית' })).toBeInTheDocument();
  });
});

describe('dashboard', () => {
  it('shows an empty state with a button to load demonstration data', async () => {
    renderApp();
    expect(await screen.findByText('עדיין אין נתונים להצגה')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'טעינת נתוני הדגמה' })).toBeEnabled();
    expect(screen.queryByText('נבדקים רשומים')).not.toBeInTheDocument();
  });

  it('loads demonstration data and shows the six study metrics', async () => {
    const { user, repository } = renderApp();
    await user.click(await screen.findByRole('button', { name: 'טעינת נתוני הדגמה' }));

    const metrics = await screen.findByRole('region', { name: 'מדדי המחקר' });
    for (const label of [
      'נבדקים רשומים',
      'ילדים משתתפים',
      'מפגשים שהושלמו',
      'הקלטות ממתינות לבקרת איכות',
      'התקדמות המיפוי',
    ]) {
      expect(within(metrics).getByText(label)).toBeInTheDocument();
    }
    expect(within(metrics).getByText('CDI-III')).toBeInTheDocument();
    expect(within(metrics).getAllByRole('term')).toHaveLength(6);

    const loaded = await repository.getDataset();
    expect(loaded?.origin).toBe('synthetic');
    expect(screen.getByText('נתוני הדגמה סינתטיים.')).toBeInTheDocument();
  });

  it('displays values that match the summary of the loaded dataset', async () => {
    renderApp({ dataset });
    const summary = computeStudySummary(dataset);
    const metrics = await screen.findByRole('region', { name: 'מדדי המחקר' });

    const valueOf = (label: string): string | null | undefined =>
      within(metrics).getByText(label).closest('div')?.querySelector('dd')?.textContent;

    expect(valueOf('נבדקים רשומים')).toBe(String(summary.participants.registered));
    expect(valueOf('ילדים משתתפים')).toBe(String(summary.participatingChildren));
    expect(valueOf('מפגשים שהושלמו')).toBe(String(summary.sessions.completed));
    expect(valueOf('הקלטות ממתינות לבקרת איכות')).toBe(String(summary.recordings.pendingReview));
    expect(valueOf('התקדמות המיפוי')).toBe(`${summary.mapping.percent}%`);
    expect(within(metrics).getByRole('progressbar', { name: 'התקדמות המיפוי' })).toHaveAttribute(
      'aria-valuenow',
      String(summary.mapping.percent),
    );
  });

  it('offers a table view of the weekly sessions chart', async () => {
    const { user } = renderApp({ dataset });
    const card = await screen.findByRole('region', { name: 'מפגשים שהושלמו לפי שבוע' });
    await user.click(within(card).getByRole('button', { name: 'טבלה' }));

    const table = within(card).getByRole('table');
    // שורת כותרת, שמונה שבועות ושורת סיכום.
    expect(within(table).getAllByRole('row')).toHaveLength(10);
    expect(within(table).getByRole('rowheader', { name: 'סך הכול' })).toBeInTheDocument();
  });

  it('returns to the empty state after the demonstration data is cleared', async () => {
    const { user, repository } = renderApp({ dataset });
    await user.click(await screen.findByRole('button', { name: 'ניקוי נתוני ההדגמה' }));
    expect(await screen.findByText('עדיין אין נתונים להצגה')).toBeInTheDocument();
    await expect(repository.getDataset()).resolves.toBeNull();
  });

  it('reports a failure to load demonstration data', async () => {
    const repository: StudyRepository = {
      getDataset: () => Promise.resolve(null),
      listParticipants: () => Promise.resolve([]),
      listSessions: () => Promise.resolve([]),
      listRecordings: () => Promise.resolve([]),
      listQuestionnaires: () => Promise.resolve([]),
      listTasks: () => Promise.resolve([]),
      replaceDataset: () => Promise.reject(new Error('unavailable')),
      clear: () => Promise.resolve(),
      subscribe: () => () => undefined,
    };
    const { user } = renderApp({ repository });
    await user.click(await screen.findByRole('button', { name: 'טעינת נתוני הדגמה' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('טעינת נתוני ההדגמה נכשלה');
  });

  it('shows an error message when the data cannot be read', async () => {
    const repository: StudyRepository = {
      getDataset: () => Promise.reject(new Error('unavailable')),
      listParticipants: () => Promise.resolve([]),
      listSessions: () => Promise.resolve([]),
      listRecordings: () => Promise.resolve([]),
      listQuestionnaires: () => Promise.resolve([]),
      listTasks: () => Promise.resolve([]),
      replaceDataset: () => Promise.resolve(),
      clear: () => Promise.resolve(),
      subscribe: () => () => undefined,
    };
    renderApp({ repository });
    expect(await screen.findByRole('alert')).toHaveTextContent('לא ניתן היה לקרוא את הנתונים');
  });
});

describe('participants page', () => {
  it('lists participants by study code, left-to-right, and filters by role', async () => {
    const { user } = renderApp({ route: '/participants', dataset });
    const region = await screen.findByRole('region', { name: 'טבלת הנבדקים' });
    const bodyRows = () => within(region).getAllByRole('row').slice(1);

    expect(bodyRows()).toHaveLength(dataset.participants.length);
    const firstCode = within(region).getByText('RL-C-001');
    expect(firstCode).toHaveAttribute('dir', 'ltr');

    await user.click(screen.getByRole('button', { name: 'ילדים' }));
    expect(bodyRows()).toHaveLength(dataset.participants.length / 2);
    expect(within(region).queryByText('RL-P-001')).not.toBeInTheDocument();
  });

  it('shows the empty state when no data is loaded', async () => {
    renderApp({ route: '/participants' });
    expect(await screen.findByText('עדיין אין נתונים להצגה')).toBeInTheDocument();
  });
});

describe('tasks page', () => {
  it('lists the research team tasks', async () => {
    renderApp({ route: '/tasks', dataset });
    await screen.findByText('RL-T-001');
    const taskItems = screen
      .getAllByRole('listitem')
      .filter((item) => /RL-T-\d{3}/.test(item.textContent));
    expect(taskItems).toHaveLength(dataset.tasks.length);
    expect(screen.getByText('בקרת איכות להקלטות מהשבוע האחרון')).toBeInTheDocument();
  });
});

describe('settings page', () => {
  it('loads and clears demonstration data', async () => {
    const { user } = renderApp({ route: '/settings' });
    expect(await screen.findByText('לא נטענו נתונים.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ניקוי נתוני ההדגמה' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'טעינת נתוני הדגמה' }));
    expect(await screen.findByText(/נטענו 80 נבדקים/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'ניקוי נתוני ההדגמה' }));
    expect(await screen.findByText('לא נטענו נתונים.')).toBeInTheDocument();
  });
});

describe('privacy safeguards', () => {
  it('keeps participant data out of the console, browser storage and the URL', async () => {
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method),
    );
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const initialUrl = window.location.href;

    const { user } = renderApp();
    await user.click(await screen.findByRole('button', { name: 'טעינת נתוני הדגמה' }));
    await screen.findByRole('region', { name: 'מדדי המחקר' });
    await user.click(screen.getByRole('link', { name: 'נבדקים' }));
    await screen.findByRole('region', { name: 'טבלת הנבדקים' });

    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
    expect(setItem).not.toHaveBeenCalled();
    expect(window.location.href).toBe(initialUrl);
  });
});
