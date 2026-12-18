import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import { App } from './App';
import './index.css';
import { InMemoryStudyRepository } from './repositories';

// נקודת ההחלפה היחידה של מקור הנתונים: בשלב שבו יחובר שרת מאובטח,
// יוחלף כאן המימוש בזיכרון במימוש אחר של StudyRepository.
const repository = new InMemoryStudyRepository();

const container = document.getElementById('root');
if (!container) {
  throw new Error('רכיב השורש #root לא נמצא במסמך.');
}

createRoot(container).render(
  <StrictMode>
    {/* ניתוב מבוסס hash – תואם ל-GitHub Pages ללא הגדרות שרת. */}
    <HashRouter>
      <App repository={repository} />
    </HashRouter>
  </StrictMode>,
);
