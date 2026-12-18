import { ChevronLeft, LogOut } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import type { AuthorizedStudy } from '../../models';
import { DATA_CLASSIFICATION_LABELS, STUDY_ROLE_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { AuthLayout } from './AuthLayout';

interface StudyChooserScreenProps {
  options: readonly AuthorizedStudy[];
}

/** למשתמש הרשאה פעילה ביותר ממחקר אחד. המערכת אינה בוחרת עבורו. */
export function StudyChooserScreen({ options }: StudyChooserScreenProps) {
  const { chooseStudy, signOut } = useAuth();
  return (
    <AuthLayout documentTitle="בחירת מחקר" wide>
      <h1 className="text-lg leading-7 font-semibold text-ink">בחירת מחקר</h1>
      <p className="mt-1 text-sm leading-relaxed text-ink-2">
        לחשבון זה הרשאה בכמה מחקרים. הנתונים של כל מחקר מוצגים בנפרד.
      </p>
      <ul className="mt-5 space-y-2.5">
        {options.map((option) => (
          <li key={option.membershipId}>
            <button
              type="button"
              onClick={() => {
                chooseStudy(option.membershipId);
              }}
              className="flex min-h-14 w-full items-center justify-between gap-3 rounded-lg border border-line-strong bg-surface px-4 py-3 text-start transition-colors duration-150 hover:border-navy-300 hover:bg-surface-hover"
            >
              <span className="min-w-0">
                <span className="block truncate font-semibold text-ink">{option.studyName}</span>
                <span className="mt-0.5 block text-[0.8125rem] text-ink-2">
                  {STUDY_ROLE_LABELS[option.role]}
                  {option.researcherCode ? (
                    <>
                      {' · '}
                      <LtrText mono>{option.researcherCode}</LtrText>
                    </>
                  ) : null}
                  {' · '}
                  {DATA_CLASSIFICATION_LABELS[option.dataOrigin]}
                </span>
              </span>
              <ChevronLeft size={18} className="shrink-0 text-ink-3" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      <Button
        className="mt-5 w-full"
        icon={<LogOut size={17} className="rtl:-scale-x-100" aria-hidden="true" />}
        onClick={() => {
          void signOut();
        }}
      >
        יציאה
      </Button>
    </AuthLayout>
  );
}
