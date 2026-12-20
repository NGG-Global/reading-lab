import { act, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ACCESS_RECHECK_INTERVAL_MS } from '../components/auth/AuthProvider';
import { AccessError, InMemoryStudyRepository } from '../repositories';
import {
  FakeAuthRepository,
  membershipIn,
  renderDatabaseApp,
  STUDY_A,
  STUDY_B,
  TEST_EMAIL,
  TEST_PASSWORD,
  TEST_USER,
} from './renderDatabaseApp';

type Rendered = ReturnType<typeof renderDatabaseApp>;

async function signIn({ user }: Rendered, email = TEST_EMAIL, password = TEST_PASSWORD) {
  await user.type(await screen.findByLabelText('דוא״ל'), email);
  await user.type(screen.getByLabelText('סיסמה'), password);
  await user.click(screen.getByRole('button', { name: 'כניסה' }));
}

/**
 * הכותרת העליונה של ממשק המחקר. Testing Library מסווג גם את כותרות הכרטיסים
 * (`<header>` בתוך `<main>`) כ-banner, ולכן הכותרת מזוהה לפי מיקומה הראשון במסמך.
 */
function appHeader(): HTMLElement {
  const [header] = screen.getAllByRole('banner');
  if (!header) throw new Error('The application header is missing');
  return header;
}

/** ממתין לממשק המחקר, לאחר שנתוני המחקר נטענו. */
async function findResearchApp() {
  await screen.findByRole('heading', { level: 1, name: 'סקירה כללית' });
  await screen.findByText(/ילדים רשומים במחקר/);
  return appHeader();
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  vi.useRealTimers();
});

describe('login screen', () => {
  it('shows the product name, the subtitle and the sign-in form, without registration', async () => {
    const view = renderDatabaseApp();
    expect(await screen.findByRole('heading', { level: 1, name: 'Daniel Test' })).toBeInTheDocument();
    expect(screen.getByText('מערכת לניהול מחקר קריאה משותפת')).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'כניסה למערכת' })).toBeInTheDocument();
    expect(screen.getByLabelText('דוא״ל')).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText('סיסמה')).toHaveAttribute('type', 'password');
    expect(screen.queryByRole('link', { name: /הרשמה|הרשם|חשבון חדש/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /הרשמה|הרשם|חשבון חדש/ })).not.toBeInTheDocument();
    expect(screen.getByText(/אין הרשמה עצמית/)).toBeInTheDocument();
    // לפני כניסה לא נטען דבר.
    expect(screen.queryByRole('navigation', { name: 'ניווט ראשי' })).not.toBeInTheDocument();
    expect(view.createStudyRepository).not.toHaveBeenCalled();
    // הכותרת נקבעת באפקט אחרי הרינדור; תחת עומס היא עשויה להתעדכן מעט אחרי הופעת הכותרת.
    await waitFor(() => {
      expect(document.title).toBe('כניסה | Daniel Test');
    });
  });

  it('validates the fields accessibly before contacting the server', async () => {
    const view = renderDatabaseApp();
    const { user } = view;
    await user.click(await screen.findByRole('button', { name: 'כניסה' }));

    const email = screen.getByLabelText('דוא״ל');
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAccessibleDescription('יש להזין כתובת דוא״ל.');
    expect(screen.getByLabelText('סיסמה')).toHaveAccessibleDescription('יש להזין סיסמה.');
    expect(email).toHaveFocus();

    await user.type(email, 'not-an-address');
    await user.type(screen.getByLabelText('סיסמה'), 'x');
    await user.click(screen.getByRole('button', { name: 'כניסה' }));
    expect(email).toHaveAccessibleDescription('כתובת הדוא״ל אינה תקינה.');
    expect(view.auth.signInCalls).toEqual([]);
  });

  it('shows and hides the password', async () => {
    const { user } = renderDatabaseApp();
    const password = await screen.findByLabelText('סיסמה');
    await user.type(password, TEST_PASSWORD);

    await user.click(screen.getByRole('button', { name: 'הצגת הסיסמה' }));
    expect(password).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'הסתרת הסיסמה' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'הסתרת הסיסמה' }));
    expect(password).toHaveAttribute('type', 'password');
  });
});

