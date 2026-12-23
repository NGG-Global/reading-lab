import { useWorkspace } from './useWorkspace';

/** האם קובצי מעקב וייצוא מוצגים לתפקיד. לצופה המסד אינו מחזיר אותם, והיעדרם אינו "חסר". */
export function useCanSeeRawFiles(): boolean {
  const workspace = useWorkspace();
  return workspace.kind === 'demo' || workspace.study.role !== 'viewer';
}
