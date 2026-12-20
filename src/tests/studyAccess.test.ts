import { describe, expect, it } from 'vitest';
import type { AuthenticatedUser, StudyMembership, StudyRecord } from '../models';
import { activeStudyIds, isSameAccess, resolveStudyAccess } from '../services/studyAccess';

const USER: AuthenticatedUser = { id: 'user-1', isAnonymous: false };

function membership(id: string, overrides: Partial<StudyMembership> = {}): StudyMembership {
  return {
    id,
    studyId: 'study-a',
    role: 'researcher',
    status: 'active',
    researcherCode: 'RA-01',
    ...overrides,
  };
}

function study(id: string, name: string): StudyRecord {
  return { id, name, dataOrigin: 'synthetic', isArchived: false, analysisExportsEnabled: false };
}

describe('resolveStudyAccess', () => {
  it('authorizes a single active membership in a readable study', () => {
    const result = resolveStudyAccess(USER, [membership('m1')], [study('study-a', 'מחקר א')]);
    expect(result).toEqual({
      kind: 'authorized',
      study: {
        membershipId: 'm1',
        studyId: 'study-a',
        studyName: 'מחקר א',
        role: 'researcher',
        researcherCode: 'RA-01',
        dataOrigin: 'synthetic',
        isArchived: false,
        analysisExportsEnabled: false,
      },
    });
  });

  it('denies an authenticated user without any membership', () => {
    expect(resolveStudyAccess(USER, [], [])).toEqual({ kind: 'denied', reason: 'no_membership' });
  });

  it('denies a suspended membership even when the study row is returned', () => {
    const result = resolveStudyAccess(
      USER,
      [membership('m1', { status: 'suspended' })],
      [study('study-a', 'מחקר א')],
    );
    expect(result).toEqual({ kind: 'denied', reason: 'membership_suspended' });
  });

  it('denies an active membership whose study the database does not return', () => {
    expect(resolveStudyAccess(USER, [membership('m1')], [])).toEqual({
      kind: 'denied',
      reason: 'no_membership',
    });
  });

  it('never authorizes an anonymous user', () => {
    const result = resolveStudyAccess(
      { id: 'anon', isAnonymous: true },
      [membership('m1')],
      [study('study-a', 'מחקר א')],
    );
    expect(result).toEqual({ kind: 'denied', reason: 'anonymous_user' });
  });

  it('asks the user to choose when there are several studies, sorted by name', () => {
    const result = resolveStudyAccess(
      USER,
      [membership('m1', { studyId: 'study-b' }), membership('m2', { studyId: 'study-a', role: 'viewer' })],
      [study('study-a', 'מחקר א'), study('study-b', 'מחקר ב')],
    );
    expect(result.kind).toBe('choose_study');
    expect(result.kind === 'choose_study' && result.options.map((option) => option.membershipId)).toEqual([
      'm2',
      'm1',
    ]);
  });
});

describe('activeStudyIds', () => {
  it('lists each study with an active membership once', () => {
    expect(
      activeStudyIds([
        membership('m1'),
        membership('m2'),
        membership('m3', { studyId: 'study-b', status: 'suspended' }),
      ]),
    ).toEqual(['study-a']);
  });
});

describe('isSameAccess', () => {
  const current = resolveStudyAccess(USER, [membership('m1')], [study('study-a', 'מחקר א')]);
  if (current.kind !== 'authorized') throw new Error('fixture');

  it('keeps access while the same membership and role remain', () => {
    expect(isSameAccess(current.study, current)).toBe(true);
  });

  it('detects a changed role, a suspended membership and a removed study', () => {
    const studies = [study('study-a', 'מחקר א')];
    expect(
      isSameAccess(current.study, resolveStudyAccess(USER, [membership('m1', { role: 'viewer' })], studies)),
    ).toBe(false);
    expect(
      isSameAccess(
        current.study,
        resolveStudyAccess(USER, [membership('m1', { status: 'suspended' })], studies),
      ),
    ).toBe(false);
    expect(isSameAccess(current.study, resolveStudyAccess(USER, [membership('m1')], []))).toBe(false);
  });
});
