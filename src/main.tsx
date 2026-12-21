import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import { App, type AppMode } from './App';
import { BootSplash } from './components/brand/BootSplash';
import './index.css';
import { InMemoryStudyRepository } from './repositories';
import {
  parseSupabaseConfig,
  SUPABASE_KEY_VARIABLE,
  SUPABASE_URL_VARIABLE,
} from './utils/supabaseConfig';

const container = document.getElementById('root');
if (!container) {
  throw new Error('רכיב השורש #root לא נמצא במסמך.');
}
const root = createRoot(container);

function render(mode: AppMode) {
  root.render(
    <StrictMode>
      {/* ניתוב מבוסס hash – תואם ל-GitHub Pages ללא הגדרות שרת. */}
      <HashRouter>
        <App mode={mode} />
      </HashRouter>
      {/* אנימציית הפתיחה, פעם אחת לטעינת דף: אותו מיקום בעץ בכל קריאה ל-render,
          כך שמעבר בין מצבי האפליקציה (טעינה, כניסה) אינו מפעיל אותה מחדש. */}
      <BootSplash />
    </StrictMode>,
  );
}

// נקודת ההחלפה היחידה של מקור הנתונים. הערכים מוטמעים בזמן ה-build (vite.config.ts)
// ונבדקו שם; הבדיקה חוזרת כאן כהגנה נוספת.
const supabaseConfig = parseSupabaseConfig({
  [SUPABASE_URL_VARIABLE]: __SUPABASE_URL__,
  [SUPABASE_KEY_VARIABLE]: __SUPABASE_PUBLISHABLE_KEY__,
});

// בגרסה ללא הגדרות שני הקבועים ריקים, והתנאי נקבע כבר בזמן ה-build: ספריית Supabase
// אינה נכללת בקבצים שמתפרסמים כלל.
const isDemoOnlyBuild = __SUPABASE_URL__ === '' && __SUPABASE_PUBLISHABLE_KEY__ === '';

if (isDemoOnlyBuild || supabaseConfig.status === 'not_configured') {
  // גרסת הדגמה בלבד: אין כניסה, ואין קוד חיבור למסד.
  render({ kind: 'demo_only', repository: new InMemoryStudyRepository() });
} else if (supabaseConfig.status === 'invalid') {
  render({ kind: 'configuration_error', problems: supabaseConfig.problems });
} else {
  render({ kind: 'loading' });
  // ספריית Supabase נטענת רק כשהחיבור מוגדר, ומאותו מקור של האתר בלבד.
  import('./repositories/createSupabaseServices').then(
    ({ createSupabaseServices }) => {
      render({
        kind: 'database',
        services: createSupabaseServices(supabaseConfig.config),
        createDemoRepository: () => new InMemoryStudyRepository(),
      });
    },
    () => {
      render({ kind: 'startup_error' });
    },
  );
}
