import { Database, HardDrive, LogOut } from 'lucide-react';
import { useStudyData } from '../../hooks/useStudyData';
import { useUnsavedGuard } from '../../hooks/useUnsavedGuard';
import { useCapabilities, useWorkspace } from '../../hooks/useWorkspace';
import { accessModeLabel } from '../../services/capabilities';
import { STUDY_ROLE_LABELS } from '../../utils/labels';
import { DataClassificationBadge } from '../DataClassificationBadge';
import { DemoModeBadge } from '../DemoModeBadge';
import { SyncIndicator } from '../sync/SyncIndicator';
import { LtrText } from '../ui/LtrText';

const EXIT_BUTTON_CLASS =
  'inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-md border border-line-strong bg-surface px-2.5 text-sm font-medium text-ink shadow-xs transition-colors duration-150 hover:border-navy-300 hover:bg-surface-hover sm:px-3.5';

interface ExitButtonProps {
  label: string;
  onClick: () => void;
}

/** כפתור יציאה. במסך צר מוצג הסמל בלבד, והתווית נשארת זמינה לקוראי מסך. */
function ExitButton({ label, onClick }: ExitButtonProps) {
  return (
    <button type="button" onClick={onClick} className={EXIT_BUTTON_CLASS}>
      <LogOut size={17} className="rtl:-scale-x-100" aria-hidden="true" />
      <span className="sr-only sm:not-sr-only">{label}</span>
    </button>
  );
}

/** החלק השמאלי של הכותרת העליונה: מקור הנתונים, החשבון המחובר ופעולת היציאה. */
export function WorkspaceHeaderStatus() {
  const workspace = useWorkspace();
  const capabilities = useCapabilities();
  const { hasUnsavedWork } = useStudyData();
  // יציאה מוחקת את הנתונים מהזיכרון; טופס שלא נשמר דורש אישור לפני כן.
  const { guard, dialog } = useUnsavedGuard(hasUnsavedWork);

  if (workspace.kind === 'demo') {
    return (
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <p
          className="hidden h-8 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs text-ink-2 lg:inline-flex"
          title="הנתונים נשמרים בזיכרון הדפדפן בלבד; אין חיבור לשרת או ל-Pupil Cloud"
        >
          <HardDrive size={14} className="text-ink-3" aria-hidden="true" />
          ללא חיבור לשרת
        </p>
        <DemoModeBadge />
        {workspace.onExit ? (
          <ExitButton
            label="יציאה ממצב הדגמה"
            onClick={() => {
              const { onExit } = workspace;
              if (onExit) guard(onExit);
            }}
          />
        ) : null}
        {dialog}
      </div>
    );
  }

  const { study, onSignOut } = workspace;
  return (
    <div className="flex min-w-0 items-center gap-2 md:gap-3">
      <SyncIndicator />
      <section
        aria-label="החשבון המחובר"
        className="hidden max-w-60 min-w-0 shrink border-e border-line pe-3 md:block"
      >
        <p
          className="truncate text-[0.8125rem] leading-5 font-semibold text-ink"
          title={study.studyName}
        >
          {study.studyName}
        </p>
        <p className="flex items-center gap-1.5 text-2xs leading-4 text-ink-2">
          <span>{STUDY_ROLE_LABELS[study.role]}</span>
          <span aria-hidden="true">·</span>
          {study.researcherCode ? (
            <LtrText mono>{study.researcherCode}</LtrText>
          ) : (
            <span>ללא קוד חוקר</span>
          )}
        </p>
      </section>
      <p
        className="hidden h-8 shrink-0 items-center gap-1.5 rounded-md border border-line px-2.5 text-xs text-ink-2 2xl:inline-flex"
        title="הנתונים נקראים ממסד הנתונים המשותף ומוחזקים בזיכרון בלבד עד היציאה"
      >
        <Database size={14} className="text-ink-3" aria-hidden="true" />
        מסד נתונים · {accessModeLabel(capabilities)}
      </p>
      <span className="hidden sm:contents">
        <DataClassificationBadge origin={study.dataOrigin} />
      </span>
      <ExitButton
        label="יציאה"
        onClick={() => {
          guard(onSignOut);
        }}
      />
      {dialog}
    </div>
  );
}
