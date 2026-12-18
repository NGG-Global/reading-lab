import { PanelRightClose, PanelRightOpen, ShieldCheck } from 'lucide-react';
import type { Ref } from 'react';
import { cn } from '../../utils/cn';
import { Brand } from './Brand';
import { SidebarNav } from './SidebarNav';

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  toggleRef: Ref<HTMLButtonElement>;
}

/** סרגל ניווט קבוע בצד ימין, למסכים בינוניים ורחבים. ניתן לצמצם לסמלים בלבד. */
export function Sidebar({ collapsed, onToggle, toggleRef }: SidebarProps) {
  const ToggleIcon = collapsed ? PanelRightOpen : PanelRightClose;

  return (
    <aside
      id="app-sidebar"
      className={cn(
        'sticky top-0 flex h-dvh shrink-0 flex-col border-e border-line bg-surface transition-[width] duration-200 ease-out',
        collapsed ? 'w-[4.5rem]' : 'w-64',
      )}
    >
      <div className={cn('flex h-16 shrink-0 items-center', collapsed ? 'justify-center' : 'px-5')}>
        <Brand variant={collapsed ? 'mark' : 'full'} />
      </div>

      <SidebarNav collapsed={collapsed} />

      <div className="space-y-1 border-t border-line p-3">
        <p
          className={cn(
            'flex items-start gap-2 rounded-md px-3 py-2 text-xs leading-relaxed text-ink-3',
            collapsed && 'justify-center px-0',
          )}
          title={collapsed ? 'המערכת אינה מכילה נתוני נבדקים אמיתיים' : undefined}
        >
          <ShieldCheck size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden="true" />
          <span className={collapsed ? 'sr-only' : undefined}>
            המערכת אינה מכילה נתוני נבדקים אמיתיים
          </span>
        </p>
        <button
          ref={toggleRef}
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? 'הרחבת סרגל הניווט' : 'צמצום סרגל הניווט'}
          aria-expanded={!collapsed}
          aria-controls="app-sidebar"
          className={cn(
            'flex h-10 w-full items-center gap-3 rounded-md text-[0.8125rem] text-ink-3 transition-colors duration-150 hover:bg-surface-hover hover:text-ink',
            collapsed ? 'justify-center' : 'px-3',
          )}
        >
          <ToggleIcon size={18} strokeWidth={1.75} aria-hidden="true" />
          {collapsed ? null : <span aria-hidden="true">צמצום</span>}
        </button>
      </div>
    </aside>
  );
}
