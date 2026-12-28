import { ListPlus } from 'lucide-react';
import { Link } from 'react-router';
import { useCanEdit } from '../../hooks/useWorkspace';
import type { CoverageIssue, StudyDataset } from '../../models';
import { findOpenTask, taskDraftOf } from '../../services/coverageIssues';
import type { TaskDraft } from '../../services/taskEditing';
import { issueTaskTitle, ISSUE_TEXT } from '../../utils/coverageLabels';
import { Button } from '../ui/Button';

interface IssueTaskButtonProps {
  dataset: StudyDataset;
  issue: CoverageIssue;
  onCreate: (draft: TaskDraft) => void;
}

/** פותח טיוטת משימה מהממצא. כשכבר יש לו משימה פתוחה מוצג קישור אליה, כדי שלא תיווצר כפילות. */
export function IssueTaskButton({ dataset, issue, onCreate }: IssueTaskButtonProps) {
  const canEdit = useCanEdit();
  const draft = taskDraftOf(issue, issueTaskTitle(issue, dataset.stories));
  if (findOpenTask(dataset, draft) !== null) {
    return (
      <Link to="/tasks" className="inline-flex min-h-10 items-center px-1 text-[0.8125rem] text-accent-ink underline underline-offset-2">
        יש משימה פתוחה
      </Link>
    );
  }
  if (!canEdit) return null;
  return (
    <Button
      size="sm"
      icon={<ListPlus size={15} aria-hidden="true" />}
      aria-label={`יצירת משימה: ${ISSUE_TEXT[issue.type].title}${issue.participantCode === null ? '' : `, ${issue.participantCode}`}`}
      onClick={() => {
        onCreate(draft);
      }}
    >
      יצירת משימה
    </Button>
  );
}
