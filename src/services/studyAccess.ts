import type {
  AuthenticatedUser,
  AuthorizedStudy,
  StudyAccessResult,
  StudyMembership,
  StudyRecord,
} from '../models';

/**
 * קובע לאיזה מחקר המשתמש מורשה, לפי שורות החברות שלו והמחקרים שהוא רשאי לקרוא.
 *
 * האימות לבדו אינו מעניק גישה. נדרשת חברות פעילה (`status = active`) במחקר שהמסד
 * מחזיר למשתמש. משתמש אנונימי אינו מורשה לעולם, גם אם קיימת עבורו שורת חברות.
 * כשיש יותר ממחקר אחד – המשתמש בוחר; המערכת אינה בוחרת עבורו.
 */
export function resolveStudyAccess(
  user: AuthenticatedUser,
  memberships: readonly StudyMembership[],
  studies: readonly StudyRecord[],
): StudyAccessResult {
  if (user.isAnonymous) return { kind: 'denied', reason: 'anonymous_user' };

  const studiesById = new Map(studies.map((study) => [study.id, study]));
  const options: AuthorizedStudy[] = [];
  for (const membership of memberships) {
    if (membership.status !== 'active') continue;
    const study = studiesById.get(membership.studyId);
    if (!study) continue;
    options.push({
      membershipId: membership.id,
      studyId: study.id,
      studyName: study.name,
      role: membership.role,
      researcherCode: membership.researcherCode,
      dataOrigin: study.dataOrigin,
      isArchived: study.isArchived,
      analysisExportsEnabled: study.analysisExportsEnabled,
    });
  }

  const [first, ...rest] = options;
  if (!first) {
    const hasSuspended = memberships.some((membership) => membership.status === 'suspended');
    return { kind: 'denied', reason: hasSuspended ? 'membership_suspended' : 'no_membership' };
  }
  if (rest.length === 0) return { kind: 'authorized', study: first };
  return {
    kind: 'choose_study',
    options: options.sort((a, b) => a.studyName.localeCompare(b.studyName, 'he')),
  };
}

/** מזהי המחקרים שבהם למשתמש חברות פעילה – אלה בלבד נקראים מטבלת המחקרים. */
export function activeStudyIds(memberships: readonly StudyMembership[]): string[] {
  return [
    ...new Set(
      memberships
        .filter((membership) => membership.status === 'active')
        .map((membership) => membership.studyId),
    ),
  ];
}

/** האם ההרשאה הנוכחית עדיין תקפה בתוצאה חדשה של בדיקת הגישה (אותה חברות, אותו תפקיד). */
export function isSameAccess(current: AuthorizedStudy, result: StudyAccessResult): boolean {
  const candidates =
    result.kind === 'authorized' ? [result.study] : result.kind === 'choose_study' ? result.options : [];
  return candidates.some(
    (candidate) =>
      candidate.membershipId === current.membershipId && candidate.role === current.role,
  );
}
