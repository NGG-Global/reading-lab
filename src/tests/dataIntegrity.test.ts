import { describe, expect, it } from 'vitest';
import type { IntegrityFindingType, SpreadSegment, StudyDataset } from '../models';
import { InMemoryStudyRepository } from '../repositories';
import { countIntegrity, EMPTY_INTEGRITY_FILTERS, filterFindings, groupFindings } from '../services/dataIntegrity';
import { missingEnrichmentTargets } from '../services/enrichmentNames';
import {
  buildStructureChanges,
  checkEditionStructureWrite,
  createStructureDraft,
  renumberStorySpreads,
  structureChanges,
  suggestStructureDraft,
  validateStructureDraft,
} from '../services/editionStructure';
import { buildIntegrityDecisionChanges, checkIntegrityDecisionWrite, isValidResolution } from '../services/integrityDecisions';
import { exportableTables, integrityWarnings } from '../services/integrityExports';
import { listEditionSlots } from '../services/stimulusLibrary';
import { spreadVisitStatus } from '../services/visitCoverage';
import { planWriteOperations } from '../services/writePlan';
import { assessCoverage, CODE, decision, integrityDecision, integrityOf, rowOf, savedStudy, structure, STRUCTURE_ENTRIES } from './coverageFixtures';
import { at, datasetOf, referenceImage, spreadSegment, stimulusEdition } from './fixtures';

/* תקינות נתוני המחקר (שלב 21B). כל הנתונים סינתטיים. */

const EDITION = 'ED-S';
const bookImages = (['cover', 'spread', 'spread', 'spread'] as const).map((kind, index) =>
  referenceImage(`S-${String(index + 1)}`, EDITION, index + 1, { kind }),
);
const book = datasetOf({ stimulusEditions: [stimulusEdition(EDITION)], referenceImages: bookImages });
const slotsOf = (dataset: StudyDataset) => listEditionSlots(dataset, EDITION);

describe('research structure of an edition', () => {
  it('proposes nothing by itself, and a suggestion only on request', () => {
    const draft = createStructureDraft(slotsOf(book), null);
    expect(draft.every((entry) => entry.role === '' && entry.researchNumber === '' && !entry.isExpected)).toBe(true);
    expect(validateStructureDraft(draft).entries).toBeNull();
    expect(suggestStructureDraft(slotsOf(book)).map((entry) => [entry.role, entry.researchNumber])).toEqual([
      ['front_cover', ''],
      ['story_spread', '1'],
      ['story_spread', '2'],
      ['story_spread', '3'],
    ]);
  });

  it('renumbers after an endpaper is marked, and keeps the physical order', () => {
    const marked = suggestStructureDraft(slotsOf(book)).map((entry) => (entry.sequence === 2 ? { ...entry, role: 'opening_endpapers' as const } : entry));
    const { entries } = validateStructureDraft(renumberStorySpreads(marked));
    expect(entries).toEqual(STRUCTURE_ENTRIES);
    expect(structureChanges(null, entries ?? [])).toHaveLength(4);
    expect(structureChanges(structure(EDITION, STRUCTURE_ENTRIES), entries ?? [])).toEqual([]);
  });

  it('refuses repeated, invalid and misplaced numbers', () => {
    const issuesOf = (change: Partial<ReturnType<typeof suggestStructureDraft>[number]>, sequence = 3) =>
      validateStructureDraft(suggestStructureDraft(slotsOf(book)).map((entry) => (entry.sequence === sequence ? { ...entry, ...change } : entry))).issues;
    expect(issuesOf({ researchNumber: '1' }).get(2)).toEqual(['number_duplicate']);
    expect(issuesOf({ researchNumber: '0' }).get(3)).toEqual(['number_invalid']);
    expect(issuesOf({ researchNumber: '' }).get(3)).toEqual(['expected_without_number']);
    expect(issuesOf({ role: 'story_spread', researchNumber: '9' }, 1).get(1)).toEqual(['role_requires_spread']);
    expect(issuesOf({ role: 'other' }).get(3)).toContain('number_without_story_spread');
  });

  it('leaves images, hashes, AOI versions and approvals untouched, and keeps every revision', async () => {
    const repository = new InMemoryStudyRepository(book);
    for (const base of [0, 1]) {
      const changes = buildStructureChanges(EDITION, STRUCTURE_ENTRIES, base, 'RA-01', new Date('2026-12-30T08:00:00Z'));
      await repository.save(planWriteOperations(changes));
    }
    const after = await repository.getDataset();
    expect(after?.editionStructures?.map((entry) => entry.revision)).toEqual([1, 2]);
    expect(after?.referenceImages).toEqual(book.referenceImages);
    // מי שהתחיל/ה מגרסה 1 אינו/ה דורס/ת את גרסה 2.
    const stale = at(buildStructureChanges(EDITION, STRUCTURE_ENTRIES, 1, 'RA-02', new Date()).editionStructures ?? [], 0);
    expect(after === null ? null : checkEditionStructureWrite(after, stale)).toBe('duplicate');
    await expect(repository.save(planWriteOperations({ editionStructures: [stale] }))).rejects.toThrow();
  });
});

