import { NavLink } from 'react-router';
import { cn } from '../../utils/cn';
import {
  NAVIGATION_GROUP_LABELS,
  NAVIGATION_GROUP_ORDER,
  NAVIGATION_ITEMS,
  type NavigationItem,
} from './navigation';

interface SidebarNavProps {
  /** תצוגה מצומצמת – סמלים בלבד. */
  collapsed?: boolean;
  /** מופעל לאחר לחיצה על קישור, למשל לסגירת התפריט במסך קטן. */
  onNavigate?: () => void;
}

function NavItem({
  item,
  collapsed,
  onNavigate,
}: {
  item: NavigationItem;
  collapsed: boolean;
  onNavigate: (() => void) | undefined;
}) {
  return (
    <li>
      <NavLink
        to={item.path}
        end
        title={collapsed ? item.label : undefined}
        {...(onNavigate ? { onClick: onNavigate } : {})}
        className={({ isActive }) =>
          cn(
            'group relative flex h-11 items-center gap-3 rounded-md text-sm transition-colors duration-150',
            collapsed ? 'justify-center px-0' : 'px-3',
            isActive
              ? 'bg-accent-soft font-medium text-ink'
              : 'text-ink-2 hover:bg-surface-hover hover:text-ink',
          )
        }
      >
        {({ isActive }) => (
          <>
            <item.icon
              size={19}
              strokeWidth={isActive ? 2 : 1.75}
              className={cn(
                'shrink-0 transition-colors duration-150',
                isActive ? 'text-accent' : 'text-ink-3 group-hover:text-ink-2',
              )}
              aria-hidden="true"
            />
            <span className={collapsed ? 'sr-only' : 'truncate'}>{item.label}</span>
            {/* נקודת קיבוע – סימון העמוד הפעיל, בהשראת נתיב המבט שבלוגו. */}
            {isActive ? (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute size-1.5 rounded-full bg-teal-500',
                  collapsed ? 'end-1.5 top-1.5' : 'end-3 top-1/2 -translate-y-1/2',
                )}
              />
            ) : null}
          </>
        )}
      </NavLink>
    </li>
  );
}

export function SidebarNav({ collapsed = false, onNavigate }: SidebarNavProps) {
  const systemItems = NAVIGATION_ITEMS.filter((item) => item.group === 'system');

  return (
    <nav
      aria-label="ניווט ראשי"
      className="scroll-thin flex flex-1 flex-col overflow-y-auto px-3 pb-3"
    >
      <div className="flex-1 space-y-5">
        {NAVIGATION_GROUP_ORDER.map((group) => (
          <div key={group}>
            {collapsed ? (
              <div className="mx-auto mb-2 h-px w-6 bg-line" aria-hidden="true" />
            ) : (
              <p
                className="mb-1.5 px-3 text-2xs font-medium tracking-wide text-ink-3"
                aria-hidden="true"
              >
                {NAVIGATION_GROUP_LABELS[group]}
              </p>
            )}
            <ul className="space-y-0.5">
              {NAVIGATION_ITEMS.filter((item) => item.group === group).map((item) => (
                <NavItem
                  key={item.path}
                  item={item}
                  collapsed={collapsed}
                  onNavigate={onNavigate}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>
      <ul className="mt-4 space-y-0.5 border-t border-line pt-3">
        {systemItems.map((item) => (
          <NavItem key={item.path} item={item} collapsed={collapsed} onNavigate={onNavigate} />
        ))}
      </ul>
    </nav>
  );
}
