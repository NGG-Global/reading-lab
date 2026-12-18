import { Database, ShieldCheck } from 'lucide-react';
import { useCapabilities, useWorkspace } from '../../hooks/useWorkspace';
import { accessModeLabel } from '../../services/capabilities';
import { cn } from '../../utils/cn';
import { DATA_CLASSIFICATION_LABELS, STUDY_ROLE_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';

interface WorkspaceFootnoteProps {
  /** סרגל מצומצם: הסמל בלבד, והטקסט לקוראי מסך. */
  collapsed?: boolean;
  className?: string;
}

/** שורת מידע בתחתית הניווט: מקור הנתונים, ובמסד הנתונים – גם המחקר והתפקיד. */
export function WorkspaceFootnote({ collapsed = false, className }: WorkspaceFootnoteProps) {
  const workspace = useWorkspace();
  const access = accessModeLabel(useCapabilities());

  if (workspace.kind === 'demo') {
    const text = 'המערכת אינה מכילה נתוני נבדקים אמיתיים';
    return (
      <p
        className={cn('flex items-start gap-2 text-xs leading-relaxed text-ink-3', className)}
        title={collapsed ? text : undefined}
      >
        <ShieldCheck size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
        <span className={collapsed ? 'sr-only' : undefined}>{text}</span>
      </p>
    );
  }

  const { study } = workspace;
  const summary = `${study.studyName} · ${STUDY_ROLE_LABELS[study.role]} · ${DATA_CLASSIFICATION_LABELS[study.dataOrigin]} · ${access}`;
  return (
    <div
      className={cn('flex items-start gap-2 text-xs leading-relaxed text-ink-3', className)}
      title={collapsed ? summary : undefined}
    >
      <Database size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
      {collapsed ? (
        <span className="sr-only">{summary}</span>
      ) : (
        <span className="min-w-0">
          <span className="block truncate font-medium text-ink-2">{study.studyName}</span>
          <span className="block">
            {STUDY_ROLE_LABELS[study.role]}
            {study.researcherCode ? (
              <>
                {' · '}
                <LtrText mono>{study.researcherCode}</LtrText>
              </>
            ) : null}
          </span>
          <span className="block">
            {DATA_CLASSIFICATION_LABELS[study.dataOrigin]} · {access}
          </span>
        </span>
      )}
    </div>
  );
}
