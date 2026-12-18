import { AuthGate } from './components/auth/AuthGate';
import { AuthLoadingScreen } from './components/auth/AuthLoadingScreen';
import { AuthProvider } from './components/auth/AuthProvider';
import { ConfigurationErrorScreen } from './components/auth/ConfigurationErrorScreen';
import { StartupErrorScreen } from './components/auth/StartupErrorScreen';
import type { Workspace } from './hooks/workspaceContext';
import type { DatabaseServices, SessionScopedStudyRepository, StudyRepository } from './repositories';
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

function renderWorkspace(repository: StudyRepository, workspace: Workspace) {
  return <ResearchApp repository={repository} workspace={workspace} />;
}

/** עץ האפליקציה, ללא ה-Router – כדי שבדיקות יוכלו לעטוף אותו ב-MemoryRouter. */
export function App({ mode }: AppProps) {
  switch (mode.kind) {
    case 'demo_only':
      return <ResearchApp repository={mode.repository} workspace={DEMO_ONLY_WORKSPACE} />;
    case 'configuration_error':
      return <ConfigurationErrorScreen problems={mode.problems} />;
    case 'loading':
      return <AuthLoadingScreen label="טוען…" />;
    case 'startup_error':
      return <StartupErrorScreen />;
    case 'database':
      return (
        <AuthProvider services={mode.services} createDemoRepository={mode.createDemoRepository}>
          <AuthGate renderWorkspace={renderWorkspace} />
        </AuthProvider>
      );
  }
}
