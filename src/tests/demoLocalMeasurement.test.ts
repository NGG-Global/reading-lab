import { describe, expect, it } from 'vitest';
import type { PupilReferenceConfirmation } from '../models';
import { aoiSetIntegrity } from '../services/aoiSets';
import { generateDemoDataset } from '../services/demoData';
import { buildDemoPupilExport } from '../services/demoPupilExport';
import { buildFixationInspection, quadrantCandidates } from '../services/fixationInspection';
import { findReferenceMatches } from '../services/gazeImport';
import { addPupilGroups, readPupilEntries } from '../services/pupilExport';
import { computePrintAttention } from '../services/printAttention';
import { analyzeLocal, approveAll, verificationFor } from './localFixtures';
import { confirmed, pupilState } from './pupilFixtures';

/* הדגמה של מדידה לפי AOI מקומי (שלב 18B): ייצוא סינתטי בלי קובצי AOI של Pupil Cloud. */

const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });

describe('the synthetic export without Pupil Cloud AOIs', () => {
  it('has an intact approved AOI version for the exported spread of every book edition', () => {
    const editions = dataset.stimulusEditions.filter((edition) => edition.printedLanguage !== 'fictional_script');
    for (const edition of editions) {
      const images = dataset.referenceImages.filter((image) => image.editionId === edition.id);
      const approved = dataset.aoiSets.filter(
        (set) => set.status === 'approved' && images.some((image) => image.id === set.referenceImageId),
      );
      expect(approved).toHaveLength(1);
      for (const set of approved) {
        expect(aoiSetIntegrity(set, images.find((image) => image.id === set.referenceImageId) ?? null)).toEqual([]);
      }
    }
  });

  it('yields print attention in both languages from local AOIs only', async () => {
    const read = await readPupilEntries(buildDemoPupilExport(dataset, { withAoi: false }), 'folder');
    const { groups } = addPupilGroups([], new Set(), read.groups);
    expect(groups.length).toBeGreaterThan(1);
    expect(groups.flatMap((group) => group.files.map((file) => file.kind))).not.toContain('aoi_fixations');
    const confirmations: Record<string, PupilReferenceConfirmation> = {};
    const verifications: Record<string, ReturnType<typeof verificationFor>> = {};
    for (const group of groups) {
      const [match] = findReferenceMatches(dataset, group.referenceImage?.sha256 ?? '');
      const image = dataset.referenceImages.find((entry) => entry.id === match?.imageId);
      if (image === undefined) throw new Error('expected a matching library image');
      confirmations[group.id] = confirmed(image.id);
      verifications[group.id] = verificationFor(group, image);
    }
    const input = { pupil: pupilState(groups, confirmations), measurement: { source: 'local_aoi' as const, verifications } };
    const first = analyzeLocal(dataset, input);
    const analysis = analyzeLocal(dataset, input, approveAll(first));
    const both = computePrintAttention(dataset, analysis.sections, {}).filter(
      (child) => child.hebrew.ratio !== null && child.english.ratio !== null,
    );
    expect(both.length).toBeGreaterThan(0);
    // בכל תיקייה יש נקודות בשני רבעים מנוגדים, כך שאפשר להדגים את האימות.
    for (const report of analysis.pupilGroups) {
      const candidates = quadrantCandidates(buildFixationInspection(dataset, analysis, report, null));
      expect(candidates.top_left.length * candidates.bottom_right.length + candidates.top_right.length * candidates.bottom_left.length).toBeGreaterThan(0);
    }
  });
});
