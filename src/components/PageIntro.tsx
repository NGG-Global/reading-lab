import type { ReactNode } from 'react';

interface PageIntroProps {
  children: ReactNode;
}

/** משפט פתיחה קצר המסביר את מטרת העמוד. כותרת העמוד עצמה מוצגת בכותרת העליונה. */
export function PageIntro({ children }: PageIntroProps) {
  return <p className="max-w-3xl text-sm leading-relaxed text-slate-600 md:text-base">{children}</p>;
}