describe('sign-in', () => {
  it('signs in, checks the membership and shows the researcher, study and role', async () => {
    const auth = new FakeAuthRepository();
    let release = () => undefined as void;
    auth.holdSignIn = new Promise<void>((resolve) => {
      release = resolve;
    });
    const view = renderDatabaseApp({ auth });
    await signIn(view);

    // מצב טעינה: הכפתור מושבת ומודיע על הכניסה.
    const pending = screen.getByRole('button', { name: 'מתבצעת כניסה…' });
    expect(pending).toBeDisabled();
    expect(screen.getByRole('form', { name: 'כניסה למערכת' })).toHaveAttribute('aria-busy', 'true');

    act(() => {
      release();
    });
    const header = await findResearchApp();

    expect(auth.signInCalls).toEqual([{ email: TEST_EMAIL, password: TEST_PASSWORD }]);
    const account = within(header).getByRole('region', { name: 'החשבון המחובר' });
    expect(account).toHaveTextContent(STUDY_A.name);
    expect(account).toHaveTextContent('חוקר');
    expect(account).toHaveTextContent('RA-01');
    expect(within(header).getByText('נתונים סינתטיים')).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'יציאה' })).toBeInTheDocument();
    expect(within(header).queryByText('מצב הדגמה')).not.toBeInTheDocument();

    // המאגר נוצר עבור החברות והתפקיד שנבדקו.
    expect(view.createStudyRepository).toHaveBeenCalledTimes(1);
    expect(view.repositories[0]?.scope).toEqual({
      studyId: STUDY_A.id,
      membershipId: membershipIn(STUDY_A).id,
      role: 'researcher',
    });
    // כתובת הדוא״ל אינה מוצגת ואינה נשמרת בממשק.
    expect(screen.queryByText(TEST_EMAIL)).not.toBeInTheDocument();
  });

  it.each([
    ['admin', 'מנהל מחקר'],
    ['viewer', 'צופה'],
  ] as const)('shows the Hebrew label of the %s role', async (role, label) => {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role })];
    const view = renderDatabaseApp({ auth });
    await signIn(view);
    const header = await findResearchApp();
    expect(within(header).getByRole('region', { name: 'החשבון המחובר' })).toHaveTextContent(label);
  });

  it('shows a generic message when sign-in fails, and clears the password', async () => {
    const auth = new FakeAuthRepository();
    auth.signInResult = { ok: false, failure: 'invalid_credentials' };
    const view = renderDatabaseApp({ auth });
    await signIn(view);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'הכניסה נכשלה. יש לבדוק את כתובת הדוא״ל ואת הסיסמה ולנסות שוב.',
    );
    expect(screen.getByLabelText('סיסמה')).toHaveValue('');
    expect(screen.getByLabelText('סיסמה')).toHaveFocus();
    expect(screen.getByLabelText('דוא״ל')).toHaveValue(TEST_EMAIL);
    expect(view.createStudyRepository).not.toHaveBeenCalled();
    expect(screen.queryByRole('navigation', { name: 'ניווט ראשי' })).not.toBeInTheDocument();
  });

  it('shows a dedicated message when the server cannot be reached', async () => {
    const auth = new FakeAuthRepository();
    auth.signInResult = { ok: false, failure: 'network' };
    const view = renderDatabaseApp({ auth });
    await signIn(view);
    expect(await screen.findByRole('alert')).toHaveTextContent('לא ניתן להתחבר לשרת');
  });

  it('asks the user to choose when several studies are authorized', async () => {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A), membershipIn(STUDY_B, { role: 'viewer' })];
    const view = renderDatabaseApp({ auth });
    await signIn(view);

    expect(await screen.findByRole('heading', { level: 1, name: 'בחירת מחקר' })).toBeInTheDocument();
    expect(view.createStudyRepository).not.toHaveBeenCalled();
    await view.user.click(screen.getByRole('button', { name: new RegExp(STUDY_B.name) }));

    const header = await findResearchApp();
    expect(within(header).getByRole('region', { name: 'החשבון המחובר' })).toHaveTextContent(
      `${STUDY_B.name}צופה`,
    );
    expect(view.repositories[0]?.scope.studyId).toBe(STUDY_B.id);
  });
});

