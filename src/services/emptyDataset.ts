import type { DataOrigin, IsoDate, StudyDataset } from '../models';
import { createStoryCatalogue } from './studyProtocol';

/** מערך נתונים ריק, עם קטלוג ספרי המחקר. משמש כבסיס לייבוא כאשר לא נטענו נתונים. */
export function createEmptyDataset(asOf: IsoDate, origin: DataOrigin): StudyDataset {
  return {
    origin,
    asOf,
    stories: createStoryCatalogue(),
    participants: [],
    sessions: [],
    conditions: [],
    recordings: [],
    questionnaires: [],
    tasks: [],
    pageTurnCodings: [],
    h3Decisions: [],
    stimulusEditions: [],
    referenceImages: [],
    spreadSegments: [],
    analysisRuns: [],
    analysisSourceFiles: [],
    analysisLabelAssignments: [],
    analysisReferenceConfirmations: [],
    analysisCoordinateVerifications: [],
    analysisAoiVersions: [],
    aoiSets: [],
    spreadDecisions: [],
    editionStructures: [],
    integrityDecisions: [],
    analysisSectionReviews: [],
    analysisReviewHistory: [],
    analysisSessionChoices: [],
    analysisExports: [],
  };
}
