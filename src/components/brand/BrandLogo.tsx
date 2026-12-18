import { cn } from '../../utils/cn';
import {
  LOGO_COLORS,
  LOGO_MARK_PATH,
  LOGO_SCANPATH_PATH,
  LOGO_VIEWBOX,
  LOGO_WORD_ACCENT_PATH,
  LOGO_WORD_DARK_PATH,
} from './logoPaths';

interface BrandLogoProps {
  /** `full` – הלוגו המלא; `mark` – האות D עם העין בלבד. */
  variant: 'full' | 'mark';
  /** גובה נקבע ב-className (למשל `h-7`); הרוחב נגזר מהפרופורציות המקוריות. */
  className?: string;
  /** כאשר הלוגו מופיע לצד שם המוצר בטקסט, יש להסתירו מקוראי מסך. */
  decorative?: boolean;
}

/** הלוגו של Daniel Test, כווקטור – חד בכל גודל, בצבעים ובפרופורציות המקוריים. */
export function BrandLogo({ variant, className, decorative = false }: BrandLogoProps) {
  const width = variant === 'full' ? LOGO_VIEWBOX.width : LOGO_VIEWBOX.markWidth;
  const a11y = decorative
    ? ({ 'aria-hidden': true } as const)
    : ({ role: 'img', 'aria-label': 'Daniel Test' } as const);

  return (
    <svg
      viewBox={`0 0 ${width} ${LOGO_VIEWBOX.height}`}
      className={cn('block w-auto shrink-0', className)}
      focusable="false"
      {...a11y}
    >
      <path
        fill={LOGO_COLORS.navy}
        fillRule="evenodd"
        d={variant === 'full' ? LOGO_MARK_PATH + LOGO_WORD_DARK_PATH : LOGO_MARK_PATH}
      />
      <path fill={LOGO_COLORS.tealMark} d={LOGO_SCANPATH_PATH} />
      {variant === 'full' ? (
        <path fill={LOGO_COLORS.tealWord} fillRule="evenodd" d={LOGO_WORD_ACCENT_PATH} />
      ) : null}
    </svg>
  );
}
