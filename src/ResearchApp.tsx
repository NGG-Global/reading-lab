import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { FixationLoader } from './components/brand/FixationLoader';
import { AppShell } from './components/layout/AppShell';
import { ParticipantFiltersProvider } from './components/ParticipantFiltersProvider';
import { StudyDataProvider } from './components/StudyDataProvider';
import { WorkspaceContext, type Workspace } from './hooks/workspaceContext';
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

interface ResearchAppProps {
  repository: StudyRepository;
  workspace: Workspace;
}

/**
 * ממשק המחקר: מעטפת, עמודים ומצב הנתונים. כל המצב שבזיכרון (נתונים, ביטול, סינונים)
 * שייך לרכיב זה ונמחק כשהוא מוסר – למשל ביציאה מהמערכת.
 */
export function ResearchApp({ repository, workspace }: ResearchAppProps) {
  return (
    <WorkspaceContext value={workspace}>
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
                  <Suspense fallback={<FixationLoader className="py-16" />}>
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
    </WorkspaceContext>
  );
}
