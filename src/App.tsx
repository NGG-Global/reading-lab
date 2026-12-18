import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { AppShell } from './components/layout/AppShell';
import { ParticipantFiltersProvider } from './components/ParticipantFiltersProvider';
import { StudyDataProvider } from './components/StudyDataProvider';
import { DashboardPage } from './pages/DashboardPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ParticipantsPage } from './pages/ParticipantsPage';
import { SettingsPage } from './pages/SettingsPage';
import { TasksPage } from './pages/TasksPage';
import type { StudyRepository } from './repositories';

// עמוד הייבוא והייצוא נטען בנפרד, כדי שספריות קריאת הקבצים והבדיקה שלהם לא יכבידו
// על הטעינה הראשונית. הקוד נטען מאותו מקור של האתר בלבד.
const ImportExportPage = lazy(() =>
  import('./pages/ImportExportPage').then((module) => ({ default: module.ImportExportPage })),
);

interface AppProps {
  /** מקור הנתונים. מוזרק מבחוץ כדי שניתן יהיה להחליף את המימוש (ובבדיקות – לשלוט בו). */
  repository: StudyRepository;
}

/** עץ האפליקציה, ללא ה-Router – כדי שבדיקות יוכלו לעטוף אותו ב-MemoryRouter. */
export function App({ repository }: AppProps) {
  return (
    <StudyDataProvider repository={repository}>
      <ParticipantFiltersProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<DashboardPage />} />
            <Route path="participants" element={<ParticipantsPage />} />
            <Route path="tasks" element={<TasksPage />} />
            <Route
              path="import-export"
              element={
                <Suspense
                  fallback={
                    <p role="status" className="py-12 text-center text-sm text-slate-600">
                      טוען…
                    </p>
                  }
                >
                  <ImportExportPage />
                </Suspense>
              }
            />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </ParticipantFiltersProvider>
    </StudyDataProvider>
  );
}
