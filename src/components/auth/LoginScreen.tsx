import { Eye, EyeOff, FlaskConical, Info, LoaderCircle, LogIn, TriangleAlert } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useAuth } from '../../hooks/useAuth';
import type { SignedOutNotice, SignInFailure } from '../../models';
import { SIGN_IN_FAILURE_MESSAGES } from '../../utils/labels';
import { BrandLogo } from '../brand/BrandLogo';
import { Button } from '../ui/Button';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { AuthLayout } from './AuthLayout';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const NOTICE_TEXT: Record<SignedOutNotice, string> = {
  signed_out: 'יצאת מהמערכת. נתוני המחקר נמחקו מזיכרון הדפדפן.',
  session_expired:
    'פג תוקף ההתחברות, ונתוני המחקר נמחקו מזיכרון הדפדפן. כדי להמשיך יש להתחבר מחדש.',
};

interface FieldErrors {
  email?: string;
  password?: string;
}

function validate(email: string, password: string): FieldErrors {
  const errors: FieldErrors = {};
  if (email.trim() === '') errors.email = 'יש להזין כתובת דוא״ל.';
  else if (!EMAIL_PATTERN.test(email.trim())) errors.email = 'כתובת הדוא״ל אינה תקינה.';
  if (password === '') errors.password = 'יש להזין סיסמה.';
  return errors;
}

interface LoginScreenProps {
  notice: SignedOutNotice | null;
}

/**
 * מסך הכניסה. כניסה בדוא״ל וסיסמה בלבד; אין הרשמה עצמית ואין איפוס סיסמה מתוך
 * המערכת – משתמשים נוצרים על ידי מנהל/ת הפרויקט. הודעות הכישלון כלליות.
 */
export function LoginScreen({ notice }: LoginScreenProps) {
  const { signIn, enterDemo } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<SignInFailure | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    const nextErrors = validate(email, password);
    setErrors(nextErrors);
    setFailure(null);
    if (nextErrors.email) {
      emailRef.current?.focus();
      return;
    }
    if (nextErrors.password) {
      passwordRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    let result: SignInFailure | null;
    try {
      result = await signIn(email.trim(), password);
    } catch {
      result = 'unavailable';
    }
    // בכניסה מוצלחת המסך מוסר; בכישלון הסיסמה נמחקת מהטופס.
    if (result !== null) {
      setIsSubmitting(false);
      setFailure(result);
      setPassword('');
      passwordRef.current?.focus();
    }
  };

  return (
    <AuthLayout
      documentTitle="כניסה"
      showLogo={false}
      footer={
        <>
          <p>הגישה למערכת ניתנת על ידי מנהל/ת המחקר בלבד. אין הרשמה עצמית.</p>
          <p>
            גרסה <LtrText>{__APP_VERSION__}</LtrText>
          </p>
        </>
      }
    >
      <div className="text-center">
        <h1 className="flex justify-center">
          <BrandLogo variant="full" className="h-8 sm:h-9" />
        </h1>
        <p className="mt-3 text-[0.9375rem] leading-6 text-ink-2">
          מערכת לניהול מחקר קריאה משותפת
        </p>
      </div>

      {notice ? (
        <p
          role="status"
          className="mt-6 flex items-start gap-2 rounded-md border border-line bg-info-soft px-3 py-2.5 text-[0.8125rem] leading-5 text-info-ink"
        >
          <Info size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{NOTICE_TEXT[notice]}</span>
        </p>
      ) : null}

      <form
        noValidate
        aria-label="כניסה למערכת"
        aria-busy={isSubmitting}
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="mt-6 space-y-4"
      >
        <Field label="דוא״ל" error={errors.email}>
          {(control) => (
            <input
              {...control}
              ref={emailRef}
              type="email"
              dir="ltr"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              readOnly={isSubmitting}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              className={`${INPUT_CLASS} text-start`}
            />
          )}
        </Field>

        <Field label="סיסמה" error={errors.password}>
          {(control) => (
            <div className="relative">
              <input
                {...control}
                ref={passwordRef}
                type={isPasswordVisible ? 'text' : 'password'}
                dir="ltr"
                autoComplete="current-password"
                autoCapitalize="none"
                spellCheck={false}
                required
                readOnly={isSubmitting}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                }}
                className={`${INPUT_CLASS} pe-12 text-start`}
              />
              <button
                type="button"
                aria-label={isPasswordVisible ? 'הסתרת הסיסמה' : 'הצגת הסיסמה'}
                aria-pressed={isPasswordVisible}
                aria-controls={control.id}
                disabled={isSubmitting}
                onClick={() => {
                  setIsPasswordVisible((visible) => !visible);
                }}
                className="absolute inset-y-0 start-1 my-auto flex size-10 items-center justify-center rounded-md text-ink-3 hover:bg-surface-hover hover:text-ink disabled:text-ink-3"
              >
                {isPasswordVisible ? (
                  <EyeOff size={18} aria-hidden="true" />
                ) : (
                  <Eye size={18} aria-hidden="true" />
                )}
              </button>
            </div>
          )}
        </Field>

        {failure ? (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-md border border-danger-line bg-danger-soft px-3 py-2.5 text-sm leading-5 text-danger-ink"
          >
            <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{SIGN_IN_FAILURE_MESSAGES[failure]}</span>
          </p>
        ) : null}

        <Button
          type="submit"
          variant="primary"
          className="w-full"
          disabled={isSubmitting}
          icon={
            isSubmitting ? (
              <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />
            ) : (
              <LogIn size={18} className="rtl:-scale-x-100" aria-hidden="true" />
            )
          }
        >
          {isSubmitting ? 'מתבצעת כניסה…' : 'כניסה'}
        </Button>
      </form>

      <div className="mt-6 border-t border-line pt-5">
        <Button
          variant="ghost"
          className="w-full"
          disabled={isSubmitting}
          icon={<FlaskConical size={17} aria-hidden="true" />}
          onClick={enterDemo}
        >
          המשך במצב הדגמה
        </Button>
        <p className="mt-1.5 text-center text-xs leading-relaxed text-ink-3">
          נתונים סינתטיים בלבד, בזיכרון הדפדפן וללא חיבור למסד הנתונים.
        </p>
      </div>
    </AuthLayout>
  );
}