describe('unauthorized access', () => {
  it('denies an authenticated user without a study membership', async () => {
    const auth = new FakeAuthRepository();
    auth.memberships = [];
    const view = renderDatabaseApp({ auth });
    await signIn(view);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'אין הרשאת גישה למחקר' }),
    ).toBeInTheDocument();
    expect(view.createStudyRepository).not.toHaveBeenCalled();
    expect(screen.queryByRole('navigation', { name: 'ניווט ראשי' })).not.toBeInTheDocument();
    expect(screen.queryByText('מצב הדגמה')).not.toBeInTheDocument();
  });

  it('denies a suspended membership with the same message', async () => {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { status: 'suspended' })];
    const view = renderDatabaseApp({ auth });
    await signIn(view);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'אין הרשאת גישה למחקר' }),
    ).toBeInTheDocument();
    expect(view.createStudyRepository).not.toHaveBeenCalled();
  });

  it('denies an anonymous session even with a membership row', async () => {
    const auth = new FakeAuthRepository();
    auth.signInResult = { ok: true, user: { id: TEST_USER.id, isAnonymous: true } };
    const view = renderDatabaseApp({ auth });
    await signIn(view);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'אין הרשאת גישה למחקר' }),
    ).toBeInTheDocument();
    expect(view.createStudyRepository).not.toHaveBeenCalled();
  });

  it('opens access after a re-check once the membership was granted', async () => {
    const auth = new FakeAuthRepository();
    auth.memberships = [];
    const view = renderDatabaseApp({ auth });
    await signIn(view);
    await screen.findByRole('heading', { level: 1, name: 'אין הרשאת גישה למחקר' });

    auth.memberships = [membershipIn(STUDY_A)];
    await view.user.click(screen.getByRole('button', { name: 'בדיקה חוזרת של ההרשאה' }));
    await findResearchApp();
  });

  it('signs out from the unauthorized screen', async () => {
    const auth = new FakeAuthRepository();
    auth.memberships = [];
    const view = renderDatabaseApp({ auth });
    await signIn(view);
    await screen.findByRole('heading', { level: 1, name: 'אין הרשאת גישה למחקר' });

    await view.user.click(screen.getByRole('button', { name: 'יציאה' }));
    expect(await screen.findByRole('form', { name: 'כניסה למערכת' })).toBeInTheDocument();
    expect(auth.signOutCalls).toHaveLength(1);
  });

  it('does not grant access when the membership check fails, and offers a retry', async () => {
    const auth = new FakeAuthRepository();
    auth.membershipError = new AccessError('network');
    const view = renderDatabaseApp({ auth });
    await signIn(view);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'לא ניתן היה לבדוק את ההרשאה' }),
    ).toBeInTheDocument();
    expect(view.createStudyRepository).not.toHaveBeenCalled();
    expect(screen.queryByText('מצב הדגמה')).not.toBeInTheDocument();

    auth.membershipError = null;
    await view.user.click(screen.getByRole('button', { name: 'ניסיון חוזר' }));
    await findResearchApp();
  });
});