describe('numbering in the coverage', () => {
  it('shows expected story spreads by research number, and the position when nothing was defined', async () => {
    const { dataset, study, runId, groups } = await savedStudy();
    const editionId = at(dataset.referenceImages.filter((image) => image.id === study.child.hebrewImageId), 0).editionId;
    const before = rowOf(integrityOf(dataset, runId, groups).model, 'hebrew');
    expect([before.numbering, before.cells.map((cell) => cell.ordinal)]).toEqual(['position', [1, 2]]);
    // שתי התמונות הן "כפולה" בסוג, והראשונה היא דף בטנה.
    const entries = [
      { sequence: 1, role: 'opening_endpapers' as const, researchNumber: null, isExpected: false },
      { sequence: 2, role: 'story_spread' as const, researchNumber: 1, isExpected: true },
    ];
    const numbered = { ...dataset, editionStructures: [structure(editionId, entries)] };
    const { model, report } = integrityOf(numbered, runId, groups);
    const row = rowOf(model, 'hebrew');
    expect([row.numbering, row.cells.map((cell) => [cell.ordinal, cell.position, cell.sequence])]).toEqual(['research', [[1, 2, 2]]]);
    // המהדורה האנגלית אינה מושפעת.
    expect(rowOf(model, 'english').numbering).toBe('position');
    // האישורים נשארו, והמדידה של דף הבטנה מוצגת כסתירה ואינה מוסרת.
    expect(numbered.analysisSectionReviews).toEqual(dataset.analysisSectionReviews);
    expect(report.findings.filter((finding) => finding.type === 'unexpected_but_counted')).toHaveLength(2);
    expect(report.countedSectionCount).toBe(3);
  });

  it('recommends an enrichment name by the research number, and keeps the position beside it', async () => {
    const { dataset, study } = await savedStudy();
    const image = at(dataset.referenceImages.filter((entry) => entry.id === study.child.hebrewImageId), 0);
    const marked: StudyDataset = {
      ...dataset,
      spreadSegments: [spreadSegment('V', `R-${CODE}-HE`, image.id.replace(/1$/, '2'), 0, 1000)],
    };
    const aliases = [{ storyId: study.child.hebrew.storyId ?? '', code: 'NMW' }];
    const names = (value: StudyDataset) => missingEnrichmentTargets(assessCoverage(value, null).model.rows, aliases).map((target) => target.suggestedName);
    expect(names(marked)).toEqual(['NMW_HE_02']);
    const entries = [
      { sequence: 1, role: 'opening_endpapers' as const, researchNumber: null, isExpected: false },
      { sequence: 2, role: 'story_spread' as const, researchNumber: 1, isExpected: true },
    ];
    expect(names({ ...marked, editionStructures: [structure(image.editionId, entries)] })).toEqual(['NMW_HE_01']);
    const numbered = { ...book, editionStructures: [structure(EDITION, STRUCTURE_ENTRIES)] };
    expect(slotsOf(numbered).map((slot) => slot.research?.researchNumber ?? null)).toEqual([null, null, 1, 2]);
    expect(slotsOf(numbered).map((slot) => slot.ordinal)).toEqual(slotsOf(book).map((slot) => slot.ordinal));
  });
});

/** המחקר של 8775 עם ביקורים מסומנים בהקלטה האנגלית. */
async function visited(segments: (images: { first: string; second: string }) => SpreadSegment[]) {
  const saved = await savedStudy();
  const first = saved.study.child.englishImageId;
  const second = first.replace(/1$/, '2');
  return { ...saved, dataset: { ...saved.dataset, spreadSegments: segments({ first, second }) } };
}
const RECORDING = `R-${CODE}-EN`;
const REVISIT = ({ first, second }: { first: string; second: string }) => [
  spreadSegment('V1', RECORDING, first, 32_000, 48_000),
  spreadSegment('V2', RECORDING, second, 48_000, 65_000),
  spreadSegment('V3', RECORDING, first, 65_000, 72_000),
];

