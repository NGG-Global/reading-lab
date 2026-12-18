import { Check, TriangleAlert } from 'lucide-react';
import type { Questionnaire, QuestionnaireStatus } from '../../models';
import { QUESTIONNAIRE_STATUS_LABELS } from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Tooltip } from '../ui/Tooltip';

const ICON_SIZE = 12;

const QUESTIONNAIRE_TONES: Record<QuestionnaireStatus, BadgeTone> = {
  not_sent: 'neutral',
  sent: 'info',
  completed: 'success',
};

/** תג סטטוס השאלון. היעדר רשומה מוצג בנפרד משאלון שטרם נשלח. */
export function QuestionnaireBadge({ questionnaire }: { questionnaire: Questionnaire | null }) {
  if (!questionnaire) {
    return (
      <Tooltip content="לא נוצרה רשומת שאלון עבור הילד/ה.">
        <Badge tone="warning" icon={<TriangleAlert size={ICON_SIZE} aria-hidden="true" />}>
          אין רשומה
        </Badge>
      </Tooltip>
    );
  }
  return (
    <Badge
      tone={QUESTIONNAIRE_TONES[questionnaire.status]}
      {...(questionnaire.status === 'completed'
        ? { icon: <Check size={ICON_SIZE} aria-hidden="true" /> }
        : {})}
    >
      {QUESTIONNAIRE_STATUS_LABELS[questionnaire.status]}
    </Badge>
  );
}
