import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AuthContext, type AuthContextValue, type AuthState } from '../../hooks/authContext';
import type { AuthenticatedUser, AuthorizedStudy, SignedOutNotice } from '../../models';
import {
  AccessError,
  type AccessLostReason,
  type DatabaseServices,
  type SessionScopedStudyRepository,
} from '../../repositories';
import { activeStudyIds, isSameAccess, resolveStudyAccess } from '../../services/studyAccess';

/** בדיקה חוזרת של ההתחברות וההרשאה בזמן עבודה. */
export const ACCESS_RECHECK_INTERVAL_MS = 5 * 60 * 1000;

interface AuthProviderProps {
  services: DatabaseServices;
  /** יוצר מאגר נפרד ומבודד למצב הדגמה. נקרא רק לבקשת המשתמש. */
  createDemoRepository: () => SessionScopedStudyRepository;
  children: ReactNode;
}

function repositoryOf(state: AuthState): SessionScopedStudyRepository | null {
  return state.status === 'authorized' || state.status === 'demo' ? state.repository : null;
}

/**
 * מנהל את האימות, את בדיקת ההרשאה למחקר ואת מחזור החיים של מאגר הנתונים.
 *
 * - האימות לבדו אינו מעניק גישה: נדרשת חברות פעילה במחקר (`resolveStudyAccess`).
 * - יציאה, פקיעת ההתחברות או ביטול ההרשאה משחררים את המאגר ומסירים את ממשק המחקר,
 *   כך שהנתונים אינם נשארים בזיכרון האפליקציה.
 * - תקלה בבקשה למסד אינה מובילה לנתוני הדגמה. מצב הדגמה נפתח רק בבחירה מפורשת.
 */
