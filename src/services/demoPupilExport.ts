import type { StudyDataset } from '../models';
import { excludeArchived } from './archive';
import { toCsv, type CsvCell } from './csv';
import { listDemoGazeRecordings } from './demoGaze';
import { buildDemoReferenceImageFiles } from './demoStimuli';
import type { PupilSourceEntry } from './pupilExport';
import { editionsForRecording, listEditionSlots } from './stimulusLibrary';

/*
 * ייצוא העשרה סינתטי במבנה המתועד של Pupil Cloud (שלב 13B), להדגמה בלבד. הקבצים נבנים
 * בקוד מנתוני ההדגמה הסינתטיים: אין בהם מבט אמיתי, והמזהים סינתטיים בעליל. כותרות
 * `sections.csv` אינן מתועדות, ולכן הקובץ כאן מכיל מעבר למזהים רק עמודות זמן משוערות
 * (היישום קורא ממנו רק את `section id` ו-`recording id`).
 *
 * מקרים מכוונים: קיבוע מחוץ לספר, קיבוע ללא מיפוי, קיבוע בשני AOI מקטגוריות שונות
 * (הסגר), תווית "מספר עמוד" (טקסט מודפס אחר), ואי-התאמה בקובץ הסיכומים בהקלטה אחת.
 */

/** חותמת הזמן הבסיסית בננושניות – גדולה מ-2^53, כדי שהקריאה המדויקת תיבדק. */
const BASE_NS = 1_766_210_000_000_000_000n;
const MS = 1_000_000n;

const LABELS = {
  text: { id: 'demo-label-0001-text', name: 'Text' },
  illustration: { id: 'demo-label-0002-illustration', name: 'Illustration' },
  pageNumber: { id: 'demo-label-0003-page-number', name: 'Page number' },
} as const;

const FIXATION_HEADERS = [
  'section id',
  'recording id',
  'fixation id',
  'start timestamp [ns]',
  'end timestamp [ns]',
  'duration [ms]',
  'fixation detected in reference image',
  'fixation x [px]',
  'fixation y [px]',
];
const AOI_FIXATION_HEADERS = ['label id', 'aoi label', 'section id', 'recording id', 'fixation id', 'fixation duration [ms]'];
const AOI_METRICS_HEADERS = [
  'label id',
  'recording id',
  'recording name',
  'aoi label',
  'average fixation duration [ms]',
  'total fixations',
  'time to first fixation [ms]',
  'total fixation duration [ms]',
];
const GAZE_HEADERS = [
  'section id',
  'recording id',
  'timestamp [ns]',
  'gaze detected in reference image',
  'gaze position in reference image x [px]',
  'gaze position in reference image y [px]',
  'fixation id',
];
/** דגימה סינתטית כל 20 ms. */
const GAZE_STEP_MS = 20;
/** משוער: המבנה אינו מתועד. */
const SECTIONS_HEADERS = ['section id', 'recording id', 'section start time [ns]', 'section end time [ns]'];

type Spot = 'text' | 'illustration' | 'page_number' | 'both' | 'page' | 'off' | 'unmapped';

/** רצף הקיבועים של מקטע: מקום ומשך במילישניות. */
const PATTERN: readonly [Spot, number][] = [
  ['text', 240],
  ['illustration', 380],
  ['illustration', 300],
  ['text', 180],
  ['page_number', 120],
  ['page', 160],
  ['off', 220],
  ['unmapped', 200],
  ['illustration', 420],
  ['both', 150],
];

/**
 * מיקום סינתטי בתמונת הייחוס (96 × 60 פיקסלים בהדגמה), לפי הצורות של התמונה הסינתטית:
 * בעברית "שורות" מימין ו"איור" משמאל, ובאנגלית להפך (שיקוף אופקי). קיבוע אחד של "איור"
 * נמצא על ה"שלט" שבתוך האיור, קיבוע "בשני ה-AOI" על הגבול השמאלי של אזור הטקסט, ו"מספר
 * העמוד" בפינה המסומנת – כדי שההשוואה לסיווג המקומי (שלב 16) תראה גם הבדלים. קיבוע מחוץ
 * לספר מקבל קואורדינטות מחוץ לתמונה.
 */
