import { FolderOpen, Trash2 } from 'lucide-react';
import { useId, type ChangeEvent } from 'react';
import { useSceneVideoBatch } from '../../hooks/useSceneVideoBatch';
import type { SceneBatchCounts, SceneBatchIssue, SceneMatchSummary } from '../../services/sceneVideoBatch';
import { formatNumber } from '../../utils/format';
import { Button } from '../ui/Button';

// מאפייני בחירת תיקייה. אינם חלק מהגדרות הטיפוסים של React, ולכן מועברים כאובייקט.
const DIRECTORY_PICKER_PROPS: Record<string, string> = { webkitdirectory: '', directory: '' };

const PICKER_CLASS =
  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-surface-hover has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent has-disabled:cursor-not-allowed has-disabled:opacity-60';

const ISSUE_LABELS: Record<SceneBatchIssue, string> = {
  too_many_entries: 'נבחרו יותר מדי קבצים. דבר לא נקרא. אפשר לבחור תיקייה קטנה יותר.',
  too_many_folders: 'בתיקייה יותר מ-2,000 תיקיות הקלטה. דבר לא נקרא. אפשר לבחור תיקייה קטנה יותר.',
  nothing_recognised:
    'לא נמצאו בתיקייה קובצי info.json או וידאו סצנה בשם המתועד. יש לבחור את התיקייה שחולצה מהורדת "Timeseries Data + Scene Video".',
};

type CountKey = Exclude<keyof SceneBatchCounts, 'files' | 'infoFolders'>;

const COUNT_LABELS: Record<CountKey, (count: string) => string> = {
  infoTooLarge: (count) => `${count} קובצי info.json גדולים מהמותר ולא נקראו.`,
  infoUnreadable: (count) => `${count} קובצי info.json לא נקראו (קריאה נכשלה או קידוד שאינו UTF-8).`,
  infoInvalid: (count) => `${count} קובצי info.json אינם תקינים או שאין בהם מזהה הקלטה.`,
  infoDuplicate: (count) =>
    `${count} תיקיות עם יותר מקובץ info.json אחד: אין דרך לדעת לאיזו הקלטה שייך הווידאו שבהן, והוא לא שויך.`,
  noSceneVideo: (count) => `${count} תיקיות הקלטה בלי וידאו סצנה (ייתכן שהורדו בפורמט "Timeseries Data" בלבד).`,
  videosWithoutInfo: (count) =>
    `${count} קובצי וידאו סצנה בתיקייה בלי info.json: אין דרך לאמת לאיזו הקלטה הם שייכים, והם לא שויכו.`,
  ignoredVideos: (count) => `${count} קובצי MP4 בשם שאינו השם המתועד של וידאו סצנה לא נבחרו.`,
};

const COUNT_KEYS: readonly CountKey[] = [
  'infoTooLarge',
  'infoUnreadable',
  'infoInvalid',
  'infoDuplicate',
  'noSceneVideo',
  'videosWithoutInfo',
  'ignoredVideos',
];

interface SceneVideoBatchCardProps {
  /** תוצאת השיוך להקלטות המחקר, או `null` כשלא נבחרה תיקייה. */
  summary: SceneMatchSummary | null;
  /** מספר הקטעים בתצוגה הנוכחית של התור שנמצא להם וידאו. */
  inView: number;
}

/**
 * בחירה במקבץ של וידאו הסצנה: תיקיית ההורדה מ-Pupil Cloud נבחרת פעם אחת, וכל קטע בתור
 * מקבל את הווידאו שקובץ ה-info.json שבתיקייתו נושא את מזהה ההקלטה שלו. נקראים רק מזהה
 * ההקלטה ומשכה; שמות התיקיות אינם מוצגים, והווידאו אינו נקרא, אינו מועלה ואינו נשמר.
 */
