import type {
  AoiSet,
  GazeCoordinateVerification,
  GazeSectionReview,
  PupilReferenceConfirmation,
  RecordVersions,
  ReferenceImage,
  StudyDataset,
} from '../models';
import { COORDINATE_CHECKS, COORDINATE_CONVENTION, COORDINATE_SOURCE_FORMAT } from '../services/coordinateVerification';
import {
  analyzeGazeImport,
  type GazeAnalysis,
  type MeasurementState,
  type PupilImportState,
} from '../services/gazeImport';
import type { PupilExportGroup } from '../services/pupilExport';
import { encodeRgbPng } from '../services/syntheticImages';
import { sha256HexSync } from '../utils/sha256';
import { aoiSet, at, questionnaire, rectRegion } from './fixtures';
import { canonicalSettings, gazeDataset, type GazeChildFixture } from './gazeFixtures';
import {
  BASE_NS,
  confirmed,
  enrichmentFolder,
  groupByFolder,
  nativeFixations,
  pupilState,
  readGroups,
  type NativeFixation,
  type Spot,
} from './pupilFixtures';

/*
 * מקרה הקבלה של שלב 18B: ייצוא העשרה סינתטי בלי אף קובץ AOI של Pupil Cloud, שתי תמונות
 * ייחוס (PNG אמיתיות של 64 × 40, שנוצרות בקוד) ולכל אחת גרסת AOI מאושרת. הקטגוריה הצפויה
 * של כל קיבוע נקבעת מהקואורדינטות בלבד.
 *
 * עברית: טקסט 1,500 ms, איור 8,500 ms → 0.15. אנגלית: 800 / 9,200 → 0.08.
 * ממוצע 0.115, הפרש 0.07.
 */

function solidPng(red: number, green: number, blue: number): Uint8Array {
  const rgb = new Uint8Array(64 * 40 * 3);
  for (let index = 0; index < rgb.length; index += 3) rgb.set([red, green, blue], index);
  return encodeRgbPng(64, 40, rgb);
}

export const HEBREW_PNG = solidPng(240, 235, 220);
export const ENGLISH_PNG = solidPng(220, 235, 240);

/** האזורים של כל תמונה: איור משמאל, טקסט מימין, שלט בתוך האיור, מספר עמוד ואזור שאינו נספר. */
export function acceptanceRegions(image: ReferenceImage): Pick<AoiSet, 'regions' | 'resolutions'> {
  return {
    regions: [
      rectRegion('R1', 'print', 32, 4, 60, 30, image),
      rectRegion('R2', 'illustration', 2, 4, 30, 30, image),
      rectRegion('R3', 'other_print', 10, 10, 20, 16, image),
      rectRegion('R4', 'ignore', 0, 34, 20, 40, image),
      rectRegion('R5', 'other_page', 40, 34, 60, 40, image),
    ],
    resolutions: [{ regionA: 'R2', regionB: 'R3', winner: 'R3' }],
  };
}

export const APPROVED: Partial<AoiSet> = {
  status: 'approved',
  reviewedBy: 'RA-02',
  reviewedAt: '2026-12-12T10:00:00.000Z',
  approvedBy: 'RA-02',
  approvedAt: '2026-12-12T11:00:00.000Z',
};

/** מקום בתמונה לפי הקטגוריה המקומית הצפויה. */
export const PLACES = {
  print: ['text', '45', '20'],
  illustration: ['illustration', '5', '20'],
  other_print: ['page_number', '15', '12'],
  other_page: ['page', '50', '36'],
  ignore: ['page', '5', '36'],
  outside_all_aois: ['page', '31', '20'],
  off_book: ['off', '-35.0', '980.0'],
  mapping_missing: ['unmapped', '', ''],
  outside_image: ['page', '64', '10'],
} as const satisfies Record<string, readonly [Spot, string, string]>;

export type Place = keyof typeof PLACES;

