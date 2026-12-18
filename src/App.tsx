import { Route, Routes } from 'react-router';
import { AppShell } from './components/layout/AppShell';
import { ParticipantFiltersProvider } from './components/ParticipantFiltersProvider';
import { StudyDataProvider } from './components/StudyDataProvider';
import { DashboardPage } from './pages/DashboardPage';
import { ImportExportPage } from './pages/ImportExportPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ParticipantsPage } from './pages/ParticipantsPage';
import { SettingsPage } from './pages/SettingsPage';
import { TasksPage } from './pages/TasksPage';
import type { StudyRepository } from './repositories';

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
            <Route path="import-export" element={<ImportExportPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </ParticipantFiltersProvider>
    </StudyDataProvider>
  );
}
