import type { PupilCloudRecordingCandidate, StudyDataset } from '../models';
import { excludeArchived } from './archive';
import { listChildren } from './participants';
import { buildRecordingRows } from './recordingTable';

/** הקידומת של כל מזהה סינתטי, כדי שלא ניתן יהיה לטעות בו כמזהה אמיתי. */
const DEMO_CLOUD_PREFIX = 'demo-cloud-';

function demoCloudId(index: number): string {
  return `${DEMO_CLOUD_PREFIX}${String(index).padStart(4, '0')}`;
}

/** משך סינתטי קבוע (בשניות), שונה מכל הקלטה קיימת באותו תנאי. */
function syntheticDuration(index: number): number {
  return 240 + ((index * 37) % 180);
}

/**
 * רשימת הקלטות סינתטית למצב ההדגמה בלבד, הנגזרת מנתוני ההדגמה באופן דטרמיניסטי.
 * הרשימה כוללת דוגמה לכל מצב בתצוגה המקדימה: הקלטות מקושרות, הקלטות חדשות לתנאים
 * ללא קובץ זמין, כפילויות, נבדק שאינו במחקר, קודים עמומים (סיומת תאומים, אפסים
 * מובילים, אותיות קטנות) וסתירה בפרטי הקלטה מקושרת.
 *
 * אין כאן נתוני מבט וכל הערכים סינתטיים. אסור להשתמש בפונקציה מחוץ למצב ההדגמה.
 */
export function buildDemoCloudListing(source: StudyDataset): PupilCloudRecordingCandidate[] {
  const dataset = excludeArchived(source);
  const children = listChildren(dataset.participants);
  // ללא נבדקים אין ממה לבנות רשימה, וגם לא דוגמאות לקודים עמומים.
  if (children.length === 0) return [];
  const rows = buildRecordingRows(dataset);
  const listing: PupilCloudRecordingCandidate[] = [];
  let counter = 0;
  const nextId = () => demoCloudId((counter += 1));

  // הקלטות שכבר מקושרות: אותם פרטים כמו במחקר. לאחת מהן משך שונה – סתירה לבדיקה.
  const linkedRows = rows.filter((row) => row.kind === 'recording' && row.pupilCloudId !== null);
  linkedRows.forEach((row, index) => {
    if (row.pupilCloudId === null) return;
    const isConflict = index === 2 && row.durationSeconds !== null;
    listing.push({
      cloudId: row.pupilCloudId,
      participantLabel: row.participantCode,
      recordedOn: row.experimentDate,
      conditionType: row.conditionType,
      durationSeconds:
        isConflict && row.durationSeconds !== null ? row.durationSeconds + 42 : row.durationSeconds,
    });
  });

  // הקלטות חדשות: לכל תנאי שהוצג ואין לו קובץ זמין, כאשר תאריך המפגש ידוע.
  const missingRows = rows.filter((row) => row.kind === 'missing' && row.experimentDate !== null);
  for (const row of missingRows) {
    listing.push({
      cloudId: nextId(),
      participantLabel: row.participantCode,
      recordedOn: row.experimentDate,
      conditionType: row.conditionType,
      durationSeconds: syntheticDuration(counter),
    });
  }

  // כפילות ברשימה עצמה: אותה הקלטה מופיעה פעמיים.
  const firstNew = listing.find((candidate) => candidate.cloudId.startsWith(DEMO_CLOUD_PREFIX));
  if (firstNew) listing.push({ ...firstNew });

  // הקלטה שתועדה במחקר ללא מזהה ענן: אותו תנאי ואותו משך – כפילות אפשרית.
  const unlinked = rows.find(
    (row) =>
      row.kind === 'recording' &&
      row.pupilCloudId === null &&
      row.durationSeconds !== null &&
      row.experimentDate !== null,
  );
  if (unlinked) {
    listing.push({
      cloudId: nextId(),
      participantLabel: unlinked.participantCode,
      recordedOn: unlinked.experimentDate,
      conditionType: unlinked.conditionType,
      durationSeconds: unlinked.durationSeconds,
    });
  }

  const sample = rows.find((row) => row.kind === 'recording' && row.experimentDate !== null);
  const base = {
    recordedOn: sample?.experimentDate ?? null,
    conditionType: sample?.conditionType ?? null,
  };

  // נבדק שאינו רשום במחקר.
  listing.push({ cloudId: nextId(), participantLabel: '999', ...base, durationSeconds: 301 });

  // תווית ללא סיומת, כאשר במחקר יש תאומים עם סיומת.
  const twin = children.find((child) => /^\d+[A-Za-z]$/.test(child.code));
  if (twin) {
    const digits = twin.code.slice(0, -1);
    listing.push({ cloudId: nextId(), participantLabel: digits, ...base, durationSeconds: 287 });
    // אותו קוד באותיות קטנות.
    listing.push({
      cloudId: nextId(),
      participantLabel: twin.code.toLowerCase(),
      ...base,
      durationSeconds: 264,
    });
  }

  // קוד ללא האפסים המובילים.
  const padded = children.find((child) => /^0+\d+$/.test(child.code));
  if (padded) {
    listing.push({
      cloudId: nextId(),
      participantLabel: padded.code.replace(/^0+/, ''),
      ...base,
      durationSeconds: 318,
    });
  }

  // קוד מדויק, אך אין מפגש בתאריך ההקלטה.
  if (sample) {
    listing.push({
      cloudId: nextId(),
      participantLabel: sample.participantCode,
      recordedOn: '2020-01-01',
      conditionType: sample.conditionType,
      durationSeconds: 296,
    });
  }

  return listing;
}