/** קיבועים של מקטע לפי מקום ומשך. התוויות של Pupil Cloud נכתבות רק אם נבקש את קובץ ה-AOI. */
export function placedFixations(
  recording: string,
  section: string,
  spots: readonly (readonly [Place, number])[],
  startNs: bigint = BASE_NS,
  firstId = 1,
): NativeFixation[] {
  return nativeFixations(recording, section, spots.map(([place, ms]) => [PLACES[place][0], ms] as const), startNs, firstId).map(
    (row, index) => {
      const [, x, y] = PLACES[at(spots, index)[0]];
      return { ...row, x, y };
    },
  );
}

export interface LocalFixture {
  dataset: StudyDataset;
  child: GazeChildFixture;
  hebrewRows: NativeFixation[];
  englishRows: NativeFixation[];
}

export function localFixture(): LocalFixture {
  const { dataset: base, children } = gazeDataset(['007']);
  const child = at(children, 0);
  const contents = new Map([
    [child.hebrewImageId, HEBREW_PNG],
    [child.englishImageId, ENGLISH_PNG],
  ]);
  const referenceImages = base.referenceImages.map((image) => {
    const bytes = contents.get(image.id);
    return bytes === undefined ? image : { ...image, sha256: sha256HexSync(bytes), byteSize: bytes.byteLength };
  });
  const imageOf = (id: string) => at(referenceImages.filter((image) => image.id === id), 0);
  const hebrewImage = imageOf(child.hebrewImageId);
  const englishImage = imageOf(child.englishImageId);
  return {
    dataset: {
      ...base,
      referenceImages,
      aoiSets: [
        aoiSet('AOI-HE-1', hebrewImage, { ...APPROVED, ...acceptanceRegions(hebrewImage) }),
        aoiSet('AOI-EN-1', englishImage, { ...APPROVED, ...acceptanceRegions(englishImage) }),
      ],
      questionnaires: [
        questionnaire('Q-007', child.childId, { status: 'completed', completedOn: '2026-12-02', vocabularyScore: 120 }),
      ],
    },
    child,
    hebrewRows: placedFixations(child.hebrewRef, 'section-he-0001', [
      ['print', 600],
      ['illustration', 5000],
      ['off_book', 250],
      ['print', 900],
      ['illustration', 3500],
      ['mapping_missing', 120],
      ['outside_all_aois', 70],
      ['ignore', 40],
      ['other_print', 30],
      ['other_page', 20],
      ['outside_image', 10],
    ]),
    englishRows: placedFixations(child.englishRef, 'section-en-0001', [
      ['illustration', 9000],
      ['print', 800],
      ['illustration', 200],
    ]),
  };
}

/** הקבצים של שתי ההעשרות: קיבועים ותמונת ייחוס בלבד, בלי קובצי AOI ובלי `sections.csv`. */
export function localExportFiles(
  fixture: Pick<LocalFixture, 'hebrewRows' | 'englishRows'>,
  extra: { withAoi?: boolean; withSections?: boolean } = {},
): Record<string, string | Uint8Array> {
  const omit = [
    ...(extra.withAoi === true ? [] : (['aoi_fixations', 'aoi_metrics'] as const)),
    ...(extra.withSections === true ? [] : (['sections'] as const)),
  ];
  return {
    ...enrichmentFolder('rim_he', fixture.hebrewRows, { referenceMarker: null, omit }),
    'rim_he/reference_image.png': HEBREW_PNG,
    ...enrichmentFolder('rim_en', fixture.englishRows, { referenceMarker: null, omit }),
    'rim_en/reference_image.png': ENGLISH_PNG,
  };
}

export async function localGroups(
  files: Readonly<Record<string, string | Uint8Array>>,
): Promise<{ groups: PupilExportGroup[]; hebrew: PupilExportGroup; english: PupilExportGroup }> {
  const groups = await readGroups(files);
  return { groups, hebrew: groupByFolder(groups, 'rim_he'), english: groupByFolder(groups, 'rim_en') };
}

