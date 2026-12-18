import { useRef, type KeyboardEvent } from 'react';
import { cn } from '../../utils/cn';

interface TabItem<T extends string> {
  id: T;
  label: string;
}

interface TabsProps<T extends string> {
  /** תיאור נגיש של קבוצת הלשוניות. */
  label: string;
  /** קידומת למזהי הלשוניות והלוחות, כדי לקשר ביניהם. */
  idPrefix: string;
  tabs: readonly TabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
}

export function getTabId(idPrefix: string, id: string): string {
  return `${idPrefix}-tab-${id}`;
}

export function getTabPanelId(idPrefix: string, id: string): string {
  return `${idPrefix}-panel-${id}`;
}

/** שורת לשוניות. בממשק מימין לשמאל, החץ השמאלי מתקדם ללשונית הבאה. */
export function Tabs<T extends string>({ label, idPrefix, tabs, activeId, onChange }: TabsProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = tabs.findIndex((tab) => tab.id === activeId);
    const lastIndex = tabs.length - 1;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowLeft') nextIndex = currentIndex === lastIndex ? 0 : currentIndex + 1;
    if (event.key === 'ArrowRight') nextIndex = currentIndex <= 0 ? lastIndex : currentIndex - 1;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = lastIndex;

    const next = nextIndex === null ? undefined : tabs[nextIndex];
    if (!next) return;
    event.preventDefault();
    onChange(next.id);
    listRef.current
      ?.querySelector<HTMLElement>(`#${CSS.escape(getTabId(idPrefix, next.id))}`)
      ?.focus();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className="relative flex gap-1 overflow-x-auto border-b border-line"
    >
      {tabs.map((tab) => {
        const isActive = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={getTabId(idPrefix, tab.id)}
            aria-selected={isActive}
            aria-controls={getTabPanelId(idPrefix, tab.id)}
            tabIndex={isActive ? 0 : -1}
            onClick={() => {
              onChange(tab.id);
            }}
            className={cn(
              '-mb-px min-h-11 shrink-0 border-b-2 px-3 text-sm whitespace-nowrap transition-colors',
              isActive
                ? 'border-teal-700 font-semibold text-navy-900'
                : 'border-transparent text-slate-600 hover:border-line-strong hover:text-navy-900',
            )}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
