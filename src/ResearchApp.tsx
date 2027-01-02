import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { FixationLoader } from './components/brand/FixationLoader';
import { AppShell } from './components/layout/AppShell';
import { BookUploadsProvider } from './components/BookUploadsProvider';
import { CoverageProvider } from './components/CoverageProvider';
import { DataAcquisitionProvider } from './components/DataAcquisitionProvider';
import { FileCenterFiltersProvider } from './components/FileCenterFiltersProvider';
import { IntegrityProvider } from './components/IntegrityProvider';
import { ParticipantFiltersProvider } from './components/ParticipantFiltersProvider';
import { RecordingFiltersProvider } from './components/RecordingFiltersProvider';
import { EnrichmentCollectionProvider } from './components/EnrichmentCollectionProvider';
import { EyeTrackingProvider } from './components/EyeTrackingProvider';
import { GazeImportProvider } from './components/GazeImportProvider';
import { ReferenceImageStoreProvider } from './components/ReferenceImageStoreProvider';
import { ResearchFilesProvider } from './components/ResearchFilesProvider';
import { RecordingViewsProvider } from './components/RecordingViewsProvider';
import { SceneVideoBatchProvider } from './components/SceneVideoBatchProvider';
import { SceneVideosProvider } from './components/SceneVideosProvider';
import { StudyDataProvider } from './components/StudyDataProvider';
import { PupilCloudContext } from './hooks/pupilCloudContext';
import { WorkspaceContext, type Workspace } from './hooks/workspaceContext';
import { DashboardPage } from './pages/DashboardPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ParticipantsPage } from './pages/ParticipantsPage';
import { SettingsPage } from './pages/SettingsPage';
import { TasksPage } from './pages/TasksPage';
import type { PupilCloudGateway, ResearchFileGateway, SceneVideoGateway, StudyRepository } from './repositories';

// עמוד הייבוא והייצוא נטען בנפרד, כדי שספריות קריאת הקבצים והבדיקה שלהם לא יכבידו
// על הטעינה הראשונית. הקוד נטען מאותו מקור של האתר בלבד.
const ImportExportPage = lazy(() =>
  import('./pages/ImportExportPage').then((module) => ({ default: module.ImportExportPage })),
);
// עמודי ההקלטות וחיבורי המערכת נטענים בנפרד מאותה סיבה.
const RecordingsPage = lazy(() =>
  import('./pages/RecordingsPage').then((module) => ({ default: module.RecordingsPage })),
);
// ספרי הניסוי נטענים בנפרד: קריאת ZIP ו-PNG נדרשת רק בעמוד זה.
const StimuliPage = lazy(() =>
  import('./pages/StimuliPage').then((module) => ({ default: module.StimuliPage })),
);
// הכנה לניתוח נטענת בנפרד: קריאת קובצי המבט ובדיקתם נדרשות רק בעמוד זה.
const AnalysisPage = lazy(() =>
  import('./pages/AnalysisPage').then((module) => ({ default: module.AnalysisPage })),
);
const EyeTrackingPage = lazy(() =>
  import('./pages/EyeTrackingPage').then((module) => ({ default: module.EyeTrackingPage })),
);
const CoveragePage = lazy(() =>
  import('./pages/CoveragePage').then((module) => ({ default: module.CoveragePage })),
);
const IntegrityPage = lazy(() =>
  import('./pages/IntegrityPage').then((module) => ({ default: module.IntegrityPage })),
);
const EnrichmentsPage = lazy(() =>
  import('./pages/EnrichmentsPage').then((module) => ({ default: module.EnrichmentsPage })),
);
const FilesPage = lazy(() => import('./pages/FilesPage').then((module) => ({ default: module.FilesPage })));
const IntegrationsPage = lazy(() =>
  import('./pages/IntegrationsPage').then((module) => ({ default: module.IntegrationsPage })),
);

function PageFallback() {
  return <FixationLoader className="py-16" />;
}

