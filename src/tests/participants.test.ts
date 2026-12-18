import { describe, expect, it } from 'vitest';
import {
  findSiblings,
  getFamilyKey,
  isCaregiver,
  isChild,
  listChildren,
} from '../services/participants';
import { normalizeParticipantCode, validateDataset } from '../services/datasetValidation';
import { computeStudySummary } from '../services/studySummary';
import { caregiver, child, datasetOf } from './fixtures';

describe('children and caregivers', () => {
  const participants = [child('RL-C-001'), caregiver('RL-P-001'), child('RL-C-002')];

  it('treats only children as research participants', () => {
    expect(listChildren(participants).map((participant) => participant.id)).toEqual([
      'RL-C-001',
      'RL-C-002',
    ]);
    expect(participants.filter(isCaregiver)).toHaveLength(1);
    expect(participants.filter(isChild)).toHaveLength(2);
  });

  it('gives caregivers no research code, sex or language exposure', () => {
    expect(Object.keys(caregiver('RL-P-001')).sort()).toEqual([
      'archivedOn',
      'dyadId',
      'familyId',
      'id',
      'registeredOn',
      'role',
      'status',
    ]);
  });
});

describe('twins and siblings', () => {
  const twinA = child('RL-C-007', { code: '007A', familyId: 'RL-F-001' });
  const twinB = child('RL-C-008', { code: '007B', familyId: 'RL-F-001', sex: 'male' });
  const youngerSibling = child('RL-C-020', { code: '019', familyId: 'RL-F-001' });
  const unrelated = child('RL-C-009', { code: '008' });
  const children = [twinA, twinB, youngerSibling, unrelated];

  it('links twins and siblings through the shared family identifier', () => {
    expect(getFamilyKey(twinA)).toBe(getFamilyKey(twinB));
    expect(findSiblings(children, twinA).map((sibling) => sibling.id)).toEqual([
      'RL-C-008',
      'RL-C-020',
    ]);
  });

  it('treats a child without a family identifier as a family of their own', () => {
    expect(findSiblings(children, unrelated)).toEqual([]);
    expect(getFamilyKey(unrelated)).not.toBe(getFamilyKey(child('RL-C-010', { code: '009' })));
  });

  it('keeps twins as separate participants with separate dyads and internal identifiers', () => {
    expect(twinA.id).not.toBe(twinB.id);
    expect(twinA.dyadId).not.toBe(twinB.dyadId);
  });

  it('counts every twin as a child but the family only once', () => {
    const summary = computeStudySummary(
      datasetOf({
        participants: [
          twinA,
          caregiver('RL-P-007', { familyId: 'RL-F-001' }),
          twinB,
          caregiver('RL-P-008', { familyId: 'RL-F-001' }),
          unrelated,
          caregiver('RL-P-009'),
        ],
      }),
    );
    expect(summary.children.registered).toBe(3);
    expect(summary.children.families).toBe(2);
  });

  it('does not report twin codes that differ only by their letter suffix', () => {
    expect(validateDataset(datasetOf({ participants: [twinA, twinB] }))).toEqual([]);
  });
});

describe('participant codes', () => {
  it('stores codes as strings, preserving leading zeros and letter suffixes', () => {
    const participant = child('RL-C-001', { code: '007' });
    const suffixed = child('RL-C-002', { code: '012A' });
    expect(participant.code).toBe('007');
    expect(participant.code).not.toBe('7');
    expect(suffixed.code).toBe('012A');
    // שמירה והחזרה אינן משנות את הקוד.
    expect(structuredClone([participant, suffixed]).map((p) => p.code)).toEqual(['007', '012A']);
  });

  it('distinguishes codes by their letter suffix', () => {
    expect(normalizeParticipantCode('012A')).not.toBe(normalizeParticipantCode('012B'));
    expect(normalizeParticipantCode('012A')).not.toBe(normalizeParticipantCode('012'));
  });

  it('reports an exact duplicate code', () => {
    const issues = validateDataset(
      datasetOf({
        participants: [child('RL-C-001', { code: '014' }), child('RL-C-002', { code: '014' })],
      }),
    );
    expect(issues).toEqual([
      { code: 'duplicate_participant_code', entity: 'participant', id: '014', detail: 'code' },
    ]);
  });

  it('reports codes that differ only by leading zeros or letter case, without changing them', () => {
    const participants = [
      child('RL-C-001', { code: '007' }),
      child('RL-C-002', { code: '7' }),
      child('RL-C-003', { code: '012a' }),
      child('RL-C-004', { code: '012A' }),
    ];
    const issues = validateDataset(datasetOf({ participants }));
    expect(issues.map((issue) => issue.code)).toEqual([
      'ambiguous_participant_code',
      'ambiguous_participant_code',
      'ambiguous_participant_code',
      'ambiguous_participant_code',
    ]);
    expect(issues.map((issue) => issue.id).sort()).toEqual(['007', '012A', '012a', '7']);
    expect(participants.map((participant) => participant.code)).toEqual([
      '007',
      '7',
      '012a',
      '012A',
    ]);
  });

  it('reports an empty code', () => {
    const issues = validateDataset(datasetOf({ participants: [child('RL-C-001', { code: ' ' })] }));
    expect(issues).toContainEqual({
      code: 'invalid_value',
      entity: 'participant',
      id: 'RL-C-001',
      detail: 'code',
    });
  });
});

describe('language exposure', () => {
  const issuesFor = (languageExposure: Parameters<typeof child>[1]) =>
    validateDataset(datasetOf({ participants: [child('RL-C-001', languageExposure)] }));

  it('accepts unreported percentages and partially reported exposure', () => {
    expect(issuesFor({ languageExposure: [] })).toEqual([]);
    expect(
      issuesFor({
        languageExposure: [
          { language: 'he', percent: null },
          { language: 'ru', percent: null },
        ],
      }),
    ).toEqual([]);
    expect(
      issuesFor({
        languageExposure: [
          { language: 'he', percent: 70 },
          { language: 'en', percent: null },
        ],
      }),
    ).toEqual([]);
  });

  it('accepts a reported exposure of zero percent', () => {
    expect(
      issuesFor({
        languageExposure: [
          { language: 'he', percent: 100 },
          { language: 'en', percent: 0 },
        ],
      }),
    ).toEqual([]);
  });

  it('reports percentages that are out of range or do not add up', () => {
    expect(
      issuesFor({ languageExposure: [{ language: 'he', percent: 120 }] }).map((i) => i.detail),
    ).toEqual(['languageExposure.percent']);
    expect(
      issuesFor({
        languageExposure: [
          { language: 'he', percent: 60 },
          { language: 'en', percent: 20 },
        ],
      }).map((i) => i.detail),
    ).toEqual(['languageExposure.total']);
    expect(
      issuesFor({
        languageExposure: [
          { language: 'he', percent: 50 },
          { language: 'he', percent: 50 },
        ],
      }).map((i) => i.detail),
    ).toEqual(['languageExposure.language']);
  });
});
