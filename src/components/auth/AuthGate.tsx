import { Fragment, useMemo, type ReactNode } from 'react';
import { useAuth } from '../../hooks/useAuth';
import type { Workspace } from '../../hooks/workspaceContext';
import type { StudyRepository } from '../../repositories';
import { AccessCheckFailedScreen } from './AccessCheckFailedScreen';
import { AuthLoadingScreen } from './AuthLoadingScreen';
import { LoginScreen } from './LoginScreen';
import { StudyChooserScreen } from './StudyChooserScreen';
import { UnauthorizedScreen } from './UnauthorizedScreen';

interface AuthGateProps {
  /** מרנדר את ממשק המחקר עבור מאגר וסביבת עבודה. מוזרק כדי שהרכיב לא יתלה בעמודים. */
  renderWorkspace: (repository: StudyRepository, workspace: Workspace) => ReactNode;
}

/**
 * מציג את ממשק המחקר רק לאחר כניסה והרשאה פעילה למחקר, או במצב הדגמה שנבחר במפורש.
 * ממשק המחקר נבנה מחדש בכל כניסה (`sessionKey`), כך שנתונים, היסטוריית ביטול
 * וסינונים של כניסה קודמת אינם נשארים בזיכרון.
 */
export function AuthGate({ renderWorkspace }: AuthGateProps) {
  const { state, signOut, switchStudy, exitDemo } = useAuth();

  const workspace = useMemo<Workspace | null>(() => {
    if (state.status === 'authorized') {
      return {
        kind: 'database',
        study: state.study,
        onSignOut: () => {
          void signOut();
        },
        onSwitchStudy: state.canSwitchStudy ? switchStudy : null,
      };
    }
    if (state.status === 'demo') {
      return { kind: 'demo', onExit: exitDemo };
    }
    return null;
  }, [state, signOut, switchStudy, exitDemo]);

  switch (state.status) {
    case 'initializing':
      return <AuthLoadingScreen label="טוען…" />;
    case 'resolving':
      return <AuthLoadingScreen label="בודק הרשאות…" />;
    case 'signed_out':
      return <LoginScreen notice={state.notice} />;
    case 'choosing':
      return <StudyChooserScreen options={state.options} />;
    case 'unauthorized':
      return <UnauthorizedScreen />;
    case 'access_check_failed':
      return <AccessCheckFailedScreen />;
    case 'authorized':
    case 'demo':
      return workspace ? (
        <Fragment key={`${state.status}-${String(state.sessionKey)}`}>
          {renderWorkspace(state.repository, workspace)}
        </Fragment>
      ) : null;
  }
}
