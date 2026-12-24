import type { StudyDataset } from '../models';
import type { PupilExportGroup } from '../services/pupilExport';
import { aoiSet, at } from './fixtures';
import { gazeDataset, type GazeChildFixture } from './gazeFixtures';
import { sha256HexSync } from '../utils/sha256';
import {
  acceptanceRegions,
  APPROVED,
  ENGLISH_PNG,
  HEBREW_PNG,
  placedFixations,
  verificationFor,
  type LocalInput,
  type Place,
} from './localFixtures';
import { BASE_NS, confirmed, pupilState, readGroups, rimFixationsCsv, type NativeFixation } from './pupilFixtures';

/*
 * מערך עומס סינתטי לבדיקות הביצועים של שלב 18E: ילדים בדויים, הקלטה בעברית והקלטה באנגלית
 * לכל אחד, ומקטעים של 250 קיבועים. כל הערכים נוצרים בקוד ואינם מתארים מבט אמיתי.
 */

const SECTION_ROWS = 250;
/** מתחת למגבלת השורות של קובץ אחד. */
const FILE_ROWS = 150_000;
const PATTERN: readonly (readonly [Place, number])[] = [
  ['print', 210],
  ['illustration', 340],
  ['illustration', 280],
  ['outside_all_aois', 120],
  ['off_book', 200],
  ['mapping_missing', 160],
  ['other_print', 90],
  ['print', 260],
  ['ignore', 80],
  ['other_page', 70],
];

export interface LoadFixture {
  dataset: StudyDataset;
  children: GazeChildFixture[];
  groups: PupilExportGroup[];
  input: LocalInput;
  rows: number;
  bytes: number;
}

export async function loadFixture(rows: number, childCount = 25): Promise<LoadFixture> {
  const codes = Array.from({ length: childCount }, (_, index) => String(index + 1).padStart(3, '0'));
  const { dataset: base, children } = gazeDataset(codes);
  const first = at(children, 0);
  const contents = new Map([
    [first.hebrewImageId, HEBREW_PNG],
    [first.englishImageId, ENGLISH_PNG],
  ]);
  const referenceImages = base.referenceImages.map((image) => {
    const bytes = contents.get(image.id);
    return bytes === undefined ? image : { ...image, sha256: sha256HexSync(bytes), byteSize: bytes.byteLength };
  });
  const imageOf = (id: string) => at(referenceImages.filter((image) => image.id === id), 0);
  const dataset: StudyDataset = {
    ...base,
    referenceImages,
    aoiSets: [first.hebrewImageId, first.englishImageId].map((id, index) =>
      aoiSet(`AOI-${String(index)}`, imageOf(id), { ...APPROVED, ...acceptanceRegions(imageOf(id)) }),
    ),
  };

  const sections = Math.ceil(rows / SECTION_ROWS);
  const byLanguage: Record<'he' | 'en', NativeFixation[]> = { he: [], en: [] };
  for (let index = 0; index < sections; index += 1) {
    const child = at(children, Math.floor(index / 2) % children.length);
    const language = index % 2 === 0 ? 'he' : 'en';
    const spots = Array.from({ length: SECTION_ROWS }, (_, row) => at(PATTERN, row % PATTERN.length));
    const list = byLanguage[language];
    for (const row of placedFixations(
      language === 'he' ? child.hebrewRef : child.englishRef,
      `load-section-${String(index).padStart(6, '0')}`,
      spots,
      BASE_NS + BigInt(index) * 100_000_000_000n,
      index * SECTION_ROWS + 1,
    )) {
      list.push(row);
    }
  }
  const files: Record<string, string | Uint8Array> = {};
  let bytes = 0;
  for (const language of ['he', 'en'] as const) {
    const list = byLanguage[language];
    for (let part = 0; part * FILE_ROWS < list.length; part += 1) {
      const folder = `load_${language}_${String(part)}`;
      const text = rimFixationsCsv(list.slice(part * FILE_ROWS, (part + 1) * FILE_ROWS));
      bytes += text.length;
      files[`${folder}/fixations.csv`] = text;
      files[`${folder}/reference_image.png`] = language === 'he' ? HEBREW_PNG : ENGLISH_PNG;
    }
  }
  const groups = await readGroups(files);
  const imageIdOf = (group: PupilExportGroup) => (group.folder.includes('_he_') ? first.hebrewImageId : first.englishImageId);
  return {
    dataset,
    children,
    groups,
    rows: sections * SECTION_ROWS,
    bytes,
    input: {
      pupil: pupilState(groups, Object.fromEntries(groups.map((group) => [group.id, confirmed(imageIdOf(group))]))),
      measurement: {
        source: 'local_aoi',
        verifications: Object.fromEntries(
          groups.map((group) => [group.id, verificationFor(group, imageOf(imageIdOf(group)))]),
        ),
      },
    },
  };
}
