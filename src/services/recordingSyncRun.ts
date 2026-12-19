import type {
  PupilCloudFailure,
  PupilServiceReason,
  RecordingSyncIssue,
  RecordingSyncRequest,
  RecordingSyncResult,
} from '../models';

/** סיכום הרצת סנכרון בצד השרת, בקשה אחר בקשה. */
export interface SyncRunReport {
  /** `completed` – כל הבקשות נשלחו; `stopped` – ההרצה נעצרה בבקשה שנכשלה או נדחתה. */
  status: 'completed' | 'stopped';
  created: { participants: number; sessions: number; recordings: number };
  /** הקלטות שכבר היו מסונכרנות כשהבקשה הגיעה לשרת (סנכרון חוזר או מקביל). */
  alreadySynced: number;
  /** הקלטות שיש להן הפניה בארכיון: לא נוצרה הפניה חדשה. */
  archivedReferences: number;
  /** הקלטות שהשרת דחה, עם הסיבה. */
  refused: { recordingId: string; issue: RecordingSyncIssue | null }[];
  /** מדוע ההרצה נעצרה: קוד מהשרת, או סיבת כישלון בדפדפן. */
  stopReason: PupilServiceReason | null;
  stopFailure: PupilCloudFailure | null;
  /** הקלטות שנבחרו ולא נשמרו, משום שההרצה נעצרה לפניהן או בבקשה שלהן. */
  notSaved: number;
}

export interface SyncRunDependencies {
  synchronize: (request: RecordingSyncRequest) => Promise<RecordingSyncResult>;
  /** ממיר שגיאה לסיבת כישלון ולקוד מהשרת. */
  describeError: (error: unknown) => {
    failure: PupilCloudFailure;
    reason: PupilServiceReason | null;
  };
  onProgress?: (progress: { sentRecordings: number; totalRecordings: number }) => void;
}

/**
 * שולח את בקשות הסנכרון לפי הסדר, אחת בכל פעם. כל בקשה נשמרת בשרת בטרנזקציה אחת
 * (הכול או כלום); בקשה שנדחתה, התנגשות או תקלה עוצרות את ההרצה, ומה שנשמר עד אז
 * נשאר שמור. חזרה על ההרצה בטוחה: הקלטה שכבר סונכרנה מדולגת בשרת.
 */
export async function runServerSync(
  batches: readonly RecordingSyncRequest[],
  { synchronize, describeError, onProgress }: SyncRunDependencies,
): Promise<SyncRunReport> {
  const totalRecordings = batches.reduce((sum, batch) => sum + batch.recordings.length, 0);
  const report: SyncRunReport = {
    status: 'completed',
    created: { participants: 0, sessions: 0, recordings: 0 },
    alreadySynced: 0,
    archivedReferences: 0,
    refused: [],
    stopReason: null,
    stopFailure: null,
    notSaved: 0,
  };
  let sentRecordings = 0;
  onProgress?.({ sentRecordings, totalRecordings });

  for (const [index, batch] of batches.entries()) {
    let result: RecordingSyncResult;
    try {
      result = await synchronize(batch);
    } catch (error) {
      const { failure, reason } = describeError(error);
      report.status = 'stopped';
      report.stopFailure = failure;
      report.stopReason = reason;
      report.notSaved = totalRecordings - sentRecordings;
      return report;
    }

    if (result.state === 'refused' || result.state === 'conflict') {
      report.status = 'stopped';
      report.stopFailure = result.state === 'conflict' ? 'conflict' : 'refused';
      report.stopReason = result.reason;
      report.refused = result.items
        .filter((item) => item.outcome === 'refused')
        .map((item) => ({ recordingId: item.recordingId, issue: item.issue }));
      report.notSaved = totalRecordings - sentRecordings;
      return report;
    }

    report.created.participants += result.created.participants;
    report.created.sessions += result.created.sessions;
    report.created.recordings += result.created.recordings;
    for (const item of result.items) {
      if (item.outcome === 'already_synced') report.alreadySynced += 1;
      if (item.outcome === 'archived_reference') report.archivedReferences += 1;
    }
    sentRecordings += batch.recordings.length;
    onProgress?.({ sentRecordings, totalRecordings });
    // בקשה נוספת רק אם קיימת; אין השהיה וניסיון חוזר אוטומטי.
    if (index === batches.length - 1) break;
  }
  return report;
}

/** מצב הייבוא כפי שהוא מוצג: טרם התחיל, בעיצומו (עם התקדמות), או הסתיים. */
export type SyncRunState =
  | { status: 'idle' }
  | { status: 'running'; sentRecordings: number; totalRecordings: number }
  | { status: 'done'; report: SyncRunReport };
