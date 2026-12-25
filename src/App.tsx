import { AuthGate } from './components/auth/AuthGate';
import { AuthLoadingScreen } from './components/auth/AuthLoadingScreen';
import { AuthProvider } from './components/auth/AuthProvider';
import { ConfigurationErrorScreen } from './components/auth/ConfigurationErrorScreen';
import { StartupErrorScreen } from './components/auth/StartupErrorScreen';
import type { Workspace } from './hooks/workspaceContext';
import {
  createDemoResearchFileGateway,
  MockPupilCloudGateway,
  type DatabaseServices,
  type DemoArchives,
  type PupilCloudGateway,
  type ResearchFileGateway,
  type SceneVideoGateway,
  type SessionScopedStudyRepository,
  type StudyRepository,
  type SyntheticListingBuilder,
} from './repositories';
import type { AuthorizedStudy } from './models';
import { ResearchApp } from './ResearchApp';
import type { SupabaseConfigProblem } from './utils/supabaseConfig';

/**
 * אופן הפעולה של האפליקציה, שנקבע במקום אחד (`main.tsx`) לפי הגדרות ה-build:
 *
 * - `demo_only` – לא הוגדר חיבור למסד: נתוני הדגמה בלבד, ללא כניסה.
 * - `configuration_error` – ההגדרות חלקיות או שגויות: המערכת אינה פועלת.
 * - `loading` / `startup_error` – טעינת רכיבי ההתחברות.
 * - `database` – כניסה עם דוא״ל וסיסמה, והרשאה למחקר מתוך מסד הנתונים.
 */
export type AppMode =
  | { kind: 'demo_only'; repository: StudyRepository }
  | { kind: 'configuration_error'; problems: readonly SupabaseConfigProblem[] }
  | { kind: 'loading' }
  | { kind: 'startup_error' }
  | {
      kind: 'database';
      services: DatabaseServices;
      createDemoRepository: () => SessionScopedStudyRepository;
    };

interface AppProps {
  /** מוזרק מבחוץ כדי שניתן יהיה להחליף את המימוש (ובבדיקות – לשלוט בו). */
  mode: AppMode;
}

const DEMO_ONLY_WORKSPACE: Workspace = { kind: 'demo', onExit: null };

/** השהיה מדומה בפעולות Pupil Cloud במצב הדגמה, כדי שמצבי הטעינה ייראו. */
const DEMO_PUPIL_CLOUD_DELAY_MS = 300;

// הרשימה הסינתטית נטענת רק כשמבקשים אותה, כדי שלא תגדיל את הקוד הראשי.
const buildDemoListing: SyntheticListingBuilder = async (dataset) => {
  const { buildDemoCloudListing } = await import('./services/pupilCloudDemoListing');
  return buildDemoCloudListing(dataset);
};

// הארכיונים הסינתטיים של משיכת הנתונים נבנים רק כשמבקשים אותם, מאותה סיבה.
const DEMO_ARCHIVES: DemoArchives = {
  recording: async (dataset, cloudId) => (await import('./services/demoArchives')).demoRecordingArchive(dataset, cloudId),
  enrichments: async (dataset) => (await import('./services/demoArchives')).listDemoEnrichments(dataset),
  enrichment: async (dataset, id) => (await import('./services/demoArchives')).demoEnrichmentArchive(dataset, id),
};

// שער אחד לכל מאגר (הדגמה או מחקר), כך שמצבו נשמר לאורך ההפעלה ונמחק איתו.
const demoGateways = new WeakMap<StudyRepository, PupilCloudGateway>();
const databaseGateways = new WeakMap<StudyRepository, PupilCloudGateway>();

/**
 * השער ל-Pupil Cloud נבחר כאן בלבד: במצב הדגמה – מימוש מדומה מעל נתוני ההדגמה;
 * במסד הנתונים – השער של שירותי מסד הנתונים למחקר המורשה (Edge Function). מצב
 * הדגמה לעולם אינו מקבל את השער החי, ומסד הנתונים לעולם אינו מקבל את המדומה.
 */