describe('coverage of every visit', () => {
  it('keeps both visits to a spread, and one measurement does not complete it', async () => {
    const { dataset, runId, groups } = await visited(REVISIT);
    const { model, report } = integrityOf(dataset, runId, groups);
    const [spread, next] = rowOf(model, 'english').cells;
    expect(spread?.visits.map((visit) => [visit.number, visit.startMs, visit.endMs, visit.status])).toEqual([
      [1, 32_000, 48_000, 'unresolved'],
      [2, 65_000, 72_000, 'unresolved'],
    ]);
    expect(spread?.visits[0]?.findings).toEqual(['no_shared_clock', 'fewer_measurements_than_visits']);
    expect(spread?.status).toBe('partially_complete');
    // גבולות צמודים אינם חפיפה: הסוף אינו כלול.
    expect(next?.visits[0]?.findings).not.toContain('overlapping_visits');
    expect(next?.visitStatus).not.toBe('complete');
    // הכפולה השנייה לא נמדדה כלל: היא חסרה, ולא חלקית.
    expect([report.partialSpreadCount, next?.visitStatus]).toEqual([1, 'missing']);
    // אישור אחד נספר פעם אחת.
    expect(spread?.units.flatMap((unit) => unit.sections)).toHaveLength(1);
  });

  it('records partial and excluded visits by an explicit decision, until the evidence changes', async () => {
    const { dataset, runId, groups } = await visited(REVISIT);
    const visits = at(rowOf(integrityOf(dataset, runId, groups).model, 'english').cells, 0).visits;
    const target = (index: number, isExclusion: boolean) => {
      const visit = at(visits, index);
      return {
        findingType: 'visit_coverage' as const,
        subjectSha256: visit.subjectSha256,
        evidenceSha256: isExclusion ? visit.intervalSha256 : visit.evidenceSha256,
        conditionId: null,
        recordingId: RECORDING,
        runId: isExclusion ? null : runId,
        baseRevision: 0,
      };
    };
    const complete = integrityDecision(target(0, false), 'visit_complete', 'video_compared');
    const both = { ...dataset, integrityDecisions: [complete, integrityDecision(target(1, true), 'visit_excluded', 'recording_fault')] };
    const spread = at(rowOf(integrityOf(both, runId, groups).model, 'english').cells, 0);
    expect(spread.visits.map((visit) => visit.status)).toEqual(['complete', 'excluded']);
    expect(spread.visitStatus).toBe('complete');
    // ביקור שהוחרג לצד מדידה שנספרת: אי אפשר לדעת אם היא כוללת אותו.
    expect(integrityOf(both, runId, groups).report.findings.find((finding) => finding.type === 'excluded_visit_counted')?.blocksExport).toBe(true);

    const partial = { ...dataset, integrityDecisions: [complete, integrityDecision(target(1, false), 'visit_partial', 'video_compared')] };
    const half = integrityOf(partial, runId, groups);
    expect(at(rowOf(half.model, 'english').cells, 0).visitStatus).toBe('partial');
    expect(half.report.partialSpreadCount).toBe(1);

    // הזמן תוקן אחרי ההחלטה: היא נשארת בהיסטוריה ואינה חלה.
    const moved = { ...both, spreadSegments: both.spreadSegments.map((entry) => (entry.id === 'V1' ? { ...entry, endMs: 47_000 } : entry)) };
    const outdated = at(at(rowOf(integrityOf(moved, runId, groups).model, 'english').cells, 0).visits, 0);
    expect([outdated.status, outdated.decision, outdated.findings.includes('decision_outdated')]).toEqual(['unresolved', null, true]);
  });

  it('reports overlapping visits and times past the recording, and corrects nothing', async () => {
    const { dataset, runId, groups } = await visited(({ first, second }) => [
      spreadSegment('V1', RECORDING, first, 10_000, 20_000),
      spreadSegment('V2', RECORDING, second, 15_000, 9_999_000),
    ]);
    const long = { ...dataset, recordings: dataset.recordings.map((entry) => ({ ...entry, durationSeconds: 300 })) };
    const { model, report } = integrityOf(long, runId, groups);
    const findings = rowOf(model, 'english').cells.flatMap((cell) => cell.visits.map((visit) => visit.findings));
    expect(findings[0]).toContain('overlapping_visits');
    expect(findings[1]).toEqual(expect.arrayContaining(['overlapping_visits', 'beyond_recording']));
    expect(report.findings.filter((finding) => finding.type === 'segment_inconsistent')).toHaveLength(2);
  });

  it('calls a visit unresolved when nothing was opened, and never complete without an included visit', async () => {
    const { dataset } = await visited(REVISIT);
    const closed = assessCoverage(dataset, null).model;
    expect(at(rowOf(closed, 'english').cells, 0).visits.map((visit) => visit.findings)).toEqual([['measurement_unknown'], ['measurement_unknown']]);
    const of = (...list: Parameters<typeof spreadVisitStatus>[0][number]['status'][]) => spreadVisitStatus(list.map((status) => ({ status })));
    expect([of(), of('excluded'), of('complete', 'missing'), of('missing'), of('complete', 'unresolved'), of('complete', 'excluded')]).toEqual([
      'not_marked', 'excluded', 'partial', 'missing', 'unresolved', 'complete',
    ]);
  });
});