function demoCoordinates(spot: Spot, index: number, recordingIndex: number, language: string): [string, string] {
  const jitter = recordingIndex % 3;
  const spots: Record<Exclude<Spot, 'unmapped'>, [number, number]> = {
    text: index === 0 ? [70.5, 20.25 + jitter] : [74, 29 + jitter],
    illustration: index === 2 ? [12.5, 13 + jitter] : index === 1 ? [24, 20 + jitter] : [30.75, 25.5],
    page_number: [10, 56],
    both: [52, 20],
    page: [49.5, 54],
    off: [120, 70.5],
  };
  const [x, y] = spots[spot === 'unmapped' ? 'off' : spot];
  // אנגלית: "שורות" משמאל – שיקוף של ציר x (רוחב התמונה 96).
  const shown = language === 'english' && spot !== 'off' ? 96 - x : x;
  return [String(shown), String(y)];
}

function entryOf(path: string, bytes: Uint8Array): PupilSourceEntry {
  return { path, size: bytes.byteLength, read: () => Promise.resolve({ ok: true, data: bytes }) };
}

/**
 * תיקיות העשרה סינתטיות: אחת לכל מהדורה (ספר ושפת הדפסה) של הקלטות ההדגמה, עם
 * `fixations.csv`, `gaze.csv`, `aoi_fixations.csv`, `aoi_metrics.csv`, `sections.csv`, ותמונת הייחוס
 * של הכפולה הראשונה (תמונה סינתטית מספריית ההדגמה, לבדיקת ההתאמה לפי גיבוב).
 */
