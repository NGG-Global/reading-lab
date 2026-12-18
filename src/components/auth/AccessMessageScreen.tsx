import type { ReactNode } from 'react';
import { cn } from '../../utils/cn';
import { AuthLayout } from './AuthLayout';

type Tone = 'danger' | 'warning' | 'neutral';

const TONE_CLASSES: Record<Tone, string> = {
  danger: 'bg-danger-soft text-danger-ink',
  warning: 'bg-warning-soft text-warning-ink',
  neutral: 'bg-accent-soft text-accent-ink',
};

interface AccessMessageScreenProps {
  documentTitle: string;
  title: string;
  icon: ReactNode;
  tone: Tone;
  children: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
}

/** מסך הודעה מחוץ לממשק המחקר: סמל, כותרת ראשית, הסבר ופעולות. */
export function AccessMessageScreen({
  documentTitle,
  title,
  icon,
  tone,
  children,
  actions,
  footer,
}: AccessMessageScreenProps) {
  return (
    <AuthLayout documentTitle={documentTitle} footer={footer}>
      <div className="flex flex-col items-center text-center">
        <span
          className={cn('flex size-11 items-center justify-center rounded-full', TONE_CLASSES[tone])}
          aria-hidden="true"
        >
          {icon}
        </span>
        <h1 className="mt-4 text-lg leading-7 font-semibold text-ink">{title}</h1>
        <div className="mt-2 space-y-2 text-sm leading-relaxed text-ink-2">{children}</div>
      </div>
      {actions ? <div className="mt-6 flex flex-col gap-2.5">{actions}</div> : null}
    </AuthLayout>
  );
}
