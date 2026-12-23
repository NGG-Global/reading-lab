import type { AoiCategory, AoiOverlapResolution, AoiPoint, AoiRegion, AoiSet, IsoDate, ReferenceImage, StimulusEdition } from '../models';
import { addDays } from '../utils/dates';
import { aoiGeometrySha256, buildRegion } from './aoiGeometry';

/*
 * הגדרות AOI סינתטיות להדגמה (שלב 16), על תמונות ההדגמה של ספריית הגירויים. האזורים
 * תואמים את הצורות שבתמונות הסינתטיות (`buildSyntheticReferencePng`): פס "שורות"
 * (טקסט הסיפור), מלבן "איור", ונקודות הסימון בפינה (כאן – שטח שאינו נספר). אין בהם
 * דבר מספר אמיתי.
 */

export interface DemoAoiScenarios {
  /**
   * המקום ברצף במהדורה העברית הראשונה: גרסה מאושרת, וטיוטה חדשה שמבוססת עליה. בשאר
   * המהדורות של הספרים: גרסה מאושרת בלבד, לכפולה הראשונה.
   */
  approvedWithDraft: number;
  /** טיוטה עם חפיפה בין טקסט לאיור שלא הוכרעה. */
  unresolvedOverlap: number;
  /** גרסה נבדקת שממתינה לאישור. */
  reviewed: number;
}

interface RegionSpec {
  category: AoiCategory;
  points: AoiPoint[];
  polygon?: boolean;
}

function rectangle(category: AoiCategory, x0: number, y0: number, x1: number, y1: number): RegionSpec {
  return { category, points: [{ x: x0, y: y0 }, { x: x1, y: y1 }] };
}

/** ההזזה האנכית של ה"איור" בתמונה הסינתטית, לפי המקום ברצף. */
function pictureShift(sequence: number): number {
  return (sequence * 5) % 14;
}