export function buildDemoPupilExport(
  source: StudyDataset,
  /** `false` – העשרה שלא הוגדרו לה AOI ב-Pupil Cloud: קיבועים, מקטעים ותמונה בלבד (שלב 18B). */
  { withAoi = true }: { withAoi?: boolean } = {},
): PupilSourceEntry[] {
  const dataset = excludeArchived(source);
  const encoder = new TextEncoder();
  const byEdition = new Map<string, ReturnType<typeof listDemoGazeRecordings>>();
  for (const entry of listDemoGazeRecordings(dataset)) {
    const edition = editionsForRecording(dataset, entry.recording).preselected;
    if (edition === null) continue;
    const list = byEdition.get(edition.id) ?? [];
    list.push(entry);
    byEdition.set(edition.id, list);
  }

  const entries: PupilSourceEntry[] = [];
  let recordingIndex = 0;
  for (const [editionId, list] of byEdition) {
    const edition = dataset.stimulusEditions.find((entry) => entry.id === editionId);
    if (edition === undefined) continue;
    // קוד המהדורה חוזר בין ספרים, ולכן שם התיקייה כולל גם את הסיפור.
    const folder = `demo_reference_image_mapper_${edition.storyId ?? 'story'}_${edition.editionCode}`;
    const fixations: CsvCell[][] = [];
    const gaze: CsvCell[][] = [];
    const aoi: CsvCell[][] = [];
    const sections: CsvCell[][] = [];
    const metrics = new Map<string, { recording: string; label: (typeof LABELS)[keyof typeof LABELS]; ms: number; count: number }>();
    const addMetric = (recording: string, label: (typeof LABELS)[keyof typeof LABELS], ms: number) => {
      const key = `${recording}|${label.id}`;
      const current = metrics.get(key) ?? { recording, label, ms: 0, count: 0 };
      current.ms += ms;
      current.count += 1;
      metrics.set(key, current);
    };

    for (const entry of list) {
      const recording = entry.recording.pupilCloudId ?? '';
      const sectionId = `demo-section-${String(recordingIndex + 1).padStart(4, '0')}`;
      let clock = BASE_NS + BigInt(recordingIndex) * 600_000n * MS;
      const sectionStart = clock;
      PATTERN.forEach(([spot, ms], index) => {
        // הקלטה אחרונה בכל מהדורה: יותר זמן על האיורים, כדי שהיחסים יהיו שונים.
        const duration = BigInt(ms + (spot === 'illustration' ? (recordingIndex % 3) * 40 : 0));
        const fixationId = String(index + 1);
        const start = clock;
        const end = start + duration * MS;
        const onImage = spot !== 'off' && spot !== 'unmapped';
        const coordinates = spot === 'unmapped' ? ['', ''] : demoCoordinates(spot, index, recordingIndex, edition.printedLanguage);
        fixations.push([
          sectionId,
          recording,
          fixationId,
          start.toString(),
          end.toString(),
          Number(duration),
          onImage ? 'True' : 'False',
          ...coordinates,
        ]);
        // תנועה קטנה סביב הקיבוע, כדי שנקודת המבט תיבדל ממנו על המסך.
        for (let ms = 0; ms < Number(duration); ms += GAZE_STEP_MS) {
          const [x = '', y = ''] = coordinates;
          const drift = ((ms / GAZE_STEP_MS) % 3) - 1;
          gaze.push([
            sectionId,
            recording,
            (start + BigInt(ms) * MS).toString(),
            onImage ? 'True' : 'False',
            x === '' ? '' : String(Number(x) + drift),
            y === '' ? '' : String(Number(y) + drift / 2),
            fixationId,
          ]);
        }
        const inAoi = (label: (typeof LABELS)[keyof typeof LABELS]) => {
          aoi.push([label.id, label.name, sectionId, recording, fixationId, Number(duration)]);
          addMetric(recording, label, Number(duration));
        };
        if (spot === 'text' || spot === 'both') inAoi(LABELS.text);
        if (spot === 'illustration' || spot === 'both') inAoi(LABELS.illustration);
        if (spot === 'page_number') inAoi(LABELS.pageNumber);
        clock = end + 90n * MS;
      });
      sections.push([sectionId, recording, sectionStart.toString(), clock.toString()]);
      recordingIndex += 1;
    }

    const metricsRows: CsvCell[][] = [...metrics.values()].map((entry, index) => {
      // אי-התאמה מכוונת בשורה הראשונה של המהדורה הראשונה.
      const total = entry.ms + (index === 0 && entries.length === 0 ? 40 : 0);
      return [
        entry.label.id,
        entry.recording,
        'DEMO-RECORDING',
        entry.label.name,
        Number((total / entry.count).toFixed(3)),
        entry.count,
        0,
        total,
      ];
    });

    entries.push(
      entryOf(`${folder}/fixations.csv`, encoder.encode(toCsv(FIXATION_HEADERS, fixations))),
      entryOf(`${folder}/gaze.csv`, encoder.encode(toCsv(GAZE_HEADERS, gaze))),
      ...(withAoi
        ? [
            entryOf(`${folder}/aoi_fixations.csv`, encoder.encode(toCsv(AOI_FIXATION_HEADERS, aoi))),
            entryOf(`${folder}/aoi_metrics.csv`, encoder.encode(toCsv(AOI_METRICS_HEADERS, metricsRows))),
          ]
        : []),
      entryOf(`${folder}/sections.csv`, encoder.encode(toCsv(SECTIONS_HEADERS, sections))),
    );
    const firstSpread = listEditionSlots(dataset, editionId).find((slot) => slot.kind === 'spread');
    const [image] =
      firstSpread === undefined ? [] : buildDemoReferenceImageFiles(dataset.stimulusEditions, [firstSpread.current]);
    if (image !== undefined) entries.push(entryOf(`${folder}/reference_image.png`, image.bytes));
  }
  return entries;
}