export function verificationFor(
  group: PupilExportGroup,
  image: ReferenceImage,
  overrides: Partial<GazeCoordinateVerification> = {},
): GazeCoordinateVerification {
  return {
    groupSha256: group.id,
    referenceImageId: image.id,
    libraryImageSha256: image.sha256,
    exportImageSha256: group.referenceImage?.sha256 ?? '',
    imageWidthPx: image.widthPx,
    imageHeightPx: image.heightPx,
    dimensionBasis: group.referenceImage?.sha256 === image.sha256 ? 'content' : 'confirmed_dimensions',
    sourceFormat: COORDINATE_SOURCE_FORMAT,
    convention: COORDINATE_CONVENTION,
    checks: [...COORDINATE_CHECKS],
    knownPoints: { top_left: 'match', top_right: 'no_points', bottom_left: 'no_points', bottom_right: 'match' },
    verifiedBy: 'RA-01',
    verifiedAt: null,
    recordId: null,
    ...overrides,
  };
}

export interface LocalInput {
  pupil: PupilImportState;
  measurement: MeasurementState;
}

/** השיוך והאימות של שתי התיקיות, כפי שחוקר/ת מאשר/ת אותם במסך. */
export function localInput(
  dataset: StudyDataset,
  child: GazeChildFixture,
  loaded: { groups: readonly PupilExportGroup[]; hebrew: PupilExportGroup; english: PupilExportGroup },
): LocalInput {
  const imageOf = (id: string) => at(dataset.referenceImages.filter((image) => image.id === id), 0);
  const confirmations: Record<string, PupilReferenceConfirmation> = {
    [loaded.hebrew.id]: confirmed(child.hebrewImageId),
    [loaded.english.id]: confirmed(child.englishImageId),
  };
  return {
    pupil: pupilState(loaded.groups, confirmations),
    measurement: {
      source: 'local_aoi',
      verifications: {
        [loaded.hebrew.id]: verificationFor(loaded.hebrew, imageOf(child.hebrewImageId)),
        [loaded.english.id]: verificationFor(loaded.english, imageOf(child.englishImageId)),
      },
    },
  };
}

/** אישור כל המקטעים על הטביעה המוצגת, כמו לחיצה על "אישור". */
export function approveAll(analysis: GazeAnalysis): Record<string, GazeSectionReview> {
  return Object.fromEntries(
    analysis.sections.map((section) => [
      section.key,
      { ...section.review, status: 'approved' as const, approvedFingerprint: section.fingerprint, reviewerCode: 'RA-01', persisted: null },
    ]),
  );
}

export function analyzeLocal(
  dataset: StudyDataset,
  input: LocalInput,
  reviews: Readonly<Record<string, GazeSectionReview>> = {},
): GazeAnalysis {
  return analyzeGazeImport(dataset, [], canonicalSettings(), reviews, input.pupil, undefined, input.measurement);
}

/** ניתוח שבו כל המקטעים אושרו על הפרשנות הנוכחית. */
export function analyzeLocalApproved(dataset: StudyDataset, input: LocalInput): GazeAnalysis {
  return analyzeLocal(dataset, input, approveAll(analyzeLocal(dataset, input)));
}

/** גרסה 1 לכל רשומת ניתוח. */
export function versionsOf(dataset: StudyDataset): RecordVersions {
  return Object.fromEntries(
    [
      dataset.analysisRuns,
      dataset.analysisSourceFiles,
      dataset.analysisLabelAssignments,
      dataset.analysisReferenceConfirmations,
      dataset.analysisCoordinateVerifications,
      dataset.analysisAoiVersions,
      dataset.analysisSectionReviews,
      dataset.analysisSessionChoices,
      dataset.analysisExports,
    ].flatMap((list: readonly { id: string }[]) => list.map((record) => [record.id, 1])),
  );
}