describe('expired sessions and revoked access', () => {
  it('returns to the login screen and clears the data when the session ends', async () => {
    const view = renderDatabaseApp();
    await signIn(view);
    await findResearchApp();
    const repository = view.repositories[0];

    act(() => {
      view.auth.endSessionExternally();
    });

    expect(await screen.findByRole('form', { name: 'כניסה למערכת' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('פג תוקף ההתחברות');
    expect(repository?.isDisposed).toBe(true);
    expect(screen.queryByRole('banner')).not.toBeInTheDocument();
  });

  it('ends the session when the database rejects the token while loading', async () => {
    const view = renderDatabaseApp({
      prepareRepository: (repository) => {
        repository.nextFailure = new AccessError('session_expired');
      },
    });
    await signIn(view);

    expect(await screen.findByRole('form', { name: 'כניסה למערכת' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('פג תוקף ההתחברות');
    expect(view.auth.signOutCalls).toHaveLength(1);
    expect(view.repositories[0]?.isDisposed).toBe(true);
  });

  it('ends the session when the periodic check finds it expired', async () => {
    const view = renderDatabaseApp();
    await signIn(view);
    await findResearchApp();

    view.auth.verifyError = new AccessError('session_expired');
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    // הבדיקה התקופתית רשומה לפני החלפת השעונים; לשונית שחוזרת לפוקוס מפעילה אותה מיד.
    act(() => {
      setVisibility('visible');
    });
    vi.useRealTimers();

    expect(await screen.findByRole('form', { name: 'כניסה למערכת' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('פג תוקף ההתחברות');
    expect(view.repositories[0]?.isDisposed).toBe(true);
    expect(ACCESS_RECHECK_INTERVAL_MS).toBeLessThanOrEqual(5 * 60 * 1000);
  });

  it('removes the data when the membership is revoked during work', async () => {
    const view = renderDatabaseApp();
    await signIn(view);
    await findResearchApp();
    const repository = view.repositories[0];

    view.auth.memberships = [membershipIn(STUDY_A, { status: 'suspended' })];
    act(() => {
      setVisibility('visible');
    });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'אין הרשאת גישה למחקר' }),
    ).toBeInTheDocument();
    expect(repository?.isDisposed).toBe(true);
    expect(screen.queryByText('007')).not.toBeInTheDocument();
  });

  it('re-checks access when a role changes, and opens a new workspace for the new role', async () => {
    const view = renderDatabaseApp();
    await signIn(view);
    await findResearchApp();

    view.auth.memberships = [membershipIn(STUDY_A, { role: 'viewer' })];
    act(() => {
      setVisibility('visible');
    });

    await waitFor(() => {
      expect(view.repositories).toHaveLength(2);
    });
    expect(view.repositories[0]?.isDisposed).toBe(true);
    const header = await findResearchApp();
    expect(within(header).getByRole('region', { name: 'החשבון המחובר' })).toHaveTextContent('צופה');
  });

  it('ends access when the repository reports revoked access while loading', async () => {
    const auth = new FakeAuthRepository();
    const view = renderDatabaseApp({
      auth,
      prepareRepository: (repository) => {
        if (view.repositories.length === 0) {
          repository.nextFailure = new AccessError('access_revoked');
          auth.memberships = [];
        }
      },
    });
    await signIn(view);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'אין הרשאת גישה למחקר' }),
    ).toBeInTheDocument();
    expect(view.repositories[0]?.isDisposed).toBe(true);
  });
});

describe('sign-out', () => {
  it('signs out, clears the research data and shows a confirmation', async () => {
    const view = renderDatabaseApp({ route: '/participants' });
    await signIn(view);
    expect(await screen.findByRole('region', { name: 'טבלת הנבדקים' })).toBeInTheDocument();
    expect(screen.getByText('012A')).toBeInTheDocument();
    const repository = view.repositories[0];

    await view.user.click(within(appHeader()).getByRole('button', { name: 'יציאה' }));

    expect(await screen.findByRole('form', { name: 'כניסה למערכת' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('יצאת מהמערכת');
    expect(view.auth.signOutCalls).toHaveLength(1);
    expect(repository?.isDisposed).toBe(true);
    // המאגר ששוחרר אינו מחזיר עוד נתונים.
    await expect(repository?.getDataset()).rejects.toMatchObject({ code: 'session_expired' });
    expect(screen.queryByText('012A')).not.toBeInTheDocument();
  });

  it('signs out from the settings page', async () => {
    const view = renderDatabaseApp({ route: '/settings' });
    await signIn(view);
    expect(await screen.findByRole('heading', { level: 2, name: 'החשבון והמחקר' })).toBeInTheDocument();
    await view.user.click(screen.getByRole('button', { name: 'יציאה מהמערכת' }));
    expect(await screen.findByRole('form', { name: 'כניסה למערכת' })).toBeInTheDocument();
  });

  it('leaves no cached data, filters or selections for the next sign-in', async () => {
    const view = renderDatabaseApp({ route: '/participants' });
    await signIn(view);
    const search = await screen.findByLabelText('חיפוש לפי קוד נבדק');
    await view.user.type(search, '012');
    await view.user.click(screen.getByRole('button', { name: /012A/ }));
    expect(await screen.findByRole('dialog', { name: 'נבדק 012A' })).toBeInTheDocument();

    await view.user.click(within(appHeader()).getByRole('button', { name: 'יציאה' }));
    await screen.findByRole('form', { name: 'כניסה למערכת' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await signIn(view);
    expect(await screen.findByRole('region', { name: 'טבלת הנבדקים' })).toBeInTheDocument();
    // מאגר חדש נטען מחדש; הסינון והחלונית של הכניסה הקודמת אינם קיימים עוד.
    expect(view.createStudyRepository).toHaveBeenCalledTimes(2);
    expect(view.repositories[0]?.isDisposed).toBe(true);
    expect(view.repositories[1]?.isDisposed).toBe(false);
    expect(screen.getByLabelText('חיפוש לפי קוד נבדק')).toHaveValue('');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('007')).toBeInTheDocument();
  });
});

describe('database mode', () => {
  it('never falls back to demo data when loading from the database fails', async () => {
    const view = renderDatabaseApp({
      prepareRepository: (repository) => {
        repository.nextFailure = new AccessError('network');
      },
    });
    await signIn(view);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'לא ניתן היה לטעון את נתוני המחקר ממסד הנתונים. לא מוצגים נתונים חלופיים.',
    );
    expect(screen.queryByText('מצב הדגמה')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'טעינת נתוני הדגמה' })).not.toBeInTheDocument();
    expect(view.demoRepositories).toHaveLength(0);

    await view.user.click(screen.getByRole('button', { name: 'ניסיון חוזר' }));
    await findResearchApp();
  });

  it('is read-only for a viewer: no editing, import, restore or export', async () => {
    const auth = new FakeAuthRepository();
    auth.memberships = [membershipIn(STUDY_A, { role: 'viewer' })];
    const view = renderDatabaseApp({ route: '/participants', auth });
    await signIn(view);
    expect(await screen.findByRole('region', { name: 'טבלת הנבדקים' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'הוספת נבדק' })).not.toBeInTheDocument();

    await view.user.click(screen.getByRole('button', { name: /007/ }));
    const panel = await screen.findByRole('dialog', { name: 'נבדק 007' });
    expect(within(panel).getByText(/לקריאה בלבד/)).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'שמירה' })).not.toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: 'העברה לארכיון' })).not.toBeInTheDocument();
    expect(within(panel).getByLabelText('קוד נבדק')).toBeDisabled();

    await view.user.click(within(panel).getByRole('button', { name: 'סגירת פרטי הנבדק' }));
    const navigation = screen.getByRole('navigation', { name: 'ניווט ראשי' });
    await view.user.click(within(navigation).getByRole('link', { name: 'ייבוא וייצוא' }));
    expect(
      await screen.findByRole('heading', { level: 2, name: 'ייבוא וייצוא אינם זמינים' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'ייבוא מקובץ CSV' })).not.toBeInTheDocument();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });

  it('labels the data with the study classification, not as demo data', async () => {
    const view = renderDatabaseApp();
    await signIn(view);
    await findResearchApp();
    expect(screen.getByText('נתונים סינתטיים ממסד הנתונים.')).toBeInTheDocument();
    expect(screen.queryByText('נתוני הדגמה סינתטיים.')).not.toBeInTheDocument();
  });
});

