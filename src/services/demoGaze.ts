import type { ChildParticipant, Recording, StudyDataset } from '../models';
import { excludeArchived } from './archive';
import { toCsv, type CsvCell } from './csv';
import { listChildren } from './participants';

/*
 * קובצי מבט סינתטיים להדגמה (שלב 13). הם נבנים בקוד מתוך מערך הנתונים הסינתטי, ושמות
 * העמודות שלהם הם שמות השדות של היישום – לא מבנה הייצוא של Pupil Cloud, שלא אומת. אין
 * בהם מבט אמיתי: המשכים נקבעים בחשבון פשוט, כדי שהתוצאה תהיה צפויה.
 *
 * מקרים מכוונים: קיבוע אחד עם שתי תוויות (הסגר), מקטע אחד שסכומו בקובץ הסיכומים שונה
 * (אי-התאמה בהשוואה), וילד/ה אחד/ת שאין לו/ה קיבועי טקסט בספר האנגלי (אפס אמיתי).
 */

export const DEMO_FIXATION_FILENAME = 'demo_fixations.csv';
export const DEMO_AOI_METRICS_FILENAME = 'demo_aoi_metrics.csv';

const FIXATION_HEADERS = [
  'recording_id',
  'enrichment_id',
  'section_id',
  'fixation_id',
  'start_time',
  'duration',
  'aoi_label',
  'on_reference',
];
const METRICS_HEADERS = ['recording_id', 'enrichment_id', 'section_id', 'aoi_label', 'total_duration'];

/** מספר הילדים בקבצי ההדגמה. */
const DEMO_GAZE_CHILDREN = 4;
const SECTIONS_PER_RECORDING = 2;

interface DemoGazeRecording {
  child: ChildParticipant;
  recording: Recording;
  language: 'hebrew' | 'english';
}

/**
 * הקלטות ההדגמה: ילדים פעילים שבמפגש אחד שלהם יש הקלטה מאומתת בענן גם בתנאי העברית
 * וגם בתנאי האנגלית. נבחרים לפי סדר הקודים, כדי שהתוצאה תהיה יציבה.
 */
export function listDemoGazeRecordings(source: StudyDataset): DemoGazeRecording[] {
  const dataset = excludeArchived(source);
  const result: DemoGazeRecording[] = [];
  const candidates = listChildren(dataset.participants)
    .filter((child) => child.status !== 'withdrawn')
    .sort((a, b) => a.code.localeCompare(b.code, 'en'));
  for (const child of candidates) {
    if (result.length >= DEMO_GAZE_CHILDREN * 2) break;
    for (const session of dataset.sessions.filter((entry) => entry.childId === child.id)) {
      const pick = (language: 'hebrew' | 'english') => {
        const condition = dataset.conditions.find(
          (entry) => entry.sessionId === session.id && entry.type === language && entry.printedLanguage === language,
        );
        return condition === undefined
          ? undefined
          : dataset.recordings.find(
              (entry) =>
                entry.conditionId === condition.id &&
                entry.pupilCloudId !== null &&
                entry.classificationStatus === 'verified' &&
                entry.observedPrintedLanguage === language,
            );
      };
      const hebrew = pick('hebrew');
      const english = pick('english');
      if (hebrew !== undefined && english !== undefined) {
        result.push({ child, recording: hebrew, language: 'hebrew' }, { child, recording: english, language: 'english' });
        break;
      }
    }
  }
  return result;
}

/** קובץ קיבועים וקובץ סיכומי AOI סינתטיים, כטקסט CSV. */
export function buildDemoGazeFiles(dataset: StudyDataset): { fixations: string; aoiMetrics: string } {
  const recordings = listDemoGazeRecordings(dataset);
  const fixationRows: CsvCell[][] = [];
  const metricsRows: CsvCell[][] = [];
  const childIndexes = new Map<string, number>();
  for (const entry of recordings) {
    if (!childIndexes.has(entry.child.id)) childIndexes.set(entry.child.id, childIndexes.size);
  }

  recordings.forEach((entry, recordingIndex) => {
    const ref = entry.recording.pupilCloudId ?? '';
    const enrichment = `demo-enr-${entry.language === 'hebrew' ? 'he' : 'en'}`;
    const childIndex = childIndexes.get(entry.child.id) ?? 0;
    // הילד/ה האחרון/ה בקבצים מסתכל/ת רק על האיורים בספר האנגלי: אפס אמיתי.
    const genuineZero = entry.language === 'english' && childIndex === DEMO_GAZE_CHILDREN - 1;
    let clock = 1000;
    for (let sectionIndex = 0; sectionIndex < SECTIONS_PER_RECORDING; sectionIndex += 1) {
      const sectionId = `spread-${String(sectionIndex + 1)}`;
      const totals = { PRINT: 0, ILLUSTRATION: 0 };
      const fixationsInSection = 6;
      for (let index = 0; index < fixationsInSection; index += 1) {
        const fixationId = String(sectionIndex * 100 + index + 1);
        const duration = 120 + ((recordingIndex * 37 + sectionIndex * 53 + index * 29) % 9) * 20;
        let label = index % 3 === 0 && !genuineZero ? 'PRINT' : 'ILLUSTRATION';
        let onReference = 'true';
        if (index === 4) {
          label = '';
          onReference = 'false';
        } else if (index === 5) {
          label = 'BACKGROUND';
        }
        fixationRows.push([ref, enrichment, sectionId, fixationId, clock, duration, label, onReference]);
        if (label === 'PRINT' || label === 'ILLUSTRATION') totals[label] += duration;
        // קיבוע שסומן גם כטקסט וגם כאיור: שתי שורות לאותו מזהה.
        if (recordingIndex === 0 && sectionIndex === 0 && index === 1) {
          fixationRows.push([ref, enrichment, sectionId, fixationId, clock, duration, 'PRINT', onReference]);
          totals.PRINT += duration;
        }
        clock += duration + 80;
      }
      // פער ללא מיפוי בין הכפולות.
      fixationRows.push([ref, enrichment, sectionId, String(sectionIndex * 100 + 99), clock, 200, '', '']);
      clock += 1500;
      const mismatch = recordingIndex === 1 && sectionIndex === 1 ? 40 : 0;
      metricsRows.push([ref, enrichment, sectionId, 'PRINT', totals.PRINT + mismatch]);
      metricsRows.push([ref, enrichment, sectionId, 'ILLUSTRATION', totals.ILLUSTRATION]);
    }
  });
  return {
    fixations: toCsv(FIXATION_HEADERS, fixationRows),
    aoiMetrics: toCsv(METRICS_HEADERS, metricsRows),
  };
}
