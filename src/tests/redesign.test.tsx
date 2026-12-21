import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { excludeArchived } from '../services/archive';
import {
  ATTENTION_FILTER_PRESETS,
  buildChildWorkflows,
  computeAttentionItems,
  countStageStates,
} from '../services/childWorkflow';
import { generateDemoDataset } from '../services/demoData';
import { buildParticipantTableRows, filterParticipantRows } from '../services/participantTable';
import { at } from './fixtures';
import { renderApp } from './renderApp';

const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });
const rows = buildParticipantTableRows(excludeArchived(dataset));

describe('dashboard – attention list', () => {
  it('lists the open issues and opens the participants table filtered by one of them', async () => {
    const { user } = renderApp({ dataset });
    const panel = await screen.findByRole('region', { name: 'דורש טיפול' });
    const items = computeAttentionItems(rows, dataset.tasks, dataset.asOf);
    expect(items.map((item) => item.key)).toContain('review_pending');
    expect(within(panel).getAllByRole('link')).toHaveLength(items.length);

    const initialUrl = window.location.href;
    await user.click(within(panel).getByRole('link', { name: /הקלטות הממתינות לבקרת איכות/ }));
    expect(screen.getByRole('heading', { level: 1, name: 'נבדקים' })).toBeInTheDocument();
    // הסינון עובר בזיכרון בלבד ואינו מופיע בכתובת העמוד.
    expect(window.location.href).toBe(initialUrl);

    const expected = filterParticipantRows(rows, ATTENTION_FILTER_PRESETS.review_pending);
    const region = await screen.findByRole('region', { name: 'טבלת הנבדקים' });
    expect(within(region).getAllByRole('row').slice(1)).toHaveLength(expected.length);
    expect(screen.getByRole('button', { name: /סינון/ })).toHaveTextContent('2 פעילים');
  });

  it('links the due tasks to the tasks page', async () => {
    const { user } = renderApp({ dataset });
    const panel = await screen.findByRole('region', { name: 'דורש טיפול' });
    await user.click(within(panel).getByRole('link', { name: /משימות שמועד היעד שלהן/ }));
    expect(screen.getByRole('heading', { level: 1, name: 'משימות' })).toBeInTheDocument();
  });
});

describe('dashboard – workflow progress and coverage map', () => {
  it('offers a table view of the progress by stage', async () => {
    const { user } = renderApp({ dataset });
    const card = await screen.findByRole('region', { name: 'התקדמות לפי שלב' });
    await user.click(within(card).getByRole('button', { name: 'טבלה' }));

    const counts = countStageStates(buildChildWorkflows(rows));
    const sessionRow = within(card).getByRole('row', { name: /^מפגש הניסוי/ });
    expect(within(sessionRow).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(
      (['done', 'active', 'todo', 'issue', 'none'] as const).map((state) =>
        String(counts.session[state]),
      ),
    );
  });

  it('shows one column per registered child and never a caregiver', async () => {
    renderApp({ dataset });
    const card = await screen.findByRole('region', { name: 'מפת התקדמות הנבדקים' });
    expect(within(card).getAllByRole('button', { name: /^נבדק .+ – פתיחת פרטים$/ })).toHaveLength(
      rows.length,
    );
  });

  it('opens a participant from the coverage map and returns focus when it closes', async () => {
    const { user } = renderApp({ dataset });
    const { code } = at(rows, 0).child;
    const initialUrl = window.location.href;
    const opener = await screen.findByRole('button', {
      name: new RegExp(`^נבדק ${code}(, פרש/ה)? – פתיחת פרטים$`),
    });
    await user.click(opener);

    const panel = screen.getByRole('dialog', { name: `נבדק ${code}` });
    expect(within(panel).getByRole('tab', { name: 'פרטים כלליים' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    // הנבדק/ת שנבחר/ה אינו/ה מופיע/ה בכתובת העמוד.
    expect(window.location.href).toBe(initialUrl);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(opener).toHaveFocus();
    });
  });
});