interface ResearchAppProps {
  repository: StudyRepository;
  workspace: Workspace;
  /** השער ל-Pupil Cloud: מדומה בהדגמה בלבד; במסד הנתונים – השירות בצד השרת. */
  pupilCloud: PupilCloudGateway;
  /** מאגר קובצי המחקר: בזיכרון בהדגמה; במסד הנתונים – האחסון הפרטי של המחקר. */
  researchFiles: ResearchFileGateway;
  /** העותקים הפרטיים של וידאו הסצנה. `null` – בהדגמה. */
  sceneVideos?: SceneVideoGateway | null;
}

/**
 * ממשק המחקר: מעטפת, עמודים ומצב הנתונים. כל המצב שבזיכרון (נתונים, ביטול, סינונים)
 * שייך לרכיב זה ונמחק כשהוא מוסר – למשל ביציאה מהמערכת.
 */
export function ResearchApp({ repository, workspace, pupilCloud, researchFiles, sceneVideos = null }: ResearchAppProps) {
  return (
    <WorkspaceContext value={workspace}>
      <PupilCloudContext value={pupilCloud}>
      <StudyDataProvider repository={repository}>
        <ParticipantFiltersProvider>
          <RecordingFiltersProvider>
            <ResearchFilesProvider gateway={researchFiles}>
            <SceneVideosProvider gateway={sceneVideos}>
            <RecordingViewsProvider gateway={sceneVideos}>
              <DataAcquisitionProvider>
              <EnrichmentCollectionProvider>
              <BookUploadsProvider>
              <FileCenterFiltersProvider>
              <ReferenceImageStoreProvider>
                <SceneVideoBatchProvider>
                <GazeImportProvider>
                <EyeTrackingProvider>
                <CoverageProvider>
                <IntegrityProvider>
                  <Routes>
                    <Route element={<AppShell />}>
                      <Route index element={<DashboardPage />} />
                      <Route path="participants" element={<ParticipantsPage />} />
                      <Route
                        path="recordings"
                        element={
                          <Suspense fallback={<PageFallback />}>
                            <RecordingsPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="stimuli"
                        element={
                          <Suspense fallback={<PageFallback />}>
                            <StimuliPage />
                          </Suspense>
                        }
                      />
                      <Route path="tasks" element={<TasksPage />} />
                      <Route
                        path="analysis"
                        element={
                          <Suspense fallback={<PageFallback />}>
                            <AnalysisPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="eye-tracking"
                        element={
                          <Suspense fallback={<PageFallback />}>
                            <EyeTrackingPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="coverage"
                        element={
                          <Suspense fallback={<PageFallback />}>
                            <CoveragePage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="integrity"
                        element={
                          <Suspense fallback={<PageFallback />}>
                            <IntegrityPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="enrichments"
                        element={
                          <Suspense fallback={<PageFallback />}>
                            <EnrichmentsPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="files"
                        element={
                          <Suspense fallback={<PageFallback />}>
                            <FilesPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="import-export"
                        element={
                          <Suspense fallback={<PageFallback />}>
                            <ImportExportPage />
                          </Suspense>
                        }
                      />
                      <Route
                        path="integrations"
                        element={
                          <Suspense fallback={<PageFallback />}>
                            <IntegrationsPage />
                          </Suspense>
                        }
                      />
                      <Route path="settings" element={<SettingsPage />} />
                      <Route path="*" element={<NotFoundPage />} />
                    </Route>
                  </Routes>
                </IntegrityProvider>
                </CoverageProvider>
                </EyeTrackingProvider>
                </GazeImportProvider>
                </SceneVideoBatchProvider>
              </ReferenceImageStoreProvider>
              </FileCenterFiltersProvider>
              </BookUploadsProvider>
              </EnrichmentCollectionProvider>
              </DataAcquisitionProvider>
            </RecordingViewsProvider>
            </SceneVideosProvider>
            </ResearchFilesProvider>
          </RecordingFiltersProvider>
        </ParticipantFiltersProvider>
      </StudyDataProvider>
      </PupilCloudContext>
    </WorkspaceContext>
  );
}
