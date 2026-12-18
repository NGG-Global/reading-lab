import { vi } from 'vitest';

const DEFAULT_WIDTH = 1280;
const MIN_WIDTH_PATTERN = /\(min-width:\s*(\d+)px\)/;

let viewportWidth = DEFAULT_WIDTH;
const listeners = new Set<() => void>();

function matches(query: string): boolean {
  const match = MIN_WIDTH_PATTERN.exec(query);
  return match ? viewportWidth >= Number(match[1]) : false;
}

/** מתקין תחליף ל-`window.matchMedia` המגיב לרוחב המסך שנקבע בבדיקה. */
export function installMatchMedia(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() {
      return matches(query);
    },
    addEventListener: (_type: string, listener: () => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: () => void) => {
      listeners.delete(listener);
    },
  }));
}

/** קובע את רוחב המסך המדומה ומעדכן את הרכיבים המאזינים. */
export function setViewportWidth(width: number): void {
  viewportWidth = width;
  for (const listener of listeners) {
    listener();
  }
}

export function resetViewportWidth(): void {
  viewportWidth = DEFAULT_WIDTH;
  listeners.clear();
}