describe('integrity findings', () => {
  const typesOf = (report: ReturnType<typeof integrityOf>['report']) => new Set<IntegrityFindingType>(report.findings.map((finding) => finding.type));

  it('finds no conflict in consistent data, and says what was not checked when the files are closed', async () => {
    const { dataset, runId, groups } = await savedStudy();
    const open = integrityOf(dataset, runId, groups).report;
    expect(open.blocked).toEqual([]);
    expect([open.validSectionCount, open.countedSectionCount]).toEqual([3, 3]);
    expect(typesOf(open).has('overlap_not_checked')).toBe(false);
    const closed = integrityOf(dataset, runId, []).report;
    expect(typesOf(closed).has('overlap_not_checked')).toBe(true);
    expect([closed.blocked, closed.validSectionCount]).toEqual([[], 3]);
  });

  it('stops the affected files on an excluded spread that is still counted, and never H3', async () => {
    const { dataset, runId, groups, study } = await savedStudy();
    const image = at(dataset.referenceImages.filter((entry) => entry.id === study.child.englishImageId), 0);
    const excluded = {
      ...dataset,
      spreadDecisions: [decision(study.child.english.id, image.editionId, image.sequence, { decision: 'excluded', reason: 'recording_fault' })],
    };
    for (const files of [groups, []]) {
      const { report, analyses } = integrityOf(excluded, runId, files);
      const finding = at(report.findings.filter((entry) => entry.type === 'excluded_but_counted'), 0);
      expect([finding.severity, finding.state, finding.blocksExport, finding.hypotheses]).toEqual(['blocking', 'open', true, ['h1']]);
      const names = report.blocked.map((entry) => entry.filename as string);
      expect(names).toEqual(expect.arrayContaining(['H1_Paired_T_Test.csv', 'Daniel_Test_Master.csv', 'Exclusions.csv', 'Recording_Metrics.csv', 'Spread_Metrics.csv']));
      expect(names).not.toContain('H3_Binomial_Test.csv');
      // דבר לא הוסר: הערכים נשארו עד להחלטה.
      expect(at([...analyses], 0).pa.english.printMs).toBe(300);
      const table = (filename: string) => ({ filename, headers: [], rows: [['x']] }) as never;
      const package_ = exportableTables(['H1_Paired_T_Test.csv', 'H3_Binomial_Test.csv', 'Exclusions.csv'].map(table), analyses, report);
      expect(package_.tables.map((entry) => entry.filename)).toEqual(['H3_Binomial_Test.csv', 'Exclusions.csv']);
      expect(at(package_.tables, 1).rows.every((row) => row[1] === 'H3')).toBe(true);
      expect(integrityWarnings(report)).toContainEqual({ code: 'integrity_conflicts_open', count: 1 });
    }

    // החלטה מנומקת סוגרת את הסתירה, ושינוי בהחרגה פותח אותה מחדש.
    const { report } = integrityOf(excluded, runId, groups);
    const resolvable = at(report.findings.filter((entry) => entry.type === 'excluded_but_counted'), 0).resolvable;
    if (resolvable === null) throw new Error('not resolvable');
    const { revision, findingType, subjectSha256, evidenceSha256 } = resolvable;
    const kept = integrityDecision({ findingType, subjectSha256, evidenceSha256, conditionId: null, recordingId: null, runId, baseRevision: revision }, 'keep', 'protocol_decision');
    const resolved = integrityOf({ ...excluded, integrityDecisions: [kept] }, runId, groups).report;
    expect(resolved.blocked).toEqual([]);
    expect(at(resolved.findings.filter((entry) => entry.type === 'excluded_but_counted'), 0)).toMatchObject({ state: 'resolved', blocksExport: false });
    expect(integrityWarnings(resolved)).toContainEqual({ code: 'integrity_findings_kept_by_decision', count: 1 });
    const later = { ...at(excluded.spreadDecisions, 0), id: 'SD-later', revision: 2 };
    const reopened = integrityOf({ ...excluded, spreadDecisions: [...excluded.spreadDecisions, later], integrityDecisions: [kept] }, runId, groups).report;
    expect(reopened.blocked.length).toBeGreaterThan(0);
  });

  it('separates a missing measurement from a zero, and never counts what it does not know', async () => {
    const { dataset } = await savedStudy();
    const { report } = integrityOf(dataset, dataset.analysisRuns[0]?.id ?? '', []);
    // נבדק ולא נמצא: אפס. לא נבדק: לא ידוע.
    expect(countIntegrity({ ...report, findings: [] })).toMatchObject({ valid: 3, conflicts: 0, duplicates: 0, missing: 0, blocking: 0 });
    expect(countIntegrity({ ...report, findings: [], validSectionCount: null, countedSectionCount: null })).toMatchObject({
      valid: null, conflicts: null, duplicates: null, partialSpreads: null, missing: null, blocking: null,
    });
  });

  it('filters and groups without losing a finding', async () => {
    const { dataset, runId } = await savedStudy();
    const { findings } = integrityOf(dataset, runId, []).report;
    const all = filterFindings(findings, { ...EMPTY_INTEGRITY_FILTERS, state: 'all' });
    expect(all).toHaveLength(findings.length);
    for (const grouping of ['none', 'participant', 'session', 'book', 'type'] as const) {
      expect(groupFindings(all, grouping).flatMap((group) => group.findings)).toHaveLength(all.length);
    }
    expect(filterFindings(findings, { ...EMPTY_INTEGRITY_FILTERS, search: 'zzz' })).toEqual([]);
  });
});

