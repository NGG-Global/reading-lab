import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { App } from '../App';
import type { StudyDataset } from '../models';
import { InMemoryStudyRepository, type StudyRepository } from '../repositories';

interface RenderAppOptions {
  route?: string;
  dataset?: StudyDataset | null;
  repository?: StudyRepository;
}

/** מרנדר את האפליקציה המלאה מעל מאגר נתונים בזיכרון, בנתיב ההתחלתי שנבחר. */
export function renderApp({ route = '/', dataset = null, repository }: RenderAppOptions = {}) {
  const activeRepository = repository ?? new InMemoryStudyRepository(dataset);
  const user = userEvent.setup();
  const view = render(
    <MemoryRouter initialEntries={[route]}>
      <App mode={{ kind: 'demo_only', repository: activeRepository }} />
    </MemoryRouter>,
  );
  return { ...view, user, repository: activeRepository };
}
