import { FolderArchive } from 'lucide-react';
import { useOpenFileCenter } from '../../hooks/useFileCenter';
import type { FileFilters } from '../../services/fileCenter';
import { Button } from '../ui/Button';

interface OpenFilesButtonProps {
  filters: Partial<FileFilters>;
  children: string;
  /** אזהרה לפני עזיבה של טופס עם שינויים שלא נשמרו. */
  guard?: (action: () => void) => void;
}

/** מעבר למרכז הקבצים עם סינון מתאים. */
export function OpenFilesButton({ filters, children, guard }: OpenFilesButtonProps) {
  const open = useOpenFileCenter();
  return (
    <Button
      size="sm"
      icon={<FolderArchive size={15} aria-hidden="true" />}
      onClick={() => {
        const go = () => {
          open(filters);
        };
        if (guard) guard(go);
        else go();
      }}
    >
      {children}
    </Button>
  );
}