describe('demo mode from the login screen', () => {
  it('opens an isolated demo only on request, and returns to the login screen', async () => {
    const view = renderDatabaseApp();
    await view.user.click(await screen.findByRole('button', { name: 'המשך במצב הדגמה' }));

    await screen.findByRole('heading', { level: 1, name: 'סקירה כללית' });
    const header = appHeader();
    expect(within(header).getByText('מצב הדגמה')).toBeInTheDocument();
    expect(within(header).queryByRole('region', { name: 'החשבון המחובר' })).not.toBeInTheDocument();
    expect(await screen.findByText('עדיין אין נתונים להצגה')).toBeInTheDocument();
    expect(view.auth.signInCalls).toEqual([]);
    expect(view.createStudyRepository).not.toHaveBeenCalled();

    await view.user.click(within(header).getByRole('button', { name: 'יציאה ממצב הדגמה' }));
    expect(await screen.findByRole('form', { name: 'כניסה למערכת' })).toBeInTheDocument();
    await expect(view.demoRepositories[0]?.getDataset()).resolves.toBeNull();
  });
});

describe('configuration', () => {
  it('runs as a demo-only build without login when no project is configured', async () => {
    render(
      <MemoryRouter>
        <App mode={{ kind: 'demo_only', repository: new InMemoryStudyRepository() }} />
      </MemoryRouter>,
    );
    expect(within(appHeader()).getByText('מצב הדגמה')).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'כניסה למערכת' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'יציאה ממצב הדגמה' })).not.toBeInTheDocument();
    await screen.findByText('עדיין אין נתונים להצגה');
  });

  it('shows a configuration error, without demo data, when a variable is missing', () => {
    render(
      <MemoryRouter>
        <App mode={{ kind: 'configuration_error', problems: ['key_missing'] }} />
      </MemoryRouter>,
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'הגדרות החיבור למסד הנתונים שגויות' }),
    ).toBeInTheDocument();
    expect(screen.getByText('חסר המפתח הציבורי.')).toBeInTheDocument();
    expect(screen.getByText('VITE_SUPABASE_PUBLISHABLE_KEY')).toBeInTheDocument();
    expect(screen.queryByText('מצב הדגמה')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /הדגמה/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('warns that a secret key must be replaced', () => {
    render(
      <MemoryRouter>
        <App mode={{ kind: 'configuration_error', problems: ['key_secret'] }} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/הוגדר מפתח סודי/)).toBeInTheDocument();
  });

  it('does not offer demo data when the sign-in code cannot be loaded', () => {
    render(
      <MemoryRouter>
        <App mode={{ kind: 'startup_error' }} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'טעינת המערכת נכשלה' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('privacy safeguards', () => {
  it('writes nothing to browser storage or the console during sign-in and sign-out', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const cookie = vi.spyOn(document, 'cookie', 'set');
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method),
    );
    try {
      const view = renderDatabaseApp();
      await signIn(view);
      await findResearchApp();
      await view.user.click(within(appHeader()).getByRole('button', { name: 'יציאה' }));
      await screen.findByRole('form', { name: 'כניסה למערכת' });

      expect(setItem).not.toHaveBeenCalled();
      expect(cookie).not.toHaveBeenCalled();
      for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
      expect(window.location.href).not.toContain(TEST_EMAIL);
    } finally {
      setItem.mockRestore();
      cookie.mockRestore();
      for (const spy of consoleSpies) spy.mockRestore();
    }
  });
});
