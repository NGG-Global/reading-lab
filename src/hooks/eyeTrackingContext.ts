import { createContext } from 'react';
import type { ResearchFile, ResearchFileFailure } from '../models';
import type { FixationColumnId, RecordingStarts } from '../services/fixationColumns';
import type { FixationFilters, FixationSort } from '../services/fixationQuery';
import type { RawReadFailure, RawSamples } from '../services/rawEyeTracking';

export type ExplorerTab = 'fixations' | 'replay' | 'mapping' | 'raw' | 'regions' | 'quality' | 'export';

/** קריאה של קובץ גולמי: בתהליך, נכשלה, או אין. `share` – החלק שנקרא, 0 עד 1. */
export type RawLoadState =
  | { status: 'idle' }
  | { status: 'loading'; share: number }
  | { status: 'failed'; reason: RawReadFailure | null; failure: ResearchFileFailure | null };

/**
 * מצב העמוד "נתוני מבט", בזיכרון בלבד ומעל לעמודים. שייך לממשק המחקר, ולכן נמחק ביציאה,
 * בהחלפת מחקר ובטעינה מחדש. דבר ממנו אינו מופיע בכתובת ואינו נשמר בדפדפן.
 */
export interface EyeTrackingValue {
  tab: ExplorerTab;
  setTab: (tab: ExplorerTab) => void;
  /** ההקלטה שבלשונית "וידאו וספר". `null` – הראשונה שיש בה קיבועים עם מיקום מאומת. */
  replayRecordingId: string | null;
  setReplayRecordingId: (recordingId: string) => void;
  filters: FixationFilters;
  setFilters: (filters: FixationFilters) => void;
  sort: FixationSort | null;
  setSort: (sort: FixationSort | null) => void;
  columns: readonly FixationColumnId[];
  setColumns: (columns: readonly FixationColumnId[]) => void;
  /** הנתונים הגולמיים הפתוחים: הקלטה אחת בכל פעם, כדי להגביל את הזיכרון. */
  raw: RawSamples | null;
  rawLoad: RawLoadState;
  openRaw: (file: ResearchFile) => void;
  cancelRaw: () => void;
  closeRaw: () => void;
  /** זמני ההתחלה שנקראו מקובצי האירועים, לפי מזהה ההקלטה שבקבצים. */
  starts: RecordingStarts;
  /** קורא קובצי אירועים. מחזיר כמה מהם לא נתנו זמן התחלה חד-משמעי. */
  loadStarts: (files: readonly ResearchFile[]) => Promise<number>;
}

export const EyeTrackingContext = createContext<EyeTrackingValue | null>(null);