export function SceneVideoBatchCard({ summary, inView }: SceneVideoBatchCardProps) {
  const { batch, reading, select, clear } = useSceneVideoBatch();
  const folderId = useId();
  const headingId = useId();

  const handleFolder = (event: ChangeEvent<HTMLInputElement>) => {
    const list = [...(event.target.files ?? [])];
    event.target.value = '';
    // ביטול חלון הבחירה אינו משנה דבר.
    if (list.length === 0) return;
    select(list);
  };

  const counts = batch?.counts;
  return (
    <section aria-labelledby={headingId} className="space-y-3 rounded-xl border border-line bg-surface p-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-3xl">
          <h3 id={headingId} className="text-[0.9375rem] font-semibold text-ink">
            וידאו הסצנה מתיקיית ייצוא
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">
            אפשר לבחור פעם אחת את התיקייה שהורדה מ-Pupil Cloud בפורמט &quot;Timeseries Data + Scene
            Video&quot; (אחרי חילוץ קובץ ה-ZIP). כל קטע בתור יוצג עם הווידאו שקובץ ה-info.json שבתיקייתו
            נושא את מזהה ה-Pupil Cloud של הקטע. מהקובץ נקראים רק מזהה ההקלטה ומשכה; שמות התיקיות אינם
            מוצגים, והווידאו מנוגן מהמכשיר, אינו מועלה ואינו נשמר.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={folderId} className={PICKER_CLASS}>
            <FolderOpen size={16} aria-hidden="true" />
            {batch === null ? 'בחירת תיקיית ייצוא' : 'בחירת תיקייה אחרת'}
            <input
              id={folderId}
              type="file"
              multiple
              className="sr-only"
              disabled={reading}
              onChange={handleFolder}
              {...DIRECTORY_PICKER_PROPS}
            />
          </label>
          {batch === null && !reading ? null : (
            <Button variant="ghost" icon={<Trash2 size={15} aria-hidden="true" />} onClick={clear}>
              הסרת התיקייה מהזיכרון
            </Button>
          )}
        </div>
      </div>

      {reading ? (
        <p role="status" className="text-sm text-ink-2">
          קורא את קובצי info.json שבתיקייה…
        </p>
      ) : null}

      {batch !== null && counts !== undefined && !reading ? (
        <div role="status" className="space-y-2 text-sm">
          {batch.issue === null ? (
            <p className="text-ink">
              נקראו {formatNumber(counts.infoFolders)} תיקיות הקלטה. נמצא וידאו ל-{formatNumber(summary?.matched ?? 0)}{' '}
              קטעים במחקר, מהם {formatNumber(inView)} בתצוגה הנוכחית של התור.
            </p>
          ) : (
            <p className="text-danger-ink">{ISSUE_LABELS[batch.issue]}</p>
          )}
          <ul className="list-disc space-y-1 ps-5 text-ink-2">
            {summary !== null && summary.notInStudy > 0 ? (
              <li>
                {formatNumber(summary.notInStudy)} תיקיות של הקלטות שאינן בין ההקלטות הפעילות של מחקר זה (מחקר או
                פרויקט אחר, טרם סונכרנו, או של ילד/ה בארכיון). הן לא שויכו ולא הוצגו.
              </li>
            ) : null}
            {summary !== null && summary.ambiguous > 0 ? (
              <li>
                {formatNumber(summary.ambiguous)} הקלטות שכמה תיקיות מצביעות עליהן, או שמזהה ה-Pupil Cloud שלהן
                משותף לכמה רשומות. לא שויך להן וידאו; אפשר לבחור קובץ ידנית.
              </li>
            ) : null}
            {COUNT_KEYS.filter((key) => counts[key] > 0).map((key) => (
              <li key={key}>{COUNT_LABELS[key](formatNumber(counts[key]))}</li>
            ))}
          </ul>
          <p className="text-xs text-ink-3">
            בחירה חדשה מחליפה את הקודמת. התיקייה נשמרת בזיכרון הדפדפן בלבד עד הסרתה, היציאה מהמערכת,
            החלפת המחקר או טעינה מחדש של הדף.
          </p>
        </div>
      ) : null}
    </section>
  );
}