export function buildDemoAoiSets(
  context: {
    referenceDate: IsoDate;
    stimulusEditions: readonly StimulusEdition[];
    referenceImages: readonly ReferenceImage[];
    idOf: (prefix: string, index: number, width: number) => string;
  },
  scenarios: DemoAoiScenarios,
): AoiSet[] {
  // המהדורה העברית הראשונה: "שורות" מימין (x 54–90), "איור" משמאל (x 4–44).
  const edition = context.stimulusEditions.find((entry) => entry.printedLanguage === 'hebrew');
  if (edition === undefined) return [];
  const imageAt = (sequence: number) =>
    context.referenceImages.find(
      (image) => image.editionId === edition.id && image.sequence === sequence && image.revision === 1,
    );
  const sets: AoiSet[] = [];
  const at = (daysBefore: number, hour: number) =>
    `${addDays(context.referenceDate, -daysBefore)}T${String(hour).padStart(2, '0')}:00:00.000Z`;

  const add = (
    image: ReferenceImage,
    specs: readonly (RegionSpec & { id: string })[],
    resolutions: AoiOverlapResolution[],
    fields: Pick<AoiSet, 'status' | 'versionNumber' | 'basedOnSetId' | 'createdBy' | 'createdAt' | 'editedBy' | 'editedAt' | 'reviewedBy' | 'reviewedAt' | 'approvedBy' | 'approvedAt'>,
  ): AoiSet => {
    const regions: AoiRegion[] = specs.map((spec) =>
      buildRegion(spec.id, spec.category, spec.polygon === true ? 'polygon' : 'rectangle', spec.points, image.widthPx, image.heightPx),
    );
    const set: AoiSet = {
      id: context.idOf('AOI', sets.length + 1, 5),
      referenceImageId: image.id,
      imageSha256: image.sha256,
      imageWidthPx: image.widthPx,
      imageHeightPx: image.heightPx,
      regions,
      resolutions,
      geometrySha256: aoiGeometrySha256({
        imageSha256: image.sha256,
        imageWidthPx: image.widthPx,
        imageHeightPx: image.heightPx,
        regions,
        resolutions,
      }),
      supersededBySetId: null,
      supersededAt: null,
      archivedOn: null,
      ...fields,
    };
    sets.push(set);
    return set;
  };

  const approvedImage = imageAt(scenarios.approvedWithDraft);
  if (approvedImage !== undefined) {
    const shift = pictureShift(scenarios.approvedWithDraft);
    const print = rectangle('print', 52, 6, 92, 49);
    const picture = rectangle('illustration', 2, 4 + shift, 46, 32 + shift);
    // "שלט" בתוך האיור: טקסט שמשולב באיור, שגובר על האיור בשטח המשותף.
    const sign = rectangle('other_print', 8, 10 + shift, 20, 16 + shift);
    const marker = rectangle('ignore', 0, 52, 36, 60);
    const approved = add(
      approvedImage,
      [
        { id: 'R1', ...print },
        { id: 'R2', ...picture },
        { id: 'R3', ...sign },
        { id: 'R4', ...marker },
      ],
      [{ regionA: 'R2', regionB: 'R3', winner: 'R3' }],
      {
        status: 'approved',
        versionNumber: 1,
        basedOnSetId: null,
        createdBy: 'RA-01',
        createdAt: at(12, 9),
        editedBy: 'RA-01',
        editedAt: at(12, 10),
        reviewedBy: 'RA-02',
        reviewedAt: at(11, 11),
        approvedBy: 'RA-03',
        approvedAt: at(10, 12),
      },
    );
    // טיוטה חדשה: טקסט הסיפור כמצולע צמוד יותר, במקום המלבן (R1 נמחק, R5 חדש).
    add(
      approvedImage,
      [
        { id: 'R2', ...picture },
        { id: 'R3', ...sign },
        { id: 'R4', ...marker },
        {
          id: 'R5',
          category: 'print',
          polygon: true,
          points: [
            { x: 53, y: 7 },
            { x: 91, y: 7 },
            { x: 91, y: 48 },
            { x: 55, y: 48 },
            { x: 53, y: 46 },
          ],
        },
      ],
      [{ regionA: 'R2', regionB: 'R3', winner: 'R3' }],
      {
        status: 'draft',
        versionNumber: 2,
        basedOnSetId: approved.id,
        createdBy: 'RA-02',
        createdAt: at(3, 9),
        editedBy: 'RA-02',
        editedAt: at(3, 10),
        reviewedBy: null,
        reviewedAt: null,
        approvedBy: null,
        approvedAt: null,
      },
    );
  }

  const overlapImage = imageAt(scenarios.unresolvedOverlap);
  if (overlapImage !== undefined) {
    const shift = pictureShift(scenarios.unresolvedOverlap);
    add(
      overlapImage,
      [
        { id: 'R1', ...rectangle('print', 52, 6, 92, 49) },
        // האיור שורטט רחב מדי ונכנס לשטח הטקסט: נדרשת הכרעה לפני בדיקה.
        { id: 'R2', ...rectangle('illustration', 2, 4 + shift, 60, 32 + shift) },
      ],
      [],
      {
        status: 'draft',
        versionNumber: 1,
        basedOnSetId: null,
        createdBy: 'RA-01',
        createdAt: at(2, 9),
        editedBy: 'RA-01',
        editedAt: at(2, 9),
        reviewedBy: null,
        reviewedAt: null,
        approvedBy: null,
        approvedAt: null,
      },
    );
  }

  const reviewedImage = imageAt(scenarios.reviewed);
  if (reviewedImage !== undefined) {
    const shift = pictureShift(scenarios.reviewed);
    add(
      reviewedImage,
      [
        { id: 'R1', ...rectangle('print', 52, 6, 92, 49) },
        { id: 'R2', ...rectangle('illustration', 2, 4 + shift, 46, 32 + shift) },
        { id: 'R3', ...rectangle('other_page', 46, 0, 50, 60) },
      ],
      [],
      {
        status: 'reviewed',
        versionNumber: 1,
        basedOnSetId: null,
        createdBy: 'RA-03',
        createdAt: at(5, 9),
        editedBy: 'RA-03',
        editedAt: at(5, 10),
        reviewedBy: 'RA-01',
        reviewedAt: at(4, 13),
        approvedBy: null,
        approvedAt: null,
      },
    );
  }

  // שאר המהדורות של הספרים: גרסה מאושרת לכפולה הראשונה, כדי שאפשר יהיה להדגים מדידה לפי
  // AOI מקומי בשתי השפות (שלב 18B). באנגלית ה"שורות" משמאל וה"איור" מימין.
  for (const other of context.stimulusEditions) {
    if (other.id === edition.id || other.printedLanguage === 'fictional_script') continue;
    const [image] = context.referenceImages
      .filter((entry) => entry.editionId === other.id && entry.kind === 'spread' && entry.revision === 1)
      .sort((a, b) => a.sequence - b.sequence);
    if (image === undefined) continue;
    const shift = pictureShift(image.sequence);
    const place = (category: AoiCategory, x0: number, y0: number, x1: number, y1: number) =>
      other.printedLanguage === 'english'
        ? rectangle(category, image.widthPx - x1, y0, image.widthPx - x0, y1)
        : rectangle(category, x0, y0, x1, y1);
    add(
      image,
      [
        { id: 'R1', ...place('print', 52, 6, 92, 49) },
        { id: 'R2', ...place('illustration', 2, 4 + shift, 46, 32 + shift) },
        { id: 'R3', ...place('other_print', 8, 10 + shift, 20, 16 + shift) },
        { id: 'R4', ...place('ignore', 0, 52, 36, 60) },
      ],
      [{ regionA: 'R2', regionB: 'R3', winner: 'R3' }],
      {
        status: 'approved',
        versionNumber: 1,
        basedOnSetId: null,
        createdBy: 'RA-01',
        createdAt: at(12, 9),
        editedBy: 'RA-01',
        editedAt: at(12, 10),
        reviewedBy: 'RA-02',
        reviewedAt: at(11, 11),
        approvedBy: 'RA-03',
        approvedAt: at(10, 12),
      },
    );
  }
  return sets;
}
