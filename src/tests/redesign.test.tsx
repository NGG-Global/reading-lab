import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { generateDemoDataset } from '../services/demoData';
import { buildDyadOverviews, computeAttentionItems } from '../services/dyadOverview';
import { renderApp } from './renderApp';

const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });

describe('dashboard – attention and coverage', () => {
  it('lists the open issues and opens the participants page filtered by one of them', async () => {
    const { user } = renderApp({ dataset });
    const panel = await screen.findByRole('region', { name: 'דורש טיפול' });
    const items = computeAttentionItems(buildDyadOverviews(dataset), dataset.tasks, dataset.asOf);
    expect(within(panel).getAllByRole('link')).toHaveLength(items.length);

    await user.click(within(panel).getByRole('link', { name: /הקלטות הממתינות לבקרת איכות/ }));
    expect(screen.getByRole('heading', { level: 1, name: 'נבדקים' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'הסרת המסנן: הקלטות הממתינות לבקרת איכות' }),
    ).toBeInTheDocument();

    const region = screen.getByRole('region', { name: 'טבלת הנבדקים' });
    const flagged = buildDyadOverviews(dataset).filter((dyad) =>
      dyad.attention.includes('quality_pending'),
    );
    // שני בני הצמד מוצגים לכל צמד מסומן.
    expect(within(region).getAllByRole('row').slice(1)).toHaveLength(flagged.length * 2);
  });

  it('opens a dyad from the coverage map and returns focus when it closes', async () => {
    const { user } = renderApp({ dataset });
    const opener = await screen.findByRole('button', { name: /^צמד RL-D-001,/ });
    await user.click(opener);

    const drawer = screen.getByRole('dialog', { name: 'פרטי צמד RL-D-001' });
    expect(within(drawer).getByText('RL-C-001')).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'סגירת חלונית הפרטים' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(opener).toHaveFocus();
    });
  });
});

describe('participants page – search and details', () => {
  it('searches by study code and reports the number of matches', async () => {
    const { user } = renderApp({ route: '/participants', dataset });
    const region = await screen.findByRole('region', { name: 'טבלת הנבדקים' });

    await user.type(screen.getByRole('searchbox', { name: 'חיפוש נבדקים' }), 'rl-d-012');
    expect(within(region).getAllByRole('row').slice(1)).toHaveLength(2);
    expect(screen.getByText(/מוצגים 2 מתוך 80 נבדקים/)).toBeInTheDocument();

    await user.type(screen.getByRole('searchbox', { name: 'חיפוש נבדקים' }), '9');
    expect(screen.getByText('לא נמצאו נבדקים')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'ניקוי המסננים' }));
    expect(within(region).getAllByRole('row').slice(1)).toHaveLength(dataset.participants.length);
  });

  it('sorts by a column and exposes the sort order to assistive technology', async () => {
    const { user } = renderApp({ route: '/participants', dataset });
    await screen.findByRole('region', { name: 'טבלת הנבדקים' });
    await user.click(screen.getByRole('button', { name: 'גיל (חודשים)' }));
    expect(screen.getByRole('columnheader', { name: /גיל/ })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    await user.click(screen.getByRole('button', { name: 'גיל (חודשים)' }));
    expect(screen.getByRole('columnheader', { name: /גיל/ })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
  });

  it('hides a column from the column menu', async () => {
    const { user } = renderApp({ route: '/participants', dataset });
    await screen.findByRole('region', { name: 'טבלת הנבדקים' });
    expect(screen.getByRole('columnheader', { name: 'תפקיד' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /עמודות/ }));
    await user.click(screen.getByRole('checkbox', { name: 'תפקיד' }));
    expect(screen.queryByRole('columnheader', { name: 'תפקיד' })).not.toBeInTheDocument();
  });

  it('opens the dyad details without changing the URL', async () => {
    const { user } = renderApp({ route: '/participants', dataset });
    await screen.findByRole('region', { name: 'טבלת הנבדקים' });
    const initialUrl = window.location.href;
    await user.click(screen.getByRole('button', { name: 'פרטי הצמד של RL-C-002' }));
    const drawer = screen.getByRole('dialog', { name: 'פרטי צמד RL-D-002' });
    expect(within(drawer).getByRole('heading', { name: 'מפגשים והקלטות' })).toBeInTheDocument();
    expect(window.location.href).toBe(initialUrl);
  });
});
