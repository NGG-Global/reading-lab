import type { IntegrityFinding, Story } from '../../models';
import { coverageLanguageLabel, storyLabel } from '../../utils/coverageLabels';
import { formatNumber } from '../../utils/format';

/** המקום של הממצא בשורה אחת: נבדק/ת, מפגש, ספר, שפה וכפולה. */
export function findingPlace(finding: IntegrityFinding, stories: readonly Story[]): string {
  const { language } = finding;
  return [
    finding.participantCode === null ? null : `נבדק/ת ${finding.participantCode}`,
    finding.sessionNumber === null ? null : `מפגש ${formatNumber(finding.sessionNumber)}`,
    finding.storyId === null ? null : storyLabel(finding.storyId, stories),
    language === null ? null : language === 'fictional_script' ? 'הספר בכתב המומצא' : coverageLanguageLabel(language),
    finding.ordinal === null ? null : `כפולה ${formatNumber(finding.ordinal)}`,
  ]
    .filter((part) => part !== null)
    .join(' · ');
}
