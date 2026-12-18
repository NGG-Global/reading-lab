import { useId } from 'react';
import { cn } from '../../utils/cn';

interface ScanpathMotifProps {
  className?: string;
}

/**
 * איור מופשט למצבים ריקים: נקודות קיבוע, נתיב מבט דק וטבעות מיקוד על רשת נקודות.
 * דקורטיבי בלבד, בגוונים מעומעמים וללא צירים או ערכים – כדי שלא ייראה כנתוני מחקר.
 */
export function ScanpathMotif({ className }: ScanpathMotifProps) {
  // מזהים ייחודיים, כדי שכמה איורים באותו עמוד לא יתנגשו.
  const uid = useId();
  const dots = `${uid}-dots`;
  const fade = `${uid}-fade`;
  const mask = `${uid}-mask`;
  return (
    <svg viewBox="0 0 160 96" className={cn('h-24 w-auto', className)} aria-hidden="true">
      <defs>
        <pattern id={dots} width="12" height="12" patternUnits="userSpaceOnUse">
          <circle cx="6" cy="6" r="0.9" fill="var(--color-navy-200)" />
        </pattern>
        <radialGradient id={fade} cx="50%" cy="50%" r="55%">
          <stop offset="55%" stopColor="#fff" stopOpacity="1" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
        <mask id={mask}>
          <rect width="160" height="96" fill={`url(#${fade})`} />
        </mask>
      </defs>
      <rect width="160" height="96" fill={`url(#${dots})`} mask={`url(#${mask})`} />
      <circle cx="108" cy="40" r="22" fill="none" stroke="var(--color-teal-100)" strokeWidth="1" />
      <circle cx="108" cy="40" r="14" fill="none" stroke="var(--color-teal-200)" strokeWidth="1" />
      <path
        d="M34 62 L58 56 L72 66 L108 40"
        fill="none"
        stroke="var(--color-navy-300)"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray="0.5 3.5"
      />
      <circle cx="34" cy="62" r="3" fill="var(--color-navy-300)" />
      <circle cx="58" cy="56" r="3.5" fill="var(--color-navy-300)" />
      <circle cx="72" cy="66" r="3" fill="var(--color-navy-300)" />
      <circle cx="108" cy="40" r="6" fill="var(--color-teal-400)" />
    </svg>
  );
}
