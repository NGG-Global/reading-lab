import type { DataIssueCode, ProtocolDeviationCode, StudyDataset } from '../models';
import { collectProtocolDeviations } from './counterbalancing';
import { validateDataset } from './datasetValidation';
import {
  buildSessionConditionOverview,
  findConditionsMissingRecordings,
} from './sessionConditions';

export interface CodeCount<Code extends string> {
  code: Code;
  count: number;
}

/** סיכום ממצאי בקרת הנתונים, לתצוגה בעמוד הסקירה הכללית. */
export interface DataQualityReport {
  deviations: CodeCount<ProtocolDeviationCode>[];
  /** מספר המפגשים שבהם זוהתה חריגת פרוטוקול אחת לפחות. */
  sessionsWithDeviations: number;
  issues: CodeCount<DataIssueCode>[];
  /** תנאים שהוצגו לילד/ה אך אין להם אף קובץ הקלטה זמין. */
  conditionsMissingRecordings: number;
}

function countByCode<Code extends string>(codes: readonly Code[]): CodeCount<Code>[] {
  const counts = new Map<Code, number>();
  for (const code of codes) {
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return Array.from(counts, ([code, count]) => ({ code, count })).sort(
    (a, b) => b.count - a.count || a.code.localeCompare(b.code),
  );
}

export function computeDataQualityReport(dataset: StudyDataset): DataQualityReport {
  const deviations = collectProtocolDeviations(dataset);
  const conditionsMissingRecordings = dataset.sessions
    .filter((session) => session.status === 'completed')
    .reduce(
      (total, session) =>
        total +
        findConditionsMissingRecordings(
          buildSessionConditionOverview(session, dataset.conditions, dataset.recordings),
        ).length,
      0,
    );

  return {
    deviations: countByCode(deviations.map((deviation) => deviation.code)),
    sessionsWithDeviations: new Set(deviations.map((deviation) => deviation.sessionId)).size,
    issues: countByCode(validateDataset(dataset).map((issue) => issue.code)),
    conditionsMissingRecordings,
  };
}
