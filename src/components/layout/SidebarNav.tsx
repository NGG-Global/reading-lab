import { NavLink } from 'react-router';
import { cn } from '../../utils/cn';
import { NAVIGATION_ITEMS } from './navigation';

interface SidebarNavProps {
  /** תצוגה מצומצמת – סמלים בלבד. */
  collapsed?: boolean;
  /** מופעל לאחר לחיצה על קישור, למשל לסגירת התפריט במסך קטן. */
  onNavigate?: () => void;
}

export function SidebarNav({ collapsed = false, onNavigate }: SidebarNavProps) {
  return (
    <nav aria-label="ניווט ראשי" className="flex-1 overflow-y-auto p-3">
      <ul className="space-y-1">
        {NAVIGATION_ITEMS.map((item) => (
          <li key={item.path}>
            <NavLink
              to={item.path}
              end
              title={collapsed ? item.label : undefined}
              {...(onNavigate ? { onClick: onNavigate } : {})}
              className={({ isActive }) =>
                cn(
                  'relative flex h-11 items-center gap-3 rounded-md text-sm transition-colors',
                  collapsed ? 'justify-center px-0' : 'px-3',
                  isActive
                    ? 'bg-navy-50 font-semibold text-navy-900 before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-teal-600'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-navy-900',
                )
              }
            >
              <item.icon size={20} className="shrink-0" aria-hidden="true" />
              <span className={collapsed ? 'sr-only' : 'truncate'}>{item.label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