function demoPupilCloud(repository: StudyRepository): PupilCloudGateway {
  let gateway = demoGateways.get(repository);
  if (!gateway) {
    gateway = new MockPupilCloudGateway(repository, buildDemoListing, {
      delayMs: DEMO_PUPIL_CLOUD_DELAY_MS,
      archives: DEMO_ARCHIVES,
    });
    demoGateways.set(repository, gateway);
  }
  return gateway;
}

function databasePupilCloud(
  services: DatabaseServices,
  repository: StudyRepository,
  studyId: string,
): PupilCloudGateway {
  let gateway = databaseGateways.get(repository);
  if (!gateway) {
    gateway = services.createPupilCloudGateway(studyId);
    databaseGateways.set(repository, gateway);
  }
  return gateway;
}

const sceneVideoGateways = new WeakMap<StudyRepository, SceneVideoGateway>();

/** העותקים הפרטיים של וידאו הסצנה (שלב 18F): במסד הנתונים בלבד. בהדגמה אין שער. */
function databaseSceneVideos(
  services: DatabaseServices,
  repository: StudyRepository,
  study: AuthorizedStudy,
): SceneVideoGateway {
  let gateway = sceneVideoGateways.get(repository);
  if (!gateway) {
    gateway = services.createSceneVideoGateway({
      studyId: study.studyId,
      membershipId: study.membershipId,
      role: study.role,
    });
    sceneVideoGateways.set(repository, gateway);
  }
  return gateway;
}

const demoFileGateways = new WeakMap<StudyRepository, ResearchFileGateway>();
const databaseFileGateways = new WeakMap<StudyRepository, ResearchFileGateway>();

/**
 * מאגר הקבצים (שלב 18C) נבחר כאן בלבד: בהדגמה – בזיכרון הדפדפן, בלי שום שליחה; במסד
 * הנתונים – המאגר הפרטי של המחקר המורשה.
 */
function demoResearchFiles(repository: StudyRepository): ResearchFileGateway {
  let gateway = demoFileGateways.get(repository);
  if (!gateway) {
    gateway = createDemoResearchFileGateway();
    demoFileGateways.set(repository, gateway);
  }
  return gateway;
}

function databaseResearchFiles(
  services: DatabaseServices,
  repository: StudyRepository,
  study: AuthorizedStudy,
): ResearchFileGateway {
  let gateway = databaseFileGateways.get(repository);
  if (!gateway) {
    gateway = services.createResearchFileGateway({
      studyId: study.studyId,
      membershipId: study.membershipId,
      role: study.role,
    });
    databaseFileGateways.set(repository, gateway);
  }
  return gateway;
}

/** עץ האפליקציה, ללא ה-Router – כדי שבדיקות יוכלו לעטוף אותו ב-MemoryRouter. */
export function App({ mode }: AppProps) {
  switch (mode.kind) {
    case 'demo_only':
      return (
        <ResearchApp
          repository={mode.repository}
          workspace={DEMO_ONLY_WORKSPACE}
          pupilCloud={demoPupilCloud(mode.repository)}
          researchFiles={demoResearchFiles(mode.repository)}
        />
      );
    case 'configuration_error':
      return <ConfigurationErrorScreen problems={mode.problems} />;
    case 'loading':
      return <AuthLoadingScreen label="טוען…" />;
    case 'startup_error':
      return <StartupErrorScreen />;
    case 'database': {
      const { services } = mode;
      return (
        <AuthProvider services={services} createDemoRepository={mode.createDemoRepository}>
          <AuthGate
            renderWorkspace={(repository, workspace) => (
              <ResearchApp
                repository={repository}
                workspace={workspace}
                pupilCloud={
                  workspace.kind === 'database'
                    ? databasePupilCloud(services, repository, workspace.study.studyId)
                    : demoPupilCloud(repository)
                }
                researchFiles={
                  workspace.kind === 'database'
                    ? databaseResearchFiles(services, repository, workspace.study)
                    : demoResearchFiles(repository)
                }
                sceneVideos={
                  workspace.kind === 'database'
                    ? databaseSceneVideos(services, repository, workspace.study)
                    : null
                }
              />
            )}
          />
        </AuthProvider>
      );
    }
  }
}
