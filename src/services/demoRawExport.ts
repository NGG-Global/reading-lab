import type { StudyDataset } from '../models';
import { excludeArchived } from './archive';
import { toCsv, type CsvCell } from './csv';
import { listDemoGazeRecordings } from './demoGaze';
import type { PupilSourceEntry } from './pupilExport';

/**
 * ייצוא הקלטה גולמי סינתטי (הדגמה בלבד), לפי הכותרות המתועדות של "Timeseries Data"
 * (docs/pupil-cloud-export-formats.md). הערכים חסרי משמעות ואינם משמשים לחישוב.
 */

const RECORDINGS = 4;
const SAMPLES = 40;
const BASE_NS = 1_766_000_000_000_000_000n;
const STEP_NS = 5_000_000n;

const FIXATION_HEADERS = [
  'section id',
  'recording id',
  'fixation id',
  'start timestamp [ns]',
  'end timestamp [ns]',
  'duration [ms]',
  'fixation x [px]',
  'fixation y [px]',
  'azimuth [deg]',
  'elevation [deg]',
];
const GAZE_HEADERS = [
  'section id',
  'recording id',
  'timestamp [ns]',
  'gaze x [px]',
  'gaze y [px]',
  'worn',
  'fixation id',
  'blink id',
  'azimuth [deg]',
  'elevation [deg]',
];

function entryOf(path: string, headers: readonly string[], rows: readonly CsvCell[][]): PupilSourceEntry {
  const data = new TextEncoder().encode(toCsv(headers, rows));
  return { path, size: data.byteLength, read: () => Promise.resolve({ ok: true, data }) };
}

const BLINK_HEADERS = ['section id', 'recording id', 'blink id', 'start timestamp [ns]', 'end timestamp [ns]', 'duration [ms]'];
const SACCADE_HEADERS = [
  'section id',
  'recording id',
  'saccade id',
  'start timestamp [ns]',
  'end timestamp [ns]',
  'duration [ms]',
  'amplitude [px]',
  'amplitude [deg]',
  'mean velocity [px/s]',
  'peak velocity [px/s]',
];
const EVENT_HEADERS = ['recording id', 'timestamp [ns]', 'name', 'type'];
const WORLD_HEADERS = ['section id', 'recording id', 'timestamp [ns]'];

/** ייצוא "Timeseries Data" סינתטי של הקלטה אחת, בלי וידאו, במבנה התיקיות המתועד. */
export function buildDemoTimeseries(ref: string, index: number): PupilSourceEntry[] {
  const section = `demo-raw-section-${String(index + 1).padStart(4, '0')}`;
  const start = BASE_NS + BigInt(index) * 600_000_000_000n;
  const at = (sample: number) => String(start + BigInt(sample) * STEP_NS);
  const folder = `demo_timeseries_${String(index + 1)}`;
  return [
    entryOf(`${folder}/fixations.csv`, FIXATION_HEADERS, [
      [section, ref, '1', at(0), at(20), '100', '800', '600', '0', '0'],
      [section, ref, '2', at(21), at(39), '90', '820', '610', '1', '0'],
    ]),
    entryOf(
      `${folder}/gaze.csv`,
      GAZE_HEADERS,
      Array.from({ length: SAMPLES }, (_, sample) => [section, ref, at(sample), '800', '600', '1.0', sample <= 20 ? '1' : '2', '', '0', '0']),
    ),
    entryOf(`${folder}/blinks.csv`, BLINK_HEADERS, [[section, ref, '1', at(40), at(60), '100']]),
    entryOf(`${folder}/saccades.csv`, SACCADE_HEADERS, [[section, ref, '1', at(20), at(21), '5', '22.4', '1.4', '4480', '5100']]),
    entryOf(`${folder}/events.csv`, EVENT_HEADERS, [
      [ref, at(0), 'recording.begin', 'recording'],
      [ref, at(60), 'recording.end', 'recording'],
    ]),
    entryOf(`${folder}/world_timestamps.csv`, WORLD_HEADERS, Array.from({ length: 10 }, (_, frame) => [section, ref, at(frame * 6)])),
  ];
}

/** קבצים גולמיים לארבע הקלטות ההדגמה הראשונות. לשאר אין קובץ, כך שמוצג גם מצב "חסר". */
export function buildDemoRawExport(source: StudyDataset): PupilSourceEntry[] {
  return listDemoGazeRecordings(excludeArchived(source))
    .slice(0, RECORDINGS)
    .flatMap(({ recording }, index) => buildDemoTimeseries(recording.pupilCloudId ?? '', index).slice(0, 2));
}