export function AuthProvider({ services, createDemoRepository, children }: AuthProviderProps) {
  const { auth } = services;
  const [state, setState] = useState<AuthState>({ status: 'initializing' });
  const stateRef = useRef<AuthState>(state);
  // כל פעולה אסינכרונית בודקת שהיא עדיין הפעולה העדכנית, כדי שתשובה מאוחרת לא תחזיר
  // משתמש שכבר יצא, או תפתח מחדש גישה שבוטלה.
  const generationRef = useRef(0);
  const sessionKeyRef = useRef(0);

  /** מעבר מצב. מאגר שאינו חלק מהמצב החדש משוחרר מיד. */
  const commit = useCallback((next: AuthState) => {
    const previousRepository = repositoryOf(stateRef.current);
    if (previousRepository && previousRepository !== repositoryOf(next)) {
      previousRepository.dispose();
    }
    stateRef.current = next;
    setState(next);
  }, []);

  const nextGeneration = useCallback(() => {
    generationRef.current += 1;
    return generationRef.current;
  }, []);

  const isCurrent = useCallback((generation: number) => generation === generationRef.current, []);

  const endSession = useCallback(
    (notice: SignedOutNotice | null) => {
      nextGeneration();
      commit({ status: 'signed_out', notice });
    },
    [commit, nextGeneration],
  );

  // `resolveAccess` ו-`handleAccessLost` תלויים זה בזה; ההפניה מאפשרת זאת בלי מעגל ב-hooks.
  const handleAccessLostRef = useRef<(reason: AccessLostReason) => void>(() => undefined);

  const authorize = useCallback(
    (user: AuthenticatedUser, study: AuthorizedStudy, canSwitchStudy: boolean) => {
      let repository: SessionScopedStudyRepository | null = null;
      repository = services.createStudyRepository(
        { studyId: study.studyId, membershipId: study.membershipId, role: study.role },
        (reason) => {
          // רק המאגר הפעיל רשאי לסיים את הגישה; מאגר ישן כבר שוחרר.
          if (repository !== null && repositoryOf(stateRef.current) === repository) {
            handleAccessLostRef.current(reason);
          }
        },
      );
      sessionKeyRef.current += 1;
      commit({
        status: 'authorized',
        user,
        study,
        repository,
        sessionKey: sessionKeyRef.current,
        canSwitchStudy,
      });
    },
    [commit, services],
  );

  const resolveAccess = useCallback(
    async (user: AuthenticatedUser, generation: number) => {
      commit({ status: 'resolving', user });
      try {
        const memberships = await auth.listOwnMemberships(user.id);
        if (!isCurrent(generation)) return;
        const studies = await auth.listStudies(activeStudyIds(memberships));
        if (!isCurrent(generation)) return;

        const result = resolveStudyAccess(user, memberships, studies);
        if (result.kind === 'authorized') {
          authorize(user, result.study, false);
        } else if (result.kind === 'choose_study') {
          commit({ status: 'choosing', user, options: result.options });
        } else {
          commit({ status: 'unauthorized', user, reason: result.reason });
        }
      } catch (error) {
        if (!isCurrent(generation)) return;
        if (error instanceof AccessError && error.code === 'session_expired') {
          endSession('session_expired');
          void auth.signOut();
        } else {
          commit({ status: 'access_check_failed', user });
        }
      }
    },
    [auth, authorize, commit, endSession, isCurrent],
  );

  const handleAccessLost = useCallback(
    (reason: AccessLostReason) => {
      const current = stateRef.current;
      if (current.status !== 'authorized') return;
      if (reason === 'session_expired') {
        // הנתונים נמחקים מהזיכרון לפני הפנייה לשרת; הבקשה מבטלת את ההתחברות בספרייה.
        endSession('session_expired');
        void auth.signOut();
        return;
      }
      // ההרשאה בוטלה או השתנתה: הנתונים נמחקים, וההרשאה נבדקת מחדש.
      void resolveAccess(current.user, nextGeneration());
    },
    [auth, endSession, nextGeneration, resolveAccess],
  );

  useEffect(() => {
    handleAccessLostRef.current = handleAccessLost;
  }, [handleAccessLost]);

  // אתחול: ההתחברות נשמרת בזיכרון בלבד, ולכן בטעינת העמוד אין בדרך כלל התחברות קיימת.
  useEffect(() => {
    const generation = nextGeneration();
    auth.getSessionUser().then(
      (user) => {
        if (!isCurrent(generation)) return;
        if (user) {
          void resolveAccess(user, generation);
        } else {
          commit({ status: 'signed_out', notice: null });
        }
      },
      () => {
        if (isCurrent(generation)) commit({ status: 'signed_out', notice: null });
      },
    );

    // ההתחברות הסתיימה שלא ביוזמת האפליקציה – למשל כשחידוש האסימון נדחה.
    const unsubscribe = auth.onSessionEnded(() => {
      const { status } = stateRef.current;
      if (status === 'signed_out' || status === 'demo' || status === 'initializing') return;
      endSession('session_expired');
    });
    return unsubscribe;
  }, [auth, commit, endSession, isCurrent, nextGeneration, resolveAccess]);

  // בעת סגירת האפליקציה המאגר הפעיל משוחרר.
  useEffect(
    () => () => {
      repositoryOf(stateRef.current)?.dispose();
    },
    [],
  );

  /**
   * בדיקה חוזרת בזמן עבודה: שההתחברות עדיין תקפה ושהחברות במחקר לא בוטלה ולא
   * השתנתה. תקלת תקשורת אינה מסיימת את העבודה; הבדיקה תחזור בהמשך.
   */
  const recheckAccess = useCallback(async () => {
    const current = stateRef.current;
    if (current.status !== 'authorized') return;
    const generation = generationRef.current;
    try {
      const user = await auth.verifyUser();
      const memberships = await auth.listOwnMemberships(user.id);
      const studies = await auth.listStudies(activeStudyIds(memberships));
      if (!isCurrent(generation) || stateRef.current !== current) return;
      if (user.id !== current.user.id) {
        handleAccessLost('session_expired');
        return;
      }
      if (!isSameAccess(current.study, resolveStudyAccess(user, memberships, studies))) {
        handleAccessLost('access_revoked');
      }
    } catch (error) {
      if (!isCurrent(generation) || stateRef.current !== current) return;
      if (error instanceof AccessError && error.code === 'session_expired') {
        handleAccessLost('session_expired');
      } else if (error instanceof AccessError && error.code === 'access_revoked') {
        handleAccessLost('access_revoked');
      }
    }
  }, [auth, handleAccessLost, isCurrent]);

  const isAuthorized = state.status === 'authorized';
  useEffect(() => {
    if (!isAuthorized) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void recheckAccess();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    const interval = window.setInterval(() => {
      void recheckAccess();
    }, ACCESS_RECHECK_INTERVAL_MS);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.clearInterval(interval);
    };
  }, [isAuthorized, recheckAccess]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      const generation = nextGeneration();
      const result = await auth.signIn(email, password);
      if (!isCurrent(generation)) return null;
      if (!result.ok) return result.failure;
      await resolveAccess(result.user, generation);
      return null;
    },
    [auth, isCurrent, nextGeneration, resolveAccess],
  );

  const signOut = useCallback(async () => {
    // הנתונים מוסרים מהזיכרון מיד; היציאה מהשרת אינה תלויה בהצלחת הבקשה.
    endSession('signed_out');
    await auth.signOut();
  }, [auth, endSession]);

  const chooseStudy = useCallback(
    (membershipId: string) => {
      const current = stateRef.current;
      if (current.status !== 'choosing') return;
      const study = current.options.find((option) => option.membershipId === membershipId);
      if (!study) return;
      nextGeneration();
      authorize(current.user, study, current.options.length > 1);
    },
    [authorize, nextGeneration],
  );

  const switchStudy = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'authorized') return;
    // מעבר למצב `resolving` משחרר את המאגר ומסיר את ממשק המחקר לפני כל בקשה.
    void resolveAccess(current.user, nextGeneration());
  }, [nextGeneration, resolveAccess]);

  const retryAccessCheck = useCallback(() => {
    const current = stateRef.current;
    if (current.status !== 'access_check_failed' && current.status !== 'unauthorized') return;
    void resolveAccess(current.user, nextGeneration());
  }, [nextGeneration, resolveAccess]);

  const enterDemo = useCallback(() => {
    if (stateRef.current.status !== 'signed_out') return;
    nextGeneration();
    sessionKeyRef.current += 1;
    commit({ status: 'demo', repository: createDemoRepository(), sessionKey: sessionKeyRef.current });
  }, [commit, createDemoRepository, nextGeneration]);

  const exitDemo = useCallback(() => {
    if (stateRef.current.status !== 'demo') return;
    endSession(null);
  }, [endSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      signIn,
      signOut,
      chooseStudy,
      switchStudy,
      retryAccessCheck,
      enterDemo,
      exitDemo,
    }),
    [state, signIn, signOut, chooseStudy, switchStudy, retryAccessCheck, enterDemo, exitDemo],
  );

  return <AuthContext value={value}>{children}</AuthContext>;
}