describe('integrity decisions', () => {
  const target = { findingType: 'excluded_but_counted' as const, subjectSha256: 'a'.repeat(64), evidenceSha256: 'b'.repeat(64), conditionId: null, recordingId: null, runId: null, baseRevision: 0 };

  it('accepts only the reasons of the resolution, and a withdrawal only of an existing decision', () => {
    expect(isValidResolution('excluded_but_counted', 'keep', 'source_checked')).toBe(true);
    expect(isValidResolution('excluded_but_counted', 'keep', null)).toBe(false);
    expect(isValidResolution('excluded_but_counted', 'visit_complete', 'video_compared')).toBe(false);
    expect(isValidResolution('visit_coverage', 'visit_excluded', 'video_compared')).toBe(false);
    expect(checkIntegrityDecisionWrite(datasetOf({}), integrityDecision(target, 'withdrawn', null))).toBe('invalid');
    expect(checkIntegrityDecisionWrite({ ...datasetOf({}), integrityDecisions: null }, integrityDecision(target, 'keep', 'other'))).toBe('server_outdated');
  });

  it('keeps the first of two simultaneous decisions, and the history of both revisions', async () => {
    const repository = new InMemoryStudyRepository(datasetOf({}));
    const write = (baseRevision: number, who: string, resolution: 'keep' | 'withdrawn') =>
      repository.save(planWriteOperations(buildIntegrityDecisionChanges([{ ...target, baseRevision }], resolution, resolution === 'keep' ? 'source_checked' : null, who, new Date('2026-12-30T08:00:00Z'))));
    await write(0, 'RA-01', 'keep');
    await expect(write(0, 'RA-02', 'keep')).rejects.toThrow();
    await write(1, 'RA-02', 'withdrawn');
    expect((await repository.getDataset())?.integrityDecisions?.map((entry) => [entry.revision, entry.decidedBy, entry.resolution])).toEqual([
      [1, 'RA-01', 'keep'],
      [2, 'RA-02', 'withdrawn'],
    ]);
  });
});
