import { ShieldCheck } from 'lucide-react';
import { cn } from '../../utils/cn';
import { SidebarNav } from './SidebarNav';

interface SidebarProps {
  collapsed: boolean;
}

/** סרגל ניווט קבוע בצד ימין, למסכים בינוניים ורחבים. */
export function Sidebar({ collapsed }: SidebarProps) {
  return (
    <aside
      id="app-sidebar"
      className={cn(
        'sticky top-14 flex h-[calc(100dvh-3.5rem)] shrink-0 flex-col border-e border-line bg-white',
        collapsed ? 'w-[4.5rem]' : 'w-60',
      )}
    >
      <SidebarNav collapsed={collapsed} />
      <p
        className={cn(
          'flex items-start gap-2 border-t border-line p-4 text-xs leading-relaxed text-slate-600',
          collapsed && 'justify-center px-0',
        )}
        title={collapsed ? 'המערכת אינה מכילה נתוני נבדקים אמיתיים' : undefined}
      >
        <ShieldCheck size={16} className="mt-0.5 shrink-0 text-teal-700" aria-hidden="true" />
        <span className={collapsed ? 'sr-only' : undefined}>
          המערכת אינה מכילה נתוני נבדקים אמיתיים
        </span>
      </p>
    </aside>
  );
}
