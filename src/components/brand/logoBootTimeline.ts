import { LOGO_BOOT_ACCENT_LETTERS, LOGO_BOOT_DARK_LETTERS } from './logoBootPaths';

/**
 * רצף אנימציית הפתיחה של הלוגו, כפי שהוגדר בקובץ האנימציה שמסר בעל הפרויקט:
 * 1. קו המתאר של D נמשך ואז מתמלא; 2. העין נפתחת; 3. נקודות נתיב המבט מתחברות
 * מהקטנה אל האישון; 4. האותיות עולות מקו הבסיס; 5. "פעימת מוכנות" מהאישון.
 *
 * כל צעד מכוון לחלק אחד של הלוגו לפי מאפיין `data-boot` שלו, ומופעל ב-Web
 * Animations API. בהעדפת תנועה מופחתת נשארת הופעה הדרגתית קצרה בלבד.
 */
export interface LogoBootStep {
  /** ערך `data-boot` של החלק המונפש. */
  readonly part: string;
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
}

const EASE_OUT = 'cubic-bezier(.16,1,.3,1)';
const EASE_IN_OUT = 'cubic-bezier(.65,0,.35,1)';
const EASE_BACK = 'cubic-bezier(.34,1.56,.64,1)';

/** משך ההופעה ההדרגתית בהעדפת תנועה מופחתת. */
export const LOGO_BOOT_REDUCED_DURATION_MS = 350;

/** מספר האותיות המונפשות (Daniel בלי ה-D, ו-Test). */
export const LOGO_BOOT_LETTER_COUNT =
  LOGO_BOOT_DARK_LETTERS.length + LOGO_BOOT_ACCENT_LETTERS.length;

function step(part: string, keyframes: Keyframe[], options: KeyframeAnimationOptions): LogoBootStep {
  return { part, keyframes, options: { fill: 'both', ...options } };
}

function pop(part: string, delay: number, duration = 280): LogoBootStep {
  return step(part, [{ transform: 'scale(0)' }, { transform: 'scale(1)' }], {
    delay,
    duration,
    easing: EASE_BACK,
  });
}

function draw(part: string, delay: number, duration = 220): LogoBootStep {
  return step(
    part,
    [
      { strokeDasharray: '1 1', strokeDashoffset: 1 },
      { strokeDasharray: '1 1', strokeDashoffset: 0 },
    ],
    { delay, duration, easing: 'ease-out' },
  );
}

/** הצעדים לפי סדר הפעלתם. רשימה חדשה בכל קריאה (ה-API מקבל מערכים ניתנים לשינוי). */
export function buildLogoBootTimeline(reducedMotion: boolean): LogoBootStep[] {
  if (reducedMotion) {
    return [
      step('logo', [{ opacity: 0 }, { opacity: 1 }], {
        duration: LOGO_BOOT_REDUCED_DURATION_MS,
        easing: 'ease-out',
      }),
    ];
  }

  const letters: LogoBootStep[] = [];
  for (let index = 0; index < LOGO_BOOT_LETTER_COUNT; index += 1) {
    const accent = index >= LOGO_BOOT_DARK_LETTERS.length;
    letters.push(
      step(
        `letter-${String(index)}`,
        [
          { transform: 'translateY(230px)', opacity: 0 },
          { transform: 'translateY(0)', opacity: 1 },
        ],
        { delay: 1850 + index * 75 + (accent ? 160 : 0), duration: 620, easing: EASE_OUT },
      ),
    );
  }

  return [
    // 1. קו המתאר נמשך, ואז האות מתמלאת והקו נעלם.
    step(
      'outline',
      [
        { strokeDasharray: '1 1', strokeDashoffset: 1, opacity: 1 },
        { strokeDasharray: '1 1', strokeDashoffset: 0, opacity: 1 },
      ],
      { duration: 750, easing: EASE_IN_OUT },
    ),
    step('outline', [{ opacity: 1 }, { opacity: 0 }], { delay: 800, duration: 250, fill: 'forwards' }),
    step(
      'silhouette',
      [
        { opacity: 0, transform: 'scale(.97)' },
        { opacity: 1, transform: 'scale(1)' },
      ],
      { delay: 450, duration: 450, easing: EASE_OUT },
    ),
    // 2. העין נפתחת.
    step(
      'eye',
      [
        { transform: 'scaleY(0)' },
        { transform: 'scaleY(1.04)', offset: 0.75 },
        { transform: 'scaleY(1)' },
      ],
      { delay: 850, duration: 520, easing: EASE_OUT },
    ),
    // 3. נקודה קטנה, קו, נקודה בינונית, קו, אישון.
    pop('node-0', 1250),
    draw('link-0', 1400),
    pop('node-1', 1560),
    draw('link-1', 1700, 260),
    pop('node-2', 1900, 380),
    // 4. האותיות עולות בזו אחר זו, והנקודה של ה-i נוחתת.
    ...letters,
    step(
      'i-dot',
      [
        { transform: 'translateY(-140px)', opacity: 0 },
        { transform: 'translateY(0)', opacity: 1, offset: 0.7 },
        { transform: 'translateY(-14px)', offset: 0.85 },
        { transform: 'translateY(0)', opacity: 1 },
      ],
      { delay: 2350, duration: 520, easing: 'ease-out' },
    ),
    // 5. פעימת מוכנות מהאישון.
    step(
      'ring',
      [
        { transform: 'scale(1)', opacity: 0.55 },
        { transform: 'scale(2.3)', opacity: 0 },
      ],
      { delay: 3050, duration: 750, easing: 'ease-out', fill: 'forwards' },
    ),
  ];
}

/** הזמן עד לסיום הצעד האחרון, באלפיות שנייה. */
export function logoBootDuration(steps: readonly LogoBootStep[]): number {
  let end = 0;
  for (const { options } of steps) {
    const duration = typeof options.duration === 'number' ? options.duration : 0;
    end = Math.max(end, (options.delay ?? 0) + duration);
  }
  return end;
}
